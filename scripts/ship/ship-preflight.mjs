#!/usr/bin/env node
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * ship-preflight.mjs —— `pnpm ship` 的**阶段 0**：本检出的读数与本地门（规范 §13.6 / §13.5.25 / §13.10.9）。
 *
 * 为什么单独一件：这一格判的全是**本检出自己的事实**（在不在分支上、带进来哪些碎片、
 * 依赖新鲜度、本机实例在不在跑、提交前预跑一遍钩子 D0 的只读形态判据 —— ISSUE #3200，
 * 机制在 `ship-preflight-d0.mjs`，清单只从钩子文本解析、不抄第二份），与
 * `ship-platform.mjs` 那四段正相反 —— 后者只经
 * `run` 摸平台、不读本检出的形状；而把它留在 `ship.mjs` 里时，装配层被这一段的
 * 200 多行推过了 `check-infra-file-size.cjs` 的 900 硬闸（#2189 之后第二次撞上）。
 * 拆法照旧按职责、不按行数。
 *
 * ── 这一格的四条纪律 ──────────────────────────────────────────
 *
 * 1. **读数不参与退码**：碎片挂在哪张单上（`ticketReading`）、提单人 / 优先级
 *    （`issueAuthoring`）、本机实例在不在跑（`logInstanceReading`）都只念一行，
 *    一次也不改结论。做成硬闸的后果是「为了让读数好看随手填一个值」——
 *    那比没有读数更坏（§13.10.8 / ISSUE #2175）。
 * 2. **判断在 `ship-core.mjs`**：建分支那一步的四态由 `decideCreateBranch` 给，
 *    这里只发 `git checkout -b` 那一跳；碎片取数面与 `planCommands` 同一形。
 * 3. **取不到事实源就落 2**：基线不存在、slug 取不到 ⇒ 不是「通过」也不是「红」。
 * 4. **dry-run 只念计划、不动 ref**：一处例外是 `--branch` 的建分支 —— 预览里只把它
 *    写成第一跳，`branch` 的读数换成计划中的名字，但 `git checkout` 一次都不发。
 *
 * 返回值是**判别式**（`action`），因为这一段的出口比其余段多：有的直接给码、
 * 有的要把累积的 `codes` 交给 `finish` 收口、dry-run 又走自己那一条。把
 * 「哪个出口怎么收尾」留在装配层，本文件一次也不打印「结论」。
 */
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

import { CODE, codeTag, decideCreateBranch, planCommands } from "./ship-core.mjs";
import { freshnessDriftAdvice, readFreshnessState } from "./ship-freshness.mjs";
import {
  decideD0PreRun,
  formatD0PreRunLine,
  parseD0RunLines,
  preRunD0Steps,
  selectPreRunSteps,
} from "./ship-preflight-d0.mjs";
import {
  MERGE_STATE_GATES,
  decideMergeStateRecheck,
  formatMergeStateLine,
  materializeMergeSnapshot,
  mergeStateTree,
  runMergeStateGates,
} from "./ship-merge-state.mjs";
import { HANDLE_SOURCES } from "../platform/dev-handle.mjs";
import { DEV_HANDLE_ENV_KEY, issueAuthoring, ticketReading } from "./ship-ticket.mjs";
import { logInstanceReading } from "./ship-reap.mjs";
import {
  noCommitModeReading,
  noCommitOutsideHeadReading,
  parsePorcelain,
  staleBaseReading,
} from "./ship-local.mjs";
import { envInitHint } from "../devtools/env-preflight.mjs";

/**
 * 本检出应用实例的归属读数（形状由 `port-reap.mjs` 的 `runningAppInstances()` 给）。
 *
 * @typedef {{running?: boolean, pids?: number[], via?: string|null}} InstanceReading
 */

/**
 * 合并态复算的结论：判据自己退 1 = 真红（压 RED 并停手）；零失败 = 绿；
 * 其余（退出码取不到 / 判据退 2 = 它自己答「没有结论」）= 不压码。
 *
 * @param {Array<{ status: number | null }>} failures
 * @returns {"red" | "green" | null}
 */
