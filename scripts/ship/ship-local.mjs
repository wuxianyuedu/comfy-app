#!/usr/bin/env node
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * ship-local.mjs —— `pnpm ship` 的**本地两段**：工作树读数、commit、push（规范 §13.6）。
 *
 * 从 `ship.mjs` 分出来的理由不是行数好看（那是 `check-infra-file-size.cjs` 的 900 硬闸
 * 在 #2189 现场报出来的：加上「只补关」那一格之后它是 928 行，本文件当时 885 行），
 * 而是**变化方向不同**：
 *   · `ship-core.mjs` 判的是外部执行者的形状（平台 build / PR / git 输出 → 三态结论）；
 *   · `ship-platform.mjs` 是平台侧三段（PR / verdict / 合并并回读）+ 分支清理，
 *     轮询那一格在 `ship-poll.mjs`；
 *   · 本文件是**只动本地 ref 与远端同名分支**的那两段 —— 它们不碰 cnb，也不需要平台回读。
 * 装配、阶段顺序与那一份「各段结论」的记账（`codes` + `finish()`）仍留在 `ship.mjs`，
 * 因为「谁跑了、各段结论是什么」这件事只能有一处（#2156 那本账防的就是它长第二处）。
 *
 * 判据一个字不搬：该不该提交、提交信息能不能原样进历史、push 前那份合并前证明读没读到，
 * 全在 `ship-core.mjs` 那一份纯判断里；这里只做「按注入的 `run` 发命令 + 把原话念出来」。
 * 两段的返回形状是 `{stop, codes}`：`codes` 是要并入装配层那本账的结论（**可能两条**，
 * 比如「没读到证明 ⇒ NOT_RUN」之后 push 那一格自己仍记 GREEN），`stop` 才表示
 * 「这条链到此为止」—— 与搬动之前逐字同口径，包括顺序。
 */
/**
 * 一次 `run` 的最小形状（与 `ship.mjs` 注入的那份同源，不在此重新定义判据）。
 * `stderr` 必给（`makeRunner` 的承诺：钩子把原因写在 stderr 侧，吞了就是「只剩一句没理由的红」）。
 * @typedef {(cmd: string, args: string[], opts?: {env?: Record<string,string>, timeoutMs?: number}) => {status: number, stdout: string, stderr: string, error: string | null, timedOut?: boolean, commitOutcome?: string, headBefore?: string, headAfter?: string}} PlatformRun
 */
import { CODE, codeTag, looksNewlineMangled, readProof } from "./ship-core.mjs";
import { classifyPushFailure, pushRejectedKind } from "./ship-push-failure.mjs";
import { failedStageNames, fetchBuildStatus, resolveBuildSn } from "../ci/ci-build-readout.mjs";
import { readBuildVerdict } from "./ship-build.mjs";
import { noCommitModes } from "./ship-args.mjs";
import { commitBudgetMs, pushBudgetMs, safeRead, short } from "./ship-exec.mjs";
import { reportStage } from "./ship-stage.mjs";
/* 「这一笔是刻意的空提交」不靠猜索引 —— 由被触发的两条 D0 判据认这个说出来的旗标
 * （唯一生产者就是下面这一格，口径在 `intentional-empty-commit.mjs`，ISSUE #2354）。 */
import { EMPTY_COMMIT_ENV } from "../platform/intentional-empty-commit.mjs";
/**
 * push 失败那一行的**统一出口**（ISSUE #4753）：先分「被墙钟预算砍」这一形，
 * 其余照 {@link classifyPushFailure} 按原话分型。
 *
 * 为什么要单独一形：push 预算到点时 `spawnSync` 把 `git push` 连同钩子整棵砍掉，
 * `status` 是 null（被执行器读成 -1）、输出**几乎全空** —— 走原话分型只会落进
 * `unknown`（「看原话定因」，而原话什么都没有），读的人会去猜平台 / 宿主。
 * `error=ETIMEDOUT` 是 `spawnSync` 超时的指纹（与被信号打死分得开，见
 * `launcher-core/shell.mjs` 的 `abortedAdvice` 三态拆法），拿到它就能把
 * 「测量没发生，不是复算红」这句说在前头。放在本文件而不是 `-core`：它服务的
 * 两个调用点都在这里，而 `-core` 已顶着 900 行硬闸。
 *
 * @param {{status: number, stdout: string, stderr: string, error: string | null} | null | undefined} result
 *   `makeRunner` 的 ExecResult（取不到执行结果的调用方给 null，照旧走原话分型）
 * @param {{remote?: string | null, branch?: string | null, aheadCount?: number | null}} [ctx]
 *   ref 冲突话术要的三件事实（远端名 / 分支名 / 远端领先几笔），由 {@link refReadout} 现读；
 *   取不到就念占位写法，不猜
 * @returns {string} 给人看的下一动作
 */
export function pushFailureNote(result, ctx) {
  if (result?.error === "ETIMEDOUT") {
    /* 单一模板串，不用 `+` 拼接（与 `abortedAdvice` 同一条 prefer-template 口径）。 */
    return `git push 在墙钟预算处被砍（ETIMEDOUT）—— pre-push 的合并前复算是分钟级的（§13.6.2.1），这一跳是**测量没发生**，不是复算红。push 预算已随 \`COMFY_PREMERGE_TIMEOUT_MS\` 自动放宽；仍被砍就再抬它，或前台直接 \`git push\` 重试，别急着归因代码。`;
  }
  return classifyPushFailure(result?.stdout, result?.stderr, ctx).note;
}
/**
 * push 被拒时那一跳的**退码**：ref 冲突（远端抢先）是「树之外的原因」，与判据红分开。
 *
 * 为什么必须分码（ISSUE #5490）：同一份检出被多个并发会话共享时，`! [rejected] …
 * (fetch first)` 与「pre-push 复算真的红了」在旧形状里落同一个 `1`，而屏幕上那句
 * 「复算没放行」读起来像「我的代码有问题」—— 事实是另一个会话刚往同一条 ref 推过一笔。
 * `3 CONFLICT` 已经开过这一类（PR 与 base 冲突，平台不派生 CI），ref 冲突与它同族：
 * **改动本身没问题，是树外面先动了**。所以给一枚独立的码，而不是把 `1` 再解释一遍。
 *
 * @param {{status: number, stdout: string, stderr: string, error: string | null} | null | undefined} result
 *   `makeRunner` 的 ExecResult（ETIMEDOUT 那一形不是 ref 冲突，仍落红）
 * @param {{remote?: string | null, branch?: string | null, aheadCount?: number | null}} [ctx]
 * @returns {number} `CODE.PUSH_REJECTED`（ref 冲突）或 `CODE.RED`（其余）
 */
