import { failedStageNames, fetchBuildStatus, resolveBuildSn } from "../ci/ci-build-readout.mjs";
import { readBuildVerdict } from "./ship-build.mjs";
import { commitBudgetMs, short } from "./ship-exec.mjs";

/**
 * 一次 `run` 的最小形状（与 `ship.mjs` 注入的那份同源，不在此重新定义判据）。
 * `stderr` 必给（`makeRunner` 的承诺：钩子把原因写在 stderr 侧，吞了就是「只剩一句没理由的红」）。
 * @typedef {(cmd: string, args: string[], opts?: {env?: Record<string,string>, timeoutMs?: number}) => {status: number, stdout: string, stderr: string, error: string | null, timedOut?: boolean, commitOutcome?: string, headBefore?: string, headAfter?: string}} PlatformRun
 */

/**
 * `--rerun-ci` 的**只读前置读数**（相关记录）：动手前看当前 head 已有的 build 终态。
 *
 * 为什么要有这一格（相关记录现场）：节点侧 egress 中断 / runner 掉线期间，同一条 PR 分支上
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
  /* green：不在相关记录的命中面（未终态 / 近期 error / 节点不在场），不出声。 */
}

/**
 * push 被拒之后，把「远端同一 ref **现在**是什么样」现读一次（相关记录）。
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
 * ref 冲突的**补一句读数**：本地跟踪引用与远端当前那一笔不一样时念出来。
 *
 * 分成一句单独的话而不是塞进 `classifyPushFailure` 的 note：后者是「下一动作」，这里
 * 是「当时那两笔 sha 各是什么」—— 一条读数、一条出口，读的人不必在一句话里拆两件事。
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
 * 「并行会话可能已在修同一处」的只读自查话术：远端顶端与本地跟踪引用不一致时给两行。
 *
 * 为什么要有这一格：CI 红派活可能同时落到两个同名短名的会话，后一个会话改完才在 push
 * 撞 ref 冲突，白写一份等价补丁。修 CI 红的第一步（`--diagnose`）与每次 `ship` 阶段 0
 * 都念一次这条读数：先 fetch 看远端那笔，若已经是同一处修复就别重写。
 *
 * 纯函数：读数取不到 / 两边一样 ⇒ 空数组（不编一条假告警）。
 *
 * @param {{aheadCount: number | null, remoteSha: string | null, trackedSha: string | null}} probe
 * @param {{remote: string | null, branch: string}} ctx
 * @returns {string[]}
 */
export function remoteMovedAdviceLines(probe, { remote, branch }) {
  const moved = remoteRefMovedLine(probe, { remote, branch });
  if (!moved || !remote || !probe.remoteSha) {
    return [];
  }
  return [
    `[ship] ⚠ 并行会话自查：${moved}`,
    `[ship]   下一动作：先 \`git fetch ${remote}\` 再看远端那一笔` +
      `（\`git log ${remote}/${branch} --not HEAD\` 或 \`git show ${short(probe.remoteSha)}\`）—— ` +
      "若它已经是同一处修复（同文件 / 同根因），**不要重写、不要并轨**，直接复用远端那笔；" +
      "只有确认是不同的改动，才走 merge / rebase。",
  ];
}

/**
 * 当前分支与它配的远端名（只读；配不到远端时回落 origin，本地跟踪引用不存在仍不会发 ls-remote）。
 * @param {(cmd: string, args: string[]) => import("./ship-exec.mjs").ExecResult} run
 */
export function currentBranchAndRemote(run) {
  const branch = run("git", ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
  const remote =
    run("git", ["config", "--get", `branch.${branch}.remote`]).stdout.trim() || "origin";
  return { branch, remote };
}

/**
 * 接线版并行会话自查：分支有本地跟踪引用时探一次远端，命中不一致就输出两行读数。
 *
 * 只读：只调 `probeRemoteRef`（`rev-parse` / `ls-remote` / `rev-list`），不 fetch、不改 ref、
 * 不参与退码。新分支还没推过（没有跟踪引用）时不发 `ls-remote`。
 *
 * @param {{
 *   run: (cmd: string, args: string[]) => {status: number, stdout: string},
 *   log: (s: string) => void,
 *   remote: string | null,
 *   branch: string,
 * }} ctx
 * @returns {void}
 */
export function logParallelSessionAdvice({ run, log, remote, branch }) {
  if (!remote || !branch || branch === "HEAD" || branch === "master") {
    return;
  }
  const tracked = run("git", [
    "rev-parse",
    "--verify",
    "--quiet",
    `refs/remotes/${remote}/${branch}`,
  ]);
  if (tracked.status !== 0) {
    return;
  }
  for (const line of remoteMovedAdviceLines(probeRemoteRef(run, { remote, branch }), {
    remote,
    branch,
  })) {
    log(line);
  }
}

/**
 * 把 `git status --porcelain` 的输出**按列**分成「已暂存 / 未暂存（已修改）/ 未跟踪」三档。
 *
 * ⚠️ 必须按列取状态位，**绝不能先 `trim()`**：porcelain 每行是 `XY <路径>`，前两字符
 * `X`=索引状态、`Y`=工作树状态。先 `trim()` 会把行首空格吃掉，于是未暂存的 ` M file`
 * 塌成 `M file` 被误判成已暂存（相关记录）—— 那一句读数谎报，还会让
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
 * 陈旧基线读数（相关记录）：`git cherry <基线> HEAD` 的输出 → 警示行。
 *
 * 判的是「`基线..HEAD` 里有没有 patch 已在上游的提交」（输出 `- <sha>`）——
 * squash 合并后，旧分支提交与 master 上的 squash 提交是两个 sha、同内容，旧提交
 * 永不在 master 历史里；从旧分支尖端直接开下一笔分支时，`git cherry` 恰好把这些
 * 已落地的提交标出来（相关记录的现场：PR 标题取到上一笔、合并验真退 2）。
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
        "。",
      "[ship] ⚠ 出口：先重放到最新上游再走 —— " +
        "`git rebase --onto <基线> <旧提交> <分支>` 后强推本分支（或删了重建分支）。" +
        "这一格是**读数**，不拦你。",
    ],
  };
}

/**
 * 提交段「预算到点」的唯一口径（相关记录）：**先回读 HEAD，再下结论**。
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
export function classifyCommitBudgetTimeout({ cm, headBefore, run, log }) {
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