function mergeStateVerdict(failures) {
  if (failures.length === 0) {
    return "green";
  }
  return failures.some((f) => f.status === 1) ? "red" : null;
}

/**
 * 跑阶段 0。
 *
 * @param {{
 *   run: (cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult,
 *   log: (s:string)=>void,
 *   relay: (r:{stdout:string,stderr?:string})=>void,
 *   opt: any,
 *   root: string,
 *   up: {remote:string|null, base:string|null, source:string},
 *   baseRef: string|null,
 *   baseBranch: string|null,
 *   slug: string|null,
 *   cnbOk: boolean,
 *   handle: string|null,
 *   handleSource?: string|null,
 *   explicitHandle?: string|null,
 *   readInstances: (root:string)=>Promise<InstanceReading>,
 *   platform?: string,
 * }} ctx
 * @returns {Promise<
 *   | {action:"stop", codes:number[], code:number}
 *   | {action:"finish", codes:number[]}
 *   | {action:"dry-run", codes:number[]}
 *   | {action:"continue", codes:number[], branch:string, sha:string, slug:string,
 *      frags:string[], landableFrags:string[], staged:string[], unstagedModified:string[], untracked:string[]}
 * >}
 *   `stop` = 原样返回那个码（不打印「结论」，与本段此前那几处提前 return 同形）；
 *   `finish` = 把 `codes` 交给装配层的 `finish`；`dry-run` = 装配层直接退 `GREEN`。
 */