export function pushFailureCode(result, ctx) {
  if (result?.error === "ETIMEDOUT") {
    return CODE.RED;
  }
  return pushRejectedKind(classifyPushFailure(result?.stdout, result?.stderr, ctx))
    ? CODE.PUSH_REJECTED
    : CODE.RED;
}

/**
 * push 被拒之后，把「远端同一 ref **现在**是什么样」现读一次（ISSUE #5490）。
 *
 * 为什么要有这一格：正文里更根本的那条期望是「**并发会话共享一份检出**这件事本身没有
 * 判据（谁在推、推到哪条 ref、几时推的）；第二个人接着推之前，ship 至少要念一句『这条
 * ref 的远端顶端与本地上次看到的不一样』」。而本地跟踪引用天然是**上次 fetch 时的**事实，
 * 它落后于远端正是 ref 冲突的成因 —— 所以这一格在 push 失败之后用 `git ls-remote` 问
 * **远端当前**那一笔，与本地跟踪引用（上次看到的那笔）比一下：两者不同 ⇒ 念一句
 * 「本地的远端跟踪引用是旧的，远端已经是另一笔了」。
 *
 * **它只念读数、不做判断**：不 fetch、不改 ref、不据此决定退码（退码只由 push 的原话
 * 分型给），也不自动 pull / rebase —— 要不要把远端那几笔并进来是人判（与 §13.6 冲突
 * 出口同一条口径）。读数取不到（远端不可达 / 输出认不出）⇒ 两个字段都是 null，不编。
 *
 * @param {(cmd: string, args: string[]) => {status: number, stdout: string}} run 注入的执行器
 * @param {{remote: string | null, branch: string}} ctx
 * @returns {{aheadCount: number | null, remoteSha: string | null, trackedSha: string | null}}
 *   `aheadCount` = 远端比本地多几笔（`git rev-list --left-right --count` 的右段）；
 *   两笔 sha 取不到对应的一半时为 null
 */
export function probeRemoteRef(run, { remote, branch }) {
  const empty = { aheadCount: null, remoteSha: null, trackedSha: null };
  if (!remote) {
    return empty;
  }
  const tracked = run("git", ["rev-parse", "--verify", `refs/remotes/${remote}/${branch}`]);
  const trackedSha = tracked.status === 0 ? tracked.stdout.trim() || null : null;
  const ls = run("git", ["ls-remote", "--heads", remote, `refs/heads/${branch}`]);
  const remoteSha = ls.status === 0 ? String(ls.stdout).trim().split(/\s+/)[0] || null : null;
  const counted = run("git", [
    "rev-list",
    "--left-right",
    "--count",
    `refs/heads/${branch}...refs/remotes/${remote}/${branch}`,
  ]);
  const behind =
    counted.status === 0 ? Number(String(counted.stdout).trim().split(/\s+/)[1]) : Number.NaN;
  return {
    aheadCount: Number.isInteger(behind) ? behind : null,
    remoteSha,
    trackedSha,
  };
}

/**
 * ref 冲突的**补一句读数**：本地跟踪引用与远端当前那一笔不一样时念出来（ISSUE #5490）。
 *
 * 分成一句单独的话而不是塞进 {@link pushFailureNote}：后者是「下一动作」，这里是
 * 「当时那两笔 sha 各是什么」—— 一条读数、一条出口，读的人不必在一句话里拆两件事。
 * 两笔有一笔取不到、或本来就相同 ⇒ 一个字也不说（不冒充读数）。
 *
 * @param {{aheadCount: number | null, remoteSha: string | null, trackedSha: string | null}} probe
 *   {@link probeRemoteRef} 的读数
 * @param {{remote: string | null, branch: string}} ctx
 * @returns {string | null} 念这一行的正文（不含 `[ship]` 前缀）；没读数时 null
 */
export function remoteRefMovedLine(probe, { remote, branch }) {
  const { remoteSha, trackedSha } = probe;
  if (!remote || !remoteSha || !trackedSha || remoteSha === trackedSha) {
    return null;
  }
  return (
    `这条 ref 的远端顶端是 ${short(remoteSha)}，而本地跟踪引用（refs/remotes/${remote}/${branch}）` +
    `还停在 ${short(trackedSha)} —— 两份读数不一致，说明本地这份检出看到的不是远端现在那一笔` +
    "（并发会话往同一条 ref 推过东西）。并哪几笔进来是人判，脚本不自动 pull / rebase。"
  );
}

/**
 * 把 `git status --porcelain` 的输出**按列**分成「已暂存 / 未暂存（已修改）/ 未跟踪」三档。
 *
 * ⚠️ 必须按列取状态位，**绝不能先 `trim()`**：porcelain 每行是 `XY <路径>`，前两字符
 * `X`=索引状态、`Y`=工作树状态。先 `trim()` 会把行首空格吃掉，于是未暂存的 ` M file`
 * 塌成 `M file` 被误判成已暂存（ISSUE #2073）—— 那一句读数谎报，还会让
 * 「还有未暂存的改动」提醒永不触发。
 *
 * @param {string} stdout `git status --porcelain` 的原始输出
 * @returns {{staged: string[], unstagedModified: string[], untracked: string[]}}
 */
export function parsePorcelain(stdout) {
  /** @type {string[]} */
  const staged = [];
  /** @type {string[]} */
  const unstagedModified = [];
  /** @type {string[]} */
  const untracked = [];
  for (const raw of String(stdout).split("\n")) {
    if (!raw) {
      continue;
    }
    const x = raw[0]; // 索引状态
    const y = raw[1]; // 工作树状态
    if (x === "?") {
      untracked.push(raw.slice(3)); // `?? <path>`
      continue;
    }
    // X 是索引里的真实状态（非空格、非未跟踪、非忽略）⇒ 已暂存。
    if (x !== " " && x !== "!") {
      staged.push(raw.slice(3));
    }
    // Y 是工作树里的真实改动（非空格、非忽略）⇒ 未暂存（已修改）。
    if (y !== " " && y !== "!") {
      unstagedModified.push(raw.slice(3));
    }
  }
  return { staged, unstagedModified, untracked };
}

/**
 * `unstagedModified` / `untracked` 两份路径清单 → `--no-commit` 那一跳的读数行。
 *
 * `--no-commit` 的语义是「已提交的 HEAD 原样推进、跳过提交段」。它与「解冲突后工作区
 * 还留着修正」组合时，提交段跳过 = 这些修正既不会进 HEAD、也不会进 PR；人若把它们误当成
 * 「已包含在 HEAD 里」，就会推一个内容落后的分支，白跑一轮 CI。这里把它们逐条点名，
 * 让「这些改动不在 HEAD 里、平台不会看到」成为显式读数 —— 只念不拦（是否阻断另议），
 * 也不改 `--no-commit` 跳过提交段的原语义。
 *
 * @param {{unstagedModified: string[], untracked: string[]}} dirty
 * @returns {string[]} 读数行（没有改动时空数组）
 */
export function noCommitOutsideHeadReading({ unstagedModified, untracked }) {
  const paths = [...unstagedModified, ...untracked];
  if (paths.length === 0) {
    return [];
  }
  return [
    "[ship] --no-commit：以下改动不在 HEAD 里、平台不会看到（本次跳过提交段，不会替你提交）：",
    ...paths.map((p) => `[ship]   · ${p}`),
    "[ship]   若这些改动属于这一笔，先自己提交它们再重跑；否则保持工作区原样。",
  ];
}

/**
 * 跳过提交段那一跳的**形态读数**（ISSUE #5489）—— `--status` 与阶段 0 共用这一份。
 *
 * 为什么要有这一行：跳过提交段之后，「HEAD 是这一笔提交出来的」这条事实在屏幕上
 * 只剩一句「已由我自己提交过」，而这句话是谁说的、脚本核过没有，读者分不出。三态
 * 各自说清「这一跳到底替人干了什么」，并指名那两枚旗标各自的去处（不然「我给的
 * `--message-file` 去哪了」在整块屏幕上没有落点）。
 *
 * 只念不判（退码由执行段给）：阶段 0 的时刻还不知道 `--add` 那几条路径在不在 HEAD，
 * 这一行只报**形态**；核对结论在提交段（`runCommitStage`）打。
 *
 * @param {{adds?: string[], message?: string|null, messageFile?: string|null}} opt 解析结果
 * @returns {string[]} 读数行（调用方没带 `--no-commit` 时不该调这一格）
 */
export function noCommitModeReading(opt) {
  const { override, verify } = noCommitModes(opt);
  const parts = [];
  parts.push(
    verify
      ? `--add 的 ${(opt.adds ?? []).length} 个路径将在提交段被**核对**（是否都已全在 HEAD 里；不代提交）`
      : "没给 --add ⇒ 这一跳不核对任何路径",
  );
  parts.push(
    override
      ? "--message / --message-file 不用于提交（没有提交段），只在该分支取不到提交说明时兜 PR 标题"
      : "没给 --message* ⇒ PR 标题全部取自分支相对基线的提交说明",
  );
  return [
    "[ship] --no-commit 形态：HEAD 已由人自己提交过 ⇒ 提交段整段跳过（不 git add、不 git commit）",
    ...parts.map((p) => `[ship]   · ${p}`),
  ];
}

/**
 * `git diff --cached --name-only -z` 的输出 → 路径清单。
 *
 * 为什么用 `-z`：本仓文档名含中文与前导点，而 `core.quotePath` 默认会把非 ASCII
 * 路径转成带引号的八进制转义（`"docs/\344\270\255..."`）—— 那一串与 `--add` 里人
 * 写的原值逐字对不上，`--add` 点名会永远「没命中自己」（#3596 那次泄漏的另一半：
 * 名单读不对时，「提前暂存的文件」清单同样是错的）。
 *
 * @param {string} stdout `git … -z` 的原始输出（NUL 分隔）
 * @returns {string[]} 仓库相对的路径（正斜杠形态，git 自己的口径）
 */
export function splitStagedNames(stdout) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return String(stdout ?? "")
    .split("\0")
    .filter((p) => p !== "");
}

/**
 * 陈旧基线读数（ISSUE #4951）：`git cherry <基线> HEAD` 的输出 → 警示行。
 *
 * 判的是「`基线..HEAD` 里有没有 patch 已在上游的提交」（输出 `- <sha>`）——
 * squash 合并后，旧分支提交与 master 上的 squash 提交是两个 sha、同内容，旧提交
 * 永不在 master 历史里；从旧分支尖端直接开下一笔分支时，`git cherry` 恰好把这些
 * 已落地的提交标出来（ISSUE #4945 的现场：PR 标题取到上一笔、合并验真退 2）。
 *
 * 判据自己不另立第二套：`-`/`+` 是 git 的 patch-id 等价判定，这里只转述。
 * 多笔 PR 合成一次 squash 时单笔 patch 对不上 ⇒ 漏报（尽力而为的读数，不是闸）；
 * 误报方向也不存在 —— `-` 意味着同一改动确实已在上游。
 *
 * @param {string | null | undefined} stdout `git cherry <基线> HEAD` 的原始输出（取不到时按「没读到」处置）
 * @returns {{landed: string[], lines: string[]}} `landed` = 已随上一笔落地的提交 sha（全串）；
 *   `lines` = 要打进阶段 0 的警示行（干净时为空）
 */
export function staleBaseReading(stdout) {
  const landed = String(stdout ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("-"))
    .map((l) => l.replace(/^-\s*/, "").trim())
    .filter((s) => s !== "");
  if (landed.length === 0) {
    return { landed: [], lines: [] };
  }
  return {
    landed,
    lines: [
      `[ship] ⚠ 这条分支里混有**已随上一笔落地**的提交（git cherry 判 \`-\`）：` +
        `${landed.map((s) => s.slice(0, 8)).join(" ")} —— squash 合并后旧分支提交不在 ` +
        "master 历史里，它们会随本笔 PR 再背进去：标题取到上一笔、合并验真退 2" +
        "（ISSUE #4945 的现场）。",
      "[ship] ⚠ 出口：先重放到最新上游再走 —— " +
        "`git rebase --onto <基线> <旧提交> <分支>` 后强推本分支（或删了重建分支）。" +
        "这一格是**读数**，不拦你（ISSUE #4951）。",
    ],
  };
}

/**
 * 把一条 `--add` 点名的路径归一成可与暂存清单比较的键。
 *
 * git 的路径是**仓库相对 + 正斜杠**，而人在 Windows 上点名的常是 `scripts\x.mjs`、
 * `.\scripts\x.mjs`、甚至绝对路径。归一三件：分隔符、去掉开头的 `./`、绝对路径转
 * 仓库相对。归一化只为了让「点名集合」与「暂存集合」能被比较，**不改变要 add 什么**
 * ——`git add` 那一步仍收人给的原值（git 自己认）。
 *
 * @param {string} p 点名路径原文
 * @param {string} root 仓库根（绝对路径）
 * @returns {string} 归一后的键
 */
export function addPathKey(p, root) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  let s = String(p ?? "").replaceAll("\\", "/");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const absRoot = String(root ?? "")
    .replaceAll("\\", "/")
    .replace(/\/+$/, "");
  if (absRoot && (s === absRoot || s.startsWith(`${absRoot}/`))) {
    s = s.slice(absRoot.length).replace(/^\/+/, "");
  }
  while (s.startsWith("./")) {
    s = s.slice(2);
  }
  return s.replace(/\/+$/, "");
}