export async function runPreflightStage(ctx) {
  const {
    run,
    log,
    relay,
    opt,
    root,
    up,
    baseRef,
    baseBranch,
    slug,
    cnbOk,
    handle,
    handleSource = null,
    readInstances,
    platform = process.platform,
  } = ctx;
  /** 本段累积的结论（与装配层同一个口径：只追加，由调用方合并）。 */
  const codes = /** @type {number[]} */ ([]);

  const head = run("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  let branch = head.stdout.trim();
  if (head.status !== 0 || !branch) {
    log(
      `[ship] 取不到 HEAD ⇒ 非 git 检出 / 游离 HEAD（${codeTag(CODE.PREFLIGHT)}）` +
        " ⇒ 先到一个 git 检出里重跑；这一格没有结论（不是「通过」）",
    );
    return { action: "stop", codes, code: CODE.PREFLIGHT };
  }
  /* ── 建分支那一格（`--branch`，显式才动 ref）──────────────────
   * 这一格原本只会打印一句「先 git checkout -b feat/<描述>」然后退 1 —— 于是脚本在
   * 「人还没有分支」的时刻是旁观者：第一次跑的屏幕输出全部作废，人得先离开这条链
   * 手动建完再回来跑第二遍。名字仍然只由人给（判断不在这里），脚本只补「动 ref」
   * 那半件机械事；四态的判断在 `decideCreateBranch`。 */
  const wantName = (opt.branch ?? "").trim();
  const cb = decideCreateBranch({
    requested: wantName === "" ? null : wantName,
    current: branch,
    existsLocal: wantName
      ? run("git", ["show-ref", "--verify", "--quiet", `refs/heads/${wantName}`]).status === 0
      : false,
    existsRemote: wantName
      ? run("git", [
          "show-ref",
          "--verify",
          "--quiet",
          `refs/remotes/${up.remote ?? "origin"}/${wantName}`,
        ]).status === 0
      : false,
  });
  if (cb.requested) {
    if (cb.act) {
      if (opt.dryRun) {
        log(
          `[ship] --dry-run：不建分支。计划里第一跳是 git checkout -b ${cb.branch}；` +
            `下面几行的读数仍取自当前 HEAD（${branch}）—— 预览不替人动 ref。`,
        );
        branch = cb.branch;
      } else {
        const co = run("git", ["checkout", "-b", cb.branch]);
        relay(co);
        if (co.status !== 0) {
          log(
            `[ship] 建分支没成（exit ${co.status}）⇒ 停（${codeTag(CODE.PREFLIGHT)}）：` +
              "后面每一跳的分支名都取自它，" +
              "这一格没有结论，不拿一次失败的 checkout 冒充「已经在分支上」。",
          );
          codes.push(CODE.PREFLIGHT);
          return { action: "finish", codes };
        }
        log(
          `[ship] ✓ 已建并切到分支 ${cb.branch}（未提交的改动照带）。` +
            "本地 `master` 上若还留着误提交，本脚本**不动**它——`git reset --hard` 是" +
            "破坏性动作，AGENTS 硬规则 6 那三步由人执行。",
        );
        branch = cb.branch;
      }
      codes.push(CODE.GREEN);
    } else if (cb.code === CODE.RED || cb.code === CODE.NOT_RUN) {
      log(`[ship] ${cb.reason}`);
      codes.push(cb.code);
      return { action: "finish", codes };
    } else {
      log(`[ship] ${cb.reason}`);
      codes.push(CODE.GREEN);
    }
  }
  if (branch === "master" || branch === "HEAD") {
    log(
      `[ship] 当前在 \`${branch}\` 上。本仓不许直连主干（硬规则 6）⇒ 先：` +
        `git checkout -b feat/<描述>（${codeTag(CODE.PREFLIGHT)}）`,
    );
    codes.push(CODE.PREFLIGHT);
    return { action: "finish", codes };
  }
  const shaRes = run("git", ["rev-parse", "HEAD"]);
  const sha = shaRes.stdout.trim();
  const dirty = run("git", ["-c", "core.quotePath=false", "status", "--porcelain"]);
  const { staged, unstagedModified, untracked } = parsePorcelain(dirty.stdout);
  /* 「单 PR 单变更」数的是**这条分支相对上游带进来的**碎片。这一格错过两次，
   * 两次都是「挑了最省事的那个取数面」：
   *   ① `git ls-files changelog.d` → 数出 **118 份**（整个目录的存量）⇒ 恒真，
   *      那条守卫等于没有，而它看起来像在判什么，比不判更糟；
   *   ② 改成只看工作树 → 第一次跑把碎片提交掉之后，工作树干净 ⇒ **恒假**，
   *      于是 `pnpm ship --merge`（同一条分支上的第二次跑）在 preflight 就被拒。
   * 正确的面是**两者取并**：分支相对上游基线已提交的 + 还没提交的。
   * 「同一条分支上重跑要还能过」这一向是 ② 的修法自己带出来的，见用例。 */
  const branchFragRes = baseRef
    ? run("git", [
        "-c",
        "core.quotePath=false",
        "diff",
        "--name-only",
        `${baseRef}...HEAD`,
        "--",
        "changelog.d",
      ])
    : { stdout: "" };
  const workFragRes = run("git", [
    "-c",
    "core.quotePath=false",
    "status",
    "--porcelain",
    "--",
    "changelog.d",
  ]);
  const frags = [
    ...new Set([
      ...branchFragRes.stdout
        .split("\n")
        .map((s) => s.trim())
        .filter((p) => p.endsWith(".md")),
      ...workFragRes.stdout
        .split("\n")
        .map((l) => l.slice(2).trim()) // `XY <path>`：前两列是状态位
        .filter((p) => p.endsWith(".md")),
    ]),
  ];
  /* 落地验真只认**本分支带进来的**碎片（ISSUE #3714）：工作区里可能躺着下一件
   * 差事的在途碎片（未提交、不属于本分支），把它也算进「必须在合并提交里」
   * 会让并行工作的下一次合并被误判成「没验真」。分支侧 diff 是「这个 PR 带了
   * 什么」的权威面；只在工作区的碎片照常进 `frags`（单子读数用），但不参与
   * 落地验真，这里念一行说明去向。 */
  const landableFrags = branchFragRes.stdout
    .split("\n")
    .map((s) => s.trim())
    .filter((p) => p.endsWith(".md"));
  const workOnlyFrags = frags.filter((p) => !landableFrags.includes(p));
  if (workOnlyFrags.length > 0) {
    log(
      `[ship] 在途碎片（工作区有、未随本分支落地 ⇒ 不参与合并验真）：${workOnlyFrags.join("、")}`,
    );
  }

  log(
    `[ship] 分支 ${branch} · sha ${sha.slice(0, 8)} · 仓库 ${slug ?? "(取不到)"}` +
      ` · 远端 ${up.remote ?? "(无)"} · 基线 ${baseRef ?? "(取不到)"}` +
      `（来源 ${up.source}${baseRef === null ? " ⇒ 碎片那一查没有事实源，见下" : ""}）`,
  );
  /* 陈旧基线读数（ISSUE #4951）：从上一笔分支尖端（squash 落地后不在 master 历史里）
   * 直接开下一笔分支时，`git cherry` 会把那些已落地的提交标成 `-` —— 它们会随本笔
   * PR 再背进去（标题取错、合并验真退 2，#4945 现场）。这里只念警示与出口，
   * 不参与退码（与 ticketReading 同一口径：读数不判结论）；判据取不到就跳过，
   * 不冒充「查过没有」。 */
  if (baseRef) {
    const cherry = run("git", ["cherry", baseRef, "HEAD"]);
    if (cherry.status === 0) {
      for (const l of staleBaseReading(cherry.stdout).lines) {
        log(l);
      }
    }
  }
  log(
    `[ship] 暂存 ${staged.length} 项 · 未暂存 ${unstagedModified.length} 项 · 未跟踪 ${untracked.length} 项 · changelog.d 碎片 ${frags.length} 份`,
  );
  /* 「这次变更挂在哪张单子上」在这一格念出来 —— 它是**读数**，不参与退码。
   * 放在这里而不是别处的理由：这是整条链上唯一一处「碎片文件名 + 首行段落」都还在手边、
   * 而写动作一个都没发生的时刻。此前的读数时机只有最危险那一格（`--close-issue` 在
   * **合并已发生之后**才发现标题里没有号），那等于让「没立案」一路走到主干。 */
  const ticket = frags.length > 0 ? ticketReading({ root, fragments: frags }) : null;
  if (ticket) {
    for (const l of ticket.lines) {
      log(l);
    }
  }
  /* 单子的另外两格：谁提的、按什么优先级 —— 同样是读数，不参与退码（ISSUE #2175）。
   * 「提单人」这一格平台给不了：issue 是被 token 的账号本体创建的，多份并行检出回读到的
   * `author` 逐字相同（实测），而提交那一侧的通道（git author 子地址）在单子上不存在
   * —— 见 `docs/guides/git-identity.md` §4。留痕因此只能写在单子上。
   * 名字是**人填的还是取的**（ISSUE #2355）另念一行：`CodeBuddy`（取自 `CNB_NPC_NAME`）
   * 与 `yuedu-win`（你填的）对读者是两件事，而这一行是唯一能让人发现自己被自动命名的地方。
   * 出口那两句只在「缺单」或没配留痕时念：都在场时不必每次刷屏。 */
  if (handle && handleSource && !HANDLE_SOURCES.explicit.has(handleSource)) {
    log(
      `[ship] 留痕短名 ${handle} 是**取的**（${handleSource}），不是你填的 ⇒ ` +
        `换台机器 / 换会话会变。要固定就在这一份检出的 \`.env\` 里写一行 ` +
        `\`${DEV_HANDLE_ENV_KEY}="<短名>"\`（下一动作：\`pnpm env:init\` 会照这条链把值落下去）。`,
    );
  }
  for (const l of issueAuthoring({
    handle,
    platform,
    root,
    showExits: !handle || (ticket?.anonymousFixed.length ?? 0) > 0,
  }).lines) {
    log(l);
  }
  /* 本检出的应用服务此刻在不在跑 —— 一格**读数**，不参与退码。放在这里是理由：这是
   * 整条链上唯一一处「还没动手、而机器的状态可以顺手交代」的时刻。真收在 `--reap`
   * （见 `ship.mjs` 的 `main`），两半共用同一条归属判据；读不出来就念「读不出来」，不圆成「无」。 */
  try {
    logInstanceReading(log, await readInstances(root));
  } catch (error) {
    log(
      `[ship] 本检出应用实例：读不出来（${error instanceof Error ? error.message : String(error)}）` +
        " ⇒ 这一格不构成结论，也不参与退码",
    );
  }
  /* `.env` 缺键的读数与启动器**同一份实现**（`envInitHint`，ISSUE #2205）：`pnpm dev` /
   * `pnpm start` 两个入口都会念，而 `pnpm ship` 这条常走的路此前不念 —— `.env` 缺键的人
   * 在这里只看到别的读数，看不到「跑一次 `env:init` 会补哪些键」（其中就有留痕那一行）。
   * 与上面那两格同口径：**只念不改**，不写文件、不参与退码。 */
  const envHint = envInitHint(root);
  if (envHint) {
    log(`[ship] 环境配置提醒：${envHint}`);
  }
  if (unstagedModified.length + untracked.length > 0 && opt.adds.length === 0) {
    log("[ship] 还有未暂存的改动，而本次没给 --add ⇒ 暂存面由你负责，脚本不替你 `git add -A`。");
  }
  /* `--no-commit` 那一跳的显式读数（ISSUE #5255）：提交段整段跳过，工作区里的改动
   * 不在 HEAD 里、平台也看不到。逐条点名，避免「本地已修、平台仍红」的白跑一轮。
   * 只念不拦，也不改提交段的语义（是否阻断另议）。 */
  if (opt.noCommit === true) {
    /* 形态先行（ISSUE #5489）：这一跳替人干了什么、那两枚旗标各自去哪 —— 逐条点名，
     * 免得「已由我自己提交过」这句唯一的事实被读成「脚本核对过了」。 */
    for (const line of noCommitModeReading(opt)) {
      log(line);
    }
    for (const line of noCommitOutsideHeadReading({ unstagedModified, untracked })) {
      log(line);
    }
  }
  if (baseRef === null) {
    log(
      `[ship] 取不到可比的上游基线（上游 ${up.base ?? "(无)"} 不存在或这条分支还没有上游）` +
        " ⇒ 「分支带进来了哪些碎片」这一格**没有事实源**。这不是「没有碎片」，" +
        `也不是「通过」（${codeTag(CODE.READOUT_MISSING)}）：` +
        "先 `git fetch` 或给这条分支设上游（`git branch -u <远端>/master`）。\n",
    );
    codes.push(CODE.READOUT_MISSING);
    return { action: "finish", codes };
  }
  if (frags.length === 0) {
    log(
      `[ship] 没有 changelog.d/ 碎片（比的是 ${baseRef}...HEAD 与工作树）` +
        ` ⇒ 单 PR 单变更那条不成立（§13.10.5）（${codeTag(CODE.PREFLIGHT)}）。先补一份。`,
    );
    codes.push(CODE.PREFLIGHT);
    return { action: "finish", codes };
  }
  if (!slug) {
    log(
      `[ship] 取不到远端 \`${up.remote ?? "(未解析出远端名)"}\` 的 org/repo` +
        " ⇒ 后面的平台动作没有执行者（不是「不需要」）",
    );
    codes.push(CODE.NOT_RUN);
    return { action: "finish", codes };
  }

  if (opt.dryRun) {
    log("[ship] --dry-run：下面是将要执行的命令，**一条都没跑**：");
    for (const c of planCommands({
      branch,
      sha,
      slug,
      adds: opt.adds,
      // 这里刻意保留 ||：判的是「有没有给」，两者都空才算没给（空串也是没给）。
      hasMessage: Boolean(opt.message || opt.messageFile),
      noCommit: opt.noCommit === true,
      merge: opt.merge,
      closeIssue: opt.closeIssue,
      cleanBranch: opt.cleanBranch,
      createBranch: cb.act ? cb.branch : null,
      remote: up.remote,
      baseBranch,
      handle: handle ?? null,
      prBodyFile: Boolean(opt.prBodyFile),
    })) {
      log(`        $ ${c}`);
    }
    return { action: "dry-run", codes };
  }
  if (!cnbOk) {
    log("[ship] 这台机器上没有可用的 cnb ⇒ 平台侧那几段（PR / 轮询 / 合并）没有执行者。");
    log("[ship] 本地两段照跑；跑完请自己开 PR。这一格记「没跑起来」，不记「已完成」。");
  }

  /* ── 依赖新鲜度（硬规则 25 / 规范 §13.5.13）────────────────────────
   * 判据自己就把三件不同的事分得很清（`--json` 的 `installDrift.state` / `envBroken`），
   * 但**退出码只有一个非零值同时盖住它们**。此前这里只看退出码，于是「依赖压根没装」
   * 被念成「新鲜度红了」—— 而「红了」在本仓的口径里是**事实**（三态码 1），
   * 与硬规则 26 / §13.6.3 正面冲突：`node_modules` 缺失只表示「还没装」，
   * **不表示「本机跑不了门禁」**。判据的措辞反过来教人做那条明令禁止的事，
   * 后果是新克隆 / 评审容器 / NPC 工作区里整条 ship 链一步都走不了（ISSUE #2390）。
   *
   * 所以这一格读**判据自己的原值**，只读退出码这一条不够（红线③：结论来自既有执行者）：
   *   · `no-install` ⇒ 7 PREFLIGHT（没跑起来家族，且不构成结论）：本地两段与平台两段
   *     照跑，它们不需要 `node_modules`；
   *   · `envBroken`（拿不到 git 状态）⇒ 5 READOUT_MISSING：出口是修 git 读数，
   *     `pnpm install` 治不了；
   *   · 真漂移（②/③ 任一命中）⇒ 保持 1：那才是「有事实是红的」。
   * （#3083 码表化之前这三处分别念 2 / 2 / 1；行为变更记在 changelog 碎片里。） */
  const fresh = run("node", ["scripts/gates/check-deps-freshness.mjs", "--json"]);
  const freshState = readFreshnessState(fresh);
  if (freshState === "clean") {
    codes.push(CODE.GREEN);
  } else if (freshState === "drift") {
    /* drift 不是一种病（ISSUE #3201）：② 基线漂移的出口是 `git pull`，
     * ③ 安装漂移（切换分支 / 换基线的现场）与 `git pull` 无关，出口是
     * `pnpm deps:sync`。按判据 `--json` 的原值分形态转述
     * （话术本体在 `freshnessDriftAdvice`，纯函数、可单测）；
     * 退出码不动 —— 「有事实是红的」依旧。 */
    for (const line of freshnessDriftAdvice(fresh).lines) {
      log(line);
    }
    codes.push(CODE.RED);
    return { action: "finish", codes };
  } else if (freshState === "no-install") {
    log(
      "[ship] 依赖还没装（判据原值 `installDrift.state = no-install`）⇒ 下一动作：" +
        "`pnpm install`。",
    );
    log(
      "[ship] 这不是「新鲜度红了」，也不是「本机跑不了门禁」—— 硬规则 26：`node_modules` " +
        `缺失只表示还没装（${codeTag(CODE.PREFLIGHT)}）。` +
        "提交 / push / 平台那几段都不需要它，照跑；要跑门禁先 `pnpm install`。",
    );
    codes.push(CODE.PREFLIGHT);
  } else if (freshState === "env") {
    log(
      "[ship] 依赖新鲜度判据没跑起来（判据原值 `envBroken`：拿不到 git 状态）" +
        ` ⇒ 出口是修 git 读数，\`pnpm install\` 治不了这一格（${codeTag(CODE.READOUT_MISSING)}）。`,
    );
    codes.push(CODE.READOUT_MISSING);
  } else {
    /* 判据没给出可读的结论（起不来 / 退了非零而 `--json` 的形状对不上）——
     * 照样不许念成「红了」，也不许念成「没问题」。 */
    log(
      `[ship] 依赖新鲜度判据没有给出可读的结论（exit ${fresh.status}，` +
        `\`--json\` 的读数不完整）⇒ 这一格没跑起来（${codeTag(CODE.READOUT_MISSING)}），` +
        "不构成结论，也不念成「红了」。",
    );
    codes.push(CODE.READOUT_MISSING);
  }

  /* ── D0 预跑（ISSUE #3200）：提交之前把形态的红一次报齐 ──────────────
   * 清单不在这里抄第二份 —— 从 `.githooks/pre-commit` 的 D0 组里解析
   * `run "<标签>" <命令>` 步骤行（与 `check-gate-executors.cjs` 认的是同一批行），
   * 钩子里加一步，预跑自动跟上。每一步按**原样命令**起子进程，红不红只看各判据
   * 自己的退出码（红线③：不另立判定）；预跑红 ⇒ 本格落 RED 停手，与「提交钩子
   * 会拦下它」同权 —— 不是「提示一下照跑」，省的就是那次提交往返。
   * 清单取不到（文件不在 / 组形状变了）⇒ 念一句跳过、不冒充结论：
   * 提交时钩子照判，这一格只是不预付。跳过条件与耗时读数由机制层给
   * （`ship-preflight-d0.mjs`），这里只接线。 */
  const d0 = decideD0PreRun({
    enabled: opt.preflightD0,
    dryRun: opt.dryRun,
    adds: opt.adds,
    stagedCount: staged.length,
    depsState: freshState,
  });
  if (d0.run) {
    let hookText = null;
    try {
      hookText = readFileSync(join(root, ".githooks", "pre-commit"), "utf8");
    } catch {
      /* 读不到 ⇒ 下面统一按「取不到」处置，不在这里冒充结论。 */
    }
    const parsed = hookText === null ? { steps: [], closed: false } : parseD0RunLines(hookText);
    /* 零步同样算「取不到」：登记处里总有步骤（用例对真钩子钉着），
     * 读出零只可能是步骤行的形状漂了 —— 不许把「0 步全绿」念成结论。 */
    if (!parsed.closed || parsed.steps.length === 0) {
      log(
        formatD0PreRunLine({
          failures: 0,
          total: 0,
          ms: 0,
          skippedLine: "取不到 .githooks/pre-commit 的 D0 清单 ⇒ 提交钩子照判",
        }),
      );
    } else {
      const steps = selectPreRunSteps(parsed.steps);
      const pre = preRunD0Steps({ steps, run, relay, log });
      log(
        formatD0PreRunLine({
          failures: pre.failures.length,
          total: steps.length,
          ms: pre.ms,
          skippedLine: null,
        }),
      );
      if (pre.failures.length > 0) {
        /* 有步骤没跑起来（退出码取不到）⇒ 落「没跑起来」家族，不念成
         * 「有事实是红的」—— 与上面新鲜度那一格同口径。 */
        const inconclusive = pre.failures.some((f) => f.status === null || f.status < 0);
        codes.push(inconclusive ? CODE.NOT_RUN : CODE.RED);
        return { action: "finish", codes };
      }
      codes.push(CODE.GREEN);
    }
  } else if (d0.why !== null) {
    log(formatD0PreRunLine({ failures: 0, total: 0, ms: 0, skippedLine: d0.why }));
  }

  /* ── 合并态复算（ISSUE #5560）：「一处登记、人人改同一行」的那份清单，过不过 ──
   * #5548 的现场：本地把基线并进分支得到的那棵树全绿，而平台合成的合并态红在
   * 「台账是旧的」—— 台账的每一格是「路径 ⇄ 分类 ⇄ 理由」的三元组，两边在文本上
   * 不冲突、在语义上互相撤销时 git 一声不响。这一格把**合出来的那棵树**造出来
   * （`git merge-tree --write-tree`，只读：不建 worktree、不动工作区、不改 ref），
   * 只把这一簇清单换成合并态的版本，跑既有判据 —— 红不红只看判据自己的退出码。
   * 判据面登记在 `ship-merge-state.mjs` 的 `MERGE_STATE_GATES`（不在这里抄第二份）。 */
  const mergeRecheck = decideMergeStateRecheck({ dryRun: opt.dryRun, baseRef });
  if (!mergeRecheck.run) {
    log(
      formatMergeStateLine({
        failures: 0,
        total: 0,
        ms: 0,
        skippedLine: mergeRecheck.why,
        why: null,
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        base: baseRef ?? "(取不到)",
      }),
    );
  }
  if (mergeRecheck.run) {
    const tree = mergeStateTree(run, { baseRef });
    const snapshot = tree.ok
      ? materializeMergeSnapshot(run, { baseRef, tree: tree.tree, gates: MERGE_STATE_GATES })
      : { ok: /** @type {const} */ (false), why: tree.why };
    if (snapshot.ok) {
      try {
        const merged = runMergeStateGates({
          gates: MERGE_STATE_GATES,
          dir: snapshot.dir,
          run,
          relay,
          log,
        });
        log(
          formatMergeStateLine({
            failures: merged.failures.length,
            total: MERGE_STATE_GATES.length,
            ms: merged.ms,
            skippedLine: null,
            why: null,
            base: baseRef,
          }),
        );
        /* 判据自己退 1 = 它在合并态上**真的红了** ⇒ 落 RED 停手（这一格唯一的存在理由）。
         * 其余（退出码取不到 / 判据退 2 = 它自己答「没有结论」）⇒ **不压码**，
         * 与下面「不可测」同一条口径：量不出来不改变这一轮的结论。 */
        const verdict = mergeStateVerdict(merged.failures);
        if (verdict === "red") {
          codes.push(CODE.RED);
          return { action: "finish", codes };
        }
        if (verdict === "green") {
          codes.push(CODE.GREEN);
        }
      } finally {
        rmSync(snapshot.dir, { recursive: true, force: true });
      }
    } else {
      /* ⚠️ 这一格**不压码**：它答的是「我量不出来」，而量不出来不该改变这一轮的结论 ——
       * 把它压成 `NOT_RUN` 会让一次 push 从「全绿」变成「没跑起来」（甚至盖掉后面
       * 真正红的那一格，§13.5.25 的「本地产出凭证」同理）。降档永远要被读出来，
       * 所以读数行照念「没有结论」；**红**才压 `RED`（矩阵那半格是这一格唯一的存在理由）。 */
      log(
        formatMergeStateLine({
          failures: 0,
          total: 0,
          ms: 0,
          skippedLine: null,
          why: snapshot.why,
          base: baseRef,
        }),
      );
    }
  }

  return {
    action: "continue",
    codes,
    branch,
    sha,
    /* slug 在这一格已经被 `!slug` 那道闸收窄成 string：装配层拿到的就是它，
     * 不再对 `string|null` 做一次「反正不会空」的断言。 */
    slug,
    frags,
    /* 落地验真只认本分支带进来的碎片（#3714）；工作区在途的那几份只进读数。 */
    landableFrags,
    /* 工作树三列状态由本段读一次、交给 commit 那一段用：同一轮里读两次会让
     * 「该暂存什么」与「刚才念的读数」出现两个答案。 */
    staged,
    unstagedModified,
    untracked,
  };
}