/**
 * 「这次提交会带进 index 里哪些**没被 `--add` 点名**的文件」—— 纯判断，不摸世界。
 *
 * 为什么需要这一格（ISSUE #3597）：`--add` 的文档意图是「暂存面 = 点名的这些文件」，
 * 而 `git commit` 吃的是**整个 index**。任何在调用 ship 之前就已经暂存的文件
 * （`git apply --3way` 解基线冲突留下的、手工 `git add` 过的、另一份并行检出的
 * 在途工作被顺手带进来的）都会随本次提交进历史，`--add` 对它没有豁免力 ——
 * #3596 的合并提交 `fc3f75c8` 里那 15 行 `scripts/gates/check-allow-builds.cjs`
 * 就是这样上了主干（不在点名名单里、没有配套用例、事后要三张单子披露）。
 *
 * 判据从宽到严两档（工单给的正是这两条出口），这里实现**严**的那一档：
 *   · 点名路径自身在暂存区里有变化 ⇒ 属本次声明，放行；
 *   · 点名的是**目录** ⇒ 该目录下已暂存的所有文件都属本次声明（`git add <目录>`
 *     本来就是「这个目录下我都认」）；
 *   · 其余已在暂存区的文件 ⇒ 未点名，**不静默放行**：默认拦下（调用方退 2），
 *     人确认确实要一起带走时才显式 `--allow-staged`。
 *
 * 为什么默认拦而不是只念一行：泄漏别人在途工作的代价远大于多一步确认（工单结论）。
 * 而「念一行、不阻断」在并行检出的工作区里几乎必然被读成噪音 —— 这一族最贵的
 * 误读正是「屏幕上说了，但什么都没发生」。
 *
 * @param {{staged: string[], adds: string[], root: string, allowStaged?: boolean}} st
 * @returns {{unclaimed: string[], covered: string[], allowed: boolean}}
 *   `unclaimed` = 未点名的已暂存文件（排好序）；
 *   `covered` = 点名集合实际覆盖到的已暂存文件（读数用）；
 *   `allowed` = 是否放行（`--allow-staged` 或没有未点名文件）。
 */
export function classifyStagedSurface({ staged, adds, root, allowStaged = false }) {
  const keys = adds.map((a) => addPathKey(a, root)).filter((k) => k !== "");
  const covered = [];
  const unclaimed = [];
  for (const file of staged) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const f = String(file ?? "").replaceAll("\\", "/");
    /* 点名目录：`scripts` / `scripts/` 都算覆盖 `scripts/x.mjs`。用「前缀 + 斜杠」
     * 而不是裸 startsWith —— 否则点名 `src/lib` 会把 `src/libfoo.ts` 也算进去。 */
    const hit = keys.some((k) => f === k || f.startsWith(`${k}/`));
    if (hit) {
      covered.push(f);
    } else {
      unclaimed.push(f);
    }
  }
  return {
    unclaimed: unclaimed.sort(),
    covered: covered.sort(),
    allowed: allowStaged || unclaimed.length === 0,
  };
}

/**
 * 阶段 1：把点名的路径暂存下来并提交 —— **不代写提交信息，也不 `git add -A`**。
 *
 * @param {{
 *   opt: {message: string | null, messageFile: string | null, adds: string[], allowStaged?: boolean, noCommit?: boolean},
 *   root: string,
 *   staged: string[],
 *   unstagedModified: string[],
 *   untracked: string[],
 *   log: (s: string) => void,
 *   run: PlatformRun,
 *   relay: (r: {stdout: string, stderr?: string}) => void,
 * }} ctx
 * @returns {{stop: boolean, codes: number[]}}
 */
export function runCommitStage(ctx) {
  const { opt, root, staged, unstagedModified, untracked, log, run, relay } = ctx;
  /* `--no-commit`（ISSUE #3619 / #3676）：「这一笔我自己已经提交（甚至已推送）过」是
   * **说出来的**判定 —— 提交段整段跳过、不看工作树，HEAD 原样进推送段。并行检出的
   * 工作树上挂着别的会话的常驻脏文件，「树上哪些是我的」没有可靠判据（porcelain 里
   * 长得一样），所以由人点名跳过，脚本不去猜。与 #3602 那条豁免（给 `--add` 且点名
   * 全部干净 ⇒ 跳过）并存：那条是「逐个点名证明干净」，这条是「人声明没有要提交的」。 */
  if (opt.noCommit === true) {
    const modes = noCommitModes(opt);
    log(
      "[ship] --no-commit：这一笔已由我自己提交过 ⇒ 跳过提交段，不看工作树，HEAD 原样进推送段" +
        "（树上若挂着别的会话的常驻脏文件，不属于这一跳，保持原样）。",
    );
    /* `--message*` 在这一跳的唯一去处是**标题兜底**（ISSUE #5489）：念出来，否则
     * 「我给的提交信息去哪了」在屏幕上没有任何落点，人会以为它进了历史。 */
    if (modes.override) {
      log(
        "[ship]   --message / --message-file：提交段已跳过 ⇒ 这枚不用于提交，" +
          "只在该分支取不到提交说明时给 PR 标题兜底（标题仍优先取自分支相对基线的提交说明）。",
      );
    }
    /* `--add` 在这一跳的唯一执行者是**核对**（ISSUE #5489）：逐条按路径限定问 git，
     * 输出非空 = 那条路径与 HEAD 还有差异 ⇒ 它没进这一笔。不核对就放过去，代价是推一条
     * 缺内容的分支、白跑一轮 CI，而屏幕上写着「已提交过」。
     *
     * 这一处**带 `-z`**（而不是像下面 #3602 那格登记成 `core.quotePath` 豁免）：`-z`
     * 是同一台机器上更强的那一档 —— 输出里的路径**永远**是原样形态，没有转义与「这个
     * 引号是文件名自带的还是 git 加的」这个歧义，所以「输出空不空」与「第 N 条是哪条」
     * 两句判断都不再依赖宿主机配置。判据（`tests/git-path-quoting.test.ts`）只认 `-z`
     * 或 `-c core.quotePath=false` 这两种形状，豁免清单是留给**只看退出码**那类调用的，
     * 不该用来兜住一处「以后可能被拿去做逐条比对」的调用。 */
    if (modes.verify) {
      const outside = opt.adds.filter((a) => {
        const r = run("git", ["status", "--porcelain", "-z", "--", a]);
        return r.status !== 0 || r.stdout.trim() !== "";
      });
      if (outside.length > 0) {
        log(
          "[ship] --no-commit 与 --add 同行时，--add 说的是「这些路径已全部在 HEAD 里」" +
            "（我核对，不代提交）—— 下面这些还不是：",
        );
        for (const a of outside) {
          log(`[ship]   · ${a}`);
        }
        log(
          "[ship] 两条出口：先把它们自己提交掉再重跑（推荐），或去掉 --add 只走跳过提交段。" +
            "就这么推上去，平台看到的 HEAD 里没有这部分改动（" +
            `${codeTag(CODE.NOT_RUN)}）。`,
        );
        return { stop: true, codes: [CODE.NOT_RUN] };
      }
      log(
        `[ship]   --add 核对：点名的 ${opt.adds.length} 个路径已全部在 HEAD 里（没代提交，只核对了这一点）。`,
      );
    }
    return { stop: false, codes: [CODE.GREEN] };
  }
  /* 「本次点名的改动是否已经全部在 HEAD」——#3602。逐条**按路径限定**问 git status：
   * 输出为空 = 这条路径与 HEAD 逐字一致（干净），非空 = 还有可提交的差异。
   *
   * 为什么不走 parsePorcelain 那三份名单做匹配：porcelain 的路径会按
   * `core.quotePath` 转义（本仓 docs 有中文文件名，非 ASCII 路径在名单里是带引号的
   * 八进制转义形态），与 `opt.adds` 里的原值逐字对不上 —— 名单匹配会把「脏的中文
   * 路径」误判成「已在 HEAD」，跳过提交后那部分改动就静默丢了。按路径限定查询的
   * 输出**只看空不空**，不解析路径本身，转义形态无关紧要。
   *
   * 为什么这事值得判：本仓是多人并检出的工作区，树上常年挂着**别的会话**的未提交
   * 改动 —— 旧的「树上有任何改动就进提交段」会把「我的工作已全部在 HEAD」的那一轮
   * 也推进 `git commit`：`git add` 全是空操作，钩子在**空暂存面**上判
   * （doc-mirror-pairing 退 2「没有判决面」）⇒ 已提交的工作被堵死在本地，push / PR
   * 全部无法继续（#3602 现场；该配对判据已随 #3586 退役，这里记的是当时的因果）。 */
  /** @param {string} a 一条 `--add` 点名路径（仓库相对形态）。 */
  const addIsClean = (a) => {
    const r = run("git", ["status", "--porcelain", "--", a]);
    return r.status === 0 && r.stdout.trim() === "";
  };
  const addsAllInHead = opt.adds.length > 0 && opt.adds.every((a) => addIsClean(a));
  if (addsAllInHead) {
    const head = short(run("git", ["rev-parse", "HEAD"]).stdout.trim());
    log(`[ship] 本次 --add 点名的改动已全部在 HEAD（${head}）⇒ 跳过提交段，直接进推送段。`);
    const others = staged.length + unstagedModified.length + untracked.length;
    if (others > 0) {
      /* 读数不是客套：树上确实还挂着别的改动（并行会话的在途工作 / 常驻脏文件）。
         它们不属于本次点名，一次也没有随提交 —— 这一句必须被读出来，不许长得像
         「全部已处理」。 */
      log(`[ship]   树上另有 ${others} 项未提交改动，不在本次点名里 —— 保持原样留在工作区。`);
    }
    return { stop: false, codes: [CODE.GREEN] };
  }
  const msg = opt.messageFile ? safeRead(root, opt.messageFile) : opt.message;
  if (staged.length + unstagedModified.length + untracked.length > 0) {
    if (!msg) {
      log("[ship] 有改动但没给 --message ⇒ 停。提交信息是判断（症状/读数/因果），脚本不代写。");
      return { stop: true, codes: [CODE.RED] };
    }
    /* 排在 `git add` **之前**：既然这条信息不能原样进历史，就不要先把暂存面改了
     * 再退回去 —— 那一手会让「这次提交包含什么」被一次不会发生的提交动过。 */
    if (looksNewlineMangled(msg)) {
      log("[ship] `--message` 里没有真换行、却带着字面量 \\n ⇒ 这条信息已被 `pnpm run` 压成一行。");
      log(
        "[ship] 按原样提交只会得到一整行 subject，而 PR 标题取的就是它（实测那样一份被平台拒）。",
      );
      log(
        "[ship] 两条出口：`pnpm ship --message-file <路径>`（多行信息的正路），" +
          '或 `pnpm exec node scripts/ship/ship.mjs --message "…"`（`pnpm exec` 保留真换行）。',
      );
      return { stop: true, codes: [CODE.RED] };
    }
    for (const a of opt.adds) {
      run("git", ["add", "--", a]);
    }
    /* ── 封闭暂存面（ISSUE #3597）──────────────────────────────────
     * `--add` 的语义是「暂存面 = 点名的这些文件」，而 `git commit` 吃的是整个 index。
     * 两步之间必须收口，否则调用 ship 之前就已暂存的文件（`git apply --3way` 留下的
     * 基线冲突解、手工 `git add`、并行检出的在途工作）会随本次提交静默进历史。
     *
     * 读的是**归一后的暂存清单**（`-z` + `core.quotePath=false`）：转义形态的路径与
     * `--add` 原值逐字对不上，名单匹配会把「提前暂存的中文名路径」判成「没这回事」。
     * 判据本体在 `classifyStagedSurface`（纯函数，可单测）。
     *
     * 只在**给了 `--add`** 时判：没给 `--add` 的那条路，暂存面本来就由调用方负责
     * （`git add` 自己做的），脚本没有「声明」可收口 —— 那条路的行为一字不变。 */
    if (opt.adds.length > 0) {
      const listed = run("git", [
        "-c",
        "core.quotePath=false",
        "diff",
        "--cached",
        "--name-only",
        "-z",
      ]);
      /* 读不到暂存清单 ⇒ 这一格**没有测量对象**，不许当成「没有多余文件」放行
       * （与 §13.6.2「拿不到测量 ≠ 测量结果是绿的」同口径）。 */
      if (listed.status !== 0) {
        log(
          `[ship] 读不到暂存清单（git diff --cached 退出 ${listed.status}）⇒ 没法确认 ` +
            "「这次的提交面 = --add 点名的集合」，不往下提交（退 2）。",
        );
        return { stop: true, codes: [CODE.NOT_RUN] };
      }
      const surfaced = classifyStagedSurface({
        staged: splitStagedNames(listed.stdout),
        adds: opt.adds,
        root,
        allowStaged: opt.allowStaged === true,
      });
      if (!surfaced.allowed) {
        log(
          `[ship] 暂存区里另有 ${surfaced.unclaimed.length} 个文件不在本次 --add 点名里，` +
            "它们会随这一笔一起进提交：",
        );
        for (const f of surfaced.unclaimed) {
          log(`[ship]   · ${f}`);
        }
        log(
          `[ship] --add 声明的是「这次提交包含什么」，而 git commit 吃的是整个 index —— ` +
            `这一笔不提交（${codeTag(CODE.NOT_RUN)}）。`,
        );
        log(
          "[ship] 三条出口：① 把该带的也点名（`--add <路径>`，可给目录）；" +
            "② 把不带的撤出暂存区（`git restore --staged <路径>`）；" +
            "③ 确认它们确实要一起走 ⇒ 显式 `--allow-staged`。",
        );
        return { stop: true, codes: [CODE.NOT_RUN] };
      }
      if (opt.allowStaged === true && surfaced.unclaimed.length === 0) {
        log("[ship] --allow-staged 给了，但暂存区里没有未点名的文件 ⇒ 这一枚没有对象。");
      } else if (opt.allowStaged === true) {
        log(
          `[ship] --allow-staged：放行 ${surfaced.covered.length} 个点名文件之外的暂存面` +
            "（这一笔的提交面比 --add 点名的更大，是被显式批准的）。",
        );
      } else {
        log(`[ship] 暂存面封闭：${surfaced.covered.length} 个已暂存文件全部在 --add 点名里。`);
      }
    }
    /* 提交信息走 argv 直传，**不落文件**：`spawnSync` 这一跳不经 shell，git 拿到的
     * 就是数组里那一串字面量（引号、多行都不再被解释），没有 `-F` 那一套「写个临时
     * 文件、提交完还得删干净」的泄漏面（AGENTS 硬规则 12 把 `COMMIT_EDITMSG` 落进
     * 工作区点名为「提交完忘了删」的信号 —— 少建一个文件，就少一处会忘的地方）。
     * ⚠️ 「多行不会被破坏」只保证**这一跳**：更外层的 `pnpm run` 已经把 argv 里的
     * 真换行改写成字面量 `\n` 了，那一格由上面 `looksNewlineMangled` 拦下。 */
    const headBefore = run("git", ["rev-parse", "HEAD"]).stdout.trim();
    const cm = run("git", ["commit", `--message=${msg}`], { timeoutMs: commitBudgetMs() });
    relay(cm);
    if (cm.commitOutcome === "timeout_committed") {
      classifyCommitBudgetTimeout({ cm, headBefore, run, log });
      return { stop: false, codes: [CODE.GREEN] };
    } else if (cm.commitOutcome === "timed_out" || cm.timedOut === true) {
      const verdict = classifyCommitBudgetTimeout({ cm, headBefore, run, log });
      return verdict === "committed"
        ? { stop: false, codes: [CODE.GREEN] }
        : { stop: true, codes: [CODE.NOT_RUN] };
    } else if (cm.status !== 0) {
      if (cm.commitOutcome === "spawn_error") {
        log(
          `[ship] 提交执行器没有给出可读结果（${cm.error ?? "未知"}）⇒ 这一格没有测量，不是门槛红（NOT_RUN）。`,
        );
        return { stop: true, codes: [CODE.NOT_RUN] };
      }
      log(
        `[ship] 提交被门槛拦下（exit ${cm.status}）。钩子的原话在上面，**不要**用 --no-verify 换一条干净历史。`,
      );
      return { stop: true, codes: [CODE.RED] };
    }
    log("[ship] ✓ 已提交（门槛全过）");
  } else {
    log("[ship] 工作树干净 ⇒ 跳过提交这一段。");
  }
  return { stop: false, codes: [CODE.GREEN] };
}

/**
 * 提交段「预算到点」的唯一口径（ISSUE #5579）：**先回读 HEAD，再下结论**。
 *
 * ship 自己的墙钟预算与 pre-commit 钩子的执行速度是两件事：预算到点时钩子可能
 * 还在跑，甚至已经把提交落地。`spawnSync` 的 `status=null` 不许再被读成「钩子
 * 拦下」。这里按 HEAD 是否前进分两型：
 *   · 前进 ⇒ 提交实际落地（timeout_committed，GREEN 继续）；
 *   · 未前进 ⇒ 预算到点且进程树已回收（timed_out，NOT_RUN）。
 *
 * @param {{
 *   cm: {status:number, error:string|null, timedOut?:boolean, headBefore?:string, headAfter?:string},
 *   headBefore: string,
 *   run: PlatformRun,
 *   log: (s:string)=>void,
 * }} input
 * @returns {"committed" | "not_run"}
 */
function classifyCommitBudgetTimeout({ cm, headBefore, run, log }) {
  const headAfter =
    cm.headAfter !== undefined && cm.headAfter !== ""
      ? cm.headAfter
      : run("git", ["rev-parse", "HEAD"]).stdout.trim();
  const moved = headAfter !== "" && headAfter !== headBefore;
  const budgetSec = Math.round(commitBudgetMs() / 1000);
  if (moved) {
    log(
      `[ship] 提交段预算到点（${budgetSec}s），但 HEAD 已前进（${short(headBefore)} → ${short(headAfter)}）` +
        " —— 提交实际落地，不是门槛拦下。钩子输出可能不完整，以 HEAD 为准。",
    );
    return "committed";
  }
  log(
    `[ship] 提交段预算到点（${budgetSec}s）⇒ 已回收 git commit 及其钩子，HEAD 未前进（${short(headAfter) || "?"}）。` +
      " 这是 NOT_RUN（拿不到测量 ≠ 判据红），不是门槛拦下；稍后可 `git log -1` 再核一次。",
  );
  return "not_run";
}

/**
 * 阶段 2：推这一条分支 —— 合并前的固定动作由 `pre-push` 钩子自己跑，这里只**读**它落的那份证明。
 *
 * 「没读到证明」与「证明里说主干本来就红」是两件事：前者是这一格没有结论（NOT_RUN），
 * 后者已经由钩子放行并写明（§13.6.2）。所以两种话术分开，不合并成一句「push 完成」。
 *
 * @param {{
 *   up: {remote: string | null},
 *   branch: string,
 *   root: string,
 *   resolveDir: (cwd?: string) => string | null,
 *   log: (s: string) => void,
 *   run: PlatformRun,
 *   relay: (r: {stdout: string, stderr?: string}) => void,
 * }} ctx
 * @returns {{stop: boolean, codes: number[]}}
 */
export function runPushStage(ctx) {
  const { up, branch, root, resolveDir, log, run, relay } = ctx;
  if (!up.remote) {
    log(
      "[ship] 推不出远端名（既没有上游、也不是「唯一远端」）⇒ push 没有执行者，" +
        "这一格不是「通过」（三态退出码：这是 NOT_RUN）。",
    );
    return { stop: true, codes: [CODE.NOT_RUN] };
  }
  /* push 预算随复算预算走（ISSUE #4753）：pre-push 钩子里的合并前复算是分钟级的，
   * 固定 180s 会把还在跑复算的 push 砍成 exit -1。 */
  const ps = run("git", ["push", "-u", up.remote, branch], { timeoutMs: pushBudgetMs() });
  relay(ps);
  if (ps.status !== 0) {
    /* 分型按 push 原话（ISSUE #2825）：远端 128 与钩子拒绝的修法完全不同，不再固定猜 premerge。
     * 预算砍（ETIMEDOUT）另有尸检行（ISSUE #4753），不落进「看原话定因」的 unknown。
     * ref 冲突（远端抢先）单独一枚码（ISSUE #5490）：它不是判据红，先现读一次远端 ref
     * 把「本地看到的是旧的那一笔」念出来，再按分型给码。 */
    const pushCtx = { remote: up.remote, branch };
    const probe = probeRemoteRef(run, pushCtx);
    log(
      `[ship] push 失败（exit ${ps.status}）⇒ ${pushFailureNote(ps, {
        ...pushCtx,
        aheadCount: probe.aheadCount,
      })}`,
    );
    const moved = remoteRefMovedLine(probe, pushCtx);
    if (moved) {
      log(`[ship]   ${moved}`);
    }
    return { stop: true, codes: [pushFailureCode(ps, pushCtx)] };
  }
  /* 「走到哪了」第二格（ISSUE #3083）：sha 现读一次 —— 预检钉的那笔在 commit 段之后
   * 已经前进，进度行报的是「推上去的那笔」，不是阶段 0 抬头的快照。 */
  reportStage(log, "分支推送", {
    branch,
    remote: up.remote,
    sha: short(run("git", ["rev-parse", "HEAD"]).stdout.trim()),
  });
  const codes = [];
  /* 证明的读取也走这一次注入的解析器 —— 少了这个参数，注入只覆盖临时文件那一半，
   * 而这一格会去读这台机器真实的 `.git`（用例本地绿、节点红就是这么来的）。 */
  const proof = readProof(root, resolveDir);
  if (proof) {
    log(
      `[ship] ✓ 合并前证明：head ${short(proof.headSha)} · 上游 ${short(proof.upstreamSha)} · ${proof.verifiedAt ?? "?"}`,
    );
    if (Array.isArray(proof.baselineRed) && proof.baselineRed.length > 0) {
      log(`[ship]   其中 ${proof.baselineRed.length} 条是主干自带的红（已放行，见 §13.6.2）`);
    }
  } else {
    log("[ship] 没读到合并前证明（HEAD 与上游都没动，或钩子未接上）⇒ 这一格**没有**结论。");
    codes.push(CODE.NOT_RUN);
  }
  codes.push(CODE.GREEN);
  return { stop: false, codes };
}

/**
 * `--rerun-ci` 的**只读前置读数**（ISSUE #3341）：动手前看当前 head 已有的 build 终态。
 *
 * 为什么要有这一格（#3338 现场）：节点侧 egress 中断 / runner 掉线期间，同一条 PR 分支上
 * `--rerun-ci` 被反复调用，7 分钟连推 5 笔 `ci: rerun` 空提交、4 条 build 白烧 —— 平台没有
 * 重跑按钮，「再推一笔」是唯一出口，但没有任何一处把「再推也不会变」说出口。这一格把
 * 当前 head 的 build 终态先念出来：在跑的（再推是重复派生）、红的（带红在哪些格 ——
 * 人靠格名认节点形还是内容形，节点故障期重跑大概率还是红）、被取消的（重跑正是对的）。
 * **它是读数、不是闸**：不改退码、不拦显式动作 —— 推不推仍由发起这一跳的人决定
 * （单子原话：「不是硬闸，显式动作不许被推断」）。
 *
 * 取数复用 `ci-build-readout.mjs` 的既有出口（`resolveBuildSn` 按 sha 归属 +
 * `fetchBuildStatus`）与 `ship-build.mjs` 的三态判（`readBuildVerdict`），不另立第二套判定；
 * 读数取不到（cnb 不在 / 列表取不到 / 归属不到）时照实念一句，然后照常执行。
 *
 * @param {{run: PlatformRun, log: (s: string) => void, slug: string | null, cnbOk: boolean, headSha: string}} ctx
 */
export function rerunCiPreReadout({ run, log, slug, cnbOk, headSha }) {
  if (!cnbOk || !slug) {
    log("[ship] 前置读数没有执行者（cnb 不在 / 仓库路径取不到）⇒ 照常执行。");
    return;
  }
  const sn = resolveBuildSn({ run, log, slug, headSha, command: "pnpm ship --diagnose" });
  if (!sn) {
    /* 归属不到 / 列表取不到：resolveBuildSn 已把原因念出来（「还没推 / CI 还没起」那一族
     * 与「平台没答」是两句话），这里不再补一句冒充结论，照常执行。 */
    return;
  }
  const statusJson = fetchBuildStatus(run, slug, sn);
  if (!statusJson) {
    log(`[ship] 前置读数：构建 ${sn} 取不到状态 ⇒ 没有结论，照常执行。`);
    return;
  }
  const verdict = readBuildVerdict(statusJson);
  if (verdict.state === "running") {
    log(
      `[ship] 前置读数：当前 head 已有一条在跑的 build（${sn} · status=${verdict.raw}）⇒ ` +
        "现在再推一笔会为同一内容再派一条 build；先等它出终态（pnpm ship / pnpm ship --diagnose）。",
    );
    return;
  }
  if (verdict.state === "red") {
    const raw = String(verdict.raw ?? "").toLowerCase();
    if (raw === "cancelled" || raw === "canceled") {
      log(`[ship] 前置读数：上一跑（${sn}）被取消 ⇒ 那一跑没有结论，重跑正是对的动作。`);
      return;
    }
    const names = failedStageNames(statusJson);
    const where = names.length > 0 ? ` · 红在：${names.join("、")}` : "";
    log(`[ship] 前置读数：当前 head 最近的 build 是红（${sn} · status=${verdict.raw}${where}）。`);
    log(
      "[ship]   若红是节点形（Prepare / GitHub 镜像同步那类 egress 断网、runner 掉线），" +
        "节点恢复前再推大概率还是红 —— 重跑不会改变 infra 故障；要归因：" +
        `pnpm ship --diagnose ${sn}。`,
    );
    return;
  }
  if (verdict.state === "unknown") {
    log(`[ship] 前置读数：构建 ${sn} 状态认不出（status=${verdict.raw}）⇒ 照常执行。`);
  }
  /* green：不在 #3341 的命中面（未终态 / 近期 error / 节点不在场），不出声。 */
}

/**
 * 阶段：CI 失败重试 —— 在当前分支推一个空提交以触发平台重新构建（规范 §13.6）。
 *
 * 平台侧 CI 是 push 触发的：没有「重跑按钮」时，唯一能重新派生一条流水线的方式就是
 * 再推一次。空提交不动任何文件，只为了让 push 事件再次发生、派生一条新 build。
 * 这与「撞了红线想重跑」的诉求一一对应，且**不需要去 cnbcli 翻有没有重跑入口**。
 *
 * 与 `runCommitStage` 不同：它**强制** `--allow-empty`，即使工作树干净也照推不误
 * （普通提交段在干净时会「跳过提交」）。判定只在两处停：推不出远端、或在 master 上。
 * 这一格是写动作（commit + push），但只读 cnb、不创建 PR、不轮询 —— 由 `ship.mjs`
 * 排在 `--diagnose` 之后、preflight 之前直接返回，与 `--merge` 那一路互斥。
 * 返回的是三态结论（与 `--diagnose` 那一路同口径）：由 `ship.mjs` 直接 `finish([...])`。
 *
 * @param {{up:{remote:string|null}, branch:string, root:string, log:(s:string)=>void, run:PlatformRun, relay:(r:{stdout:string,stderr?:string})=>void, opt:{dryRun:boolean}, slug?:string|null, cnbOk?:boolean}} ctx
 * @returns {number} 三态结论（GREEN / RED / NOT_RUN；push 被远端 ref 抢先时是
 *   `PUSH_REJECTED`，ISSUE #5490 —— 树之外的原因，与「判据红」分开）
 */
export function runRerunCiStage(ctx) {
  const { up, branch, log, run, relay, opt, slug = null, cnbOk = false } = ctx;
  if (!up.remote) {
    log(
      "[ship] 推不出远端名（既没有上游、也不是「唯一远端」）⇒ 没有 push 执行者，" +
        "rerun 没法触发新 build（这一格不是「通过」：NOT_RUN）。",
    );
    return CODE.NOT_RUN;
  }
  if (branch === "master" || branch === "HEAD") {
    log(
      `[ship] 当前在 ${branch} 上 ⇒ rerun 要在「有 PR 的分支」上跑，跳过（退 2 提醒：换到 PR 分支再试）。`,
    );
    return CODE.NOT_RUN;
  }
  const msg = "ci: rerun (ship --rerun-ci)";
  const env = { [EMPTY_COMMIT_ENV]: "1" };
  if (opt.dryRun) {
    log("[ship] [dry-run] 将执行：");
    log(
      "[ship]   （先跑一步**只读前置读数**：按 HEAD sha 归属最近一条 build、念终态与" +
        "「节点形红重跑不会改变 infra 故障」的提醒 —— 读数不是闸，ISSUE #3341）",
    );
    log(`[ship]   ${EMPTY_COMMIT_ENV}=1 git commit --allow-empty --message="${msg}"`);
    log(`[ship]   git push -u ${up.remote} ${branch}`);
    log(
      `[ship]   （带这个旗标是因为 D0 里有两步读当场暂存区：空索引本来是「取不到判决面」，` +
        "而这一笔的空是**说出来的**空 —— 它不改任何文件，那两条的问题没有对象。）",
    );
    return CODE.GREEN;
  }
  /* 前置读数（ISSUE #3341）排在空提交**之前**：归属的是「当前这笔」的 build ——
   * 提交之后 sha 已变，按新 sha 归属不到任何东西，读数就永远空转了。 */
  const headBefore = run("git", ["rev-parse", "HEAD"]).stdout.trim();
  rerunCiPreReadout({
    run,
    log,
    slug,
    cnbOk,
    headSha: headBefore,
  });
  const cm = run("git", ["commit", "--allow-empty", `--message=${msg}`], {
    env,
    timeoutMs: commitBudgetMs(),
  });
  relay(cm);
  if (cm.commitOutcome === "timeout_committed") {
    classifyCommitBudgetTimeout({ cm, headBefore, run, log });
  } else if (cm.commitOutcome === "timed_out" || cm.timedOut === true) {
    const verdict = classifyCommitBudgetTimeout({ cm, headBefore, run, log });
    return verdict === "committed" ? CODE.GREEN : CODE.NOT_RUN;
  } else if (cm.status !== 0) {
    if (cm.commitOutcome === "spawn_error") {
      log(
        `[ship] 空提交执行器没有给出可读结果（${cm.error ?? "未知"}）⇒ 这一格没有测量（NOT_RUN）。`,
      );
      return CODE.NOT_RUN;
    }
    log(`[ship] 空提交失败（exit ${cm.status}）。`);
    return CODE.RED;
  }
  /* 同 runPushStage（ISSUE #4753）：这一推同样过 pre-push 复算，预算随复算走。 */
  const ps = run("git", ["push", "-u", up.remote, branch], { timeoutMs: pushBudgetMs() });
  relay(ps);
  if (ps.status !== 0) {
    /* 同上（ISSUE #2825）：rerun 那一跳也不固定猜 premerge，按原话分型；预算砍另有尸检行。
     * ref 冲突与主链同码（ISSUE #5490）：这一跳被远端抢先时，重跑 CI 的意图根本没送达，
     * 落成「判据红」会让人去翻一份没跑过的复算。 */
    const pushCtx = { remote: up.remote, branch };
    const probe = probeRemoteRef(run, pushCtx);
    log(
      `[ship] push 失败（exit ${ps.status}）⇒ ${pushFailureNote(ps, {
        ...pushCtx,
        aheadCount: probe.aheadCount,
      })}`,
    );
    const moved = remoteRefMovedLine(probe, pushCtx);
    if (moved) {
      log(`[ship]   ${moved}`);
    }
    return pushFailureCode(ps, pushCtx);
  }
  const sha = run("git", ["rev-parse", "HEAD"]).stdout.trim();
  log(`[ship] ✓ 已在 ${branch} 推一个空提交（${short(sha)}）触发新 build`);
  /* 意图这句**由发起方说**：钩子在成功时只汇成一行「入选档位全部通过」，判据自己那句
   * 只有单独跑它、或它判红时才看得见 —— 所以「谁改的口径」这件事写在这里，不留在注释里。 */
  log(
    `[ship]   那一跳带 ${EMPTY_COMMIT_ENV}=1：D0 里读暂存区的两步按「空提交没有可判的对象」收` +
      "（口径 scripts/platform/intentional-empty-commit.mjs，规范 §13.5.5 末段）。",
  );
  log("[ship]   稍后用 pnpm ship --diagnose 看这一跑的结果。");
  return CODE.GREEN;
}
