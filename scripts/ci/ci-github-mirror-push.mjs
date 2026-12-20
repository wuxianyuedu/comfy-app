#!/usr/bin/env node
/**
 * `ci-github-mirror-push.mjs` —— 双远端镜像的**推送 + 派发**一格（ISSUE #2978）。
 *
 * ## 它要回答的那一格
 *
 * 开发流（PR / issue / `pnpm ship`）全在 CNB，而 GitHub Actions 的触发器只认
 * 发生在 GitHub 侧的事件 —— 镜像推送就是把「这次 PR 跑到哪一笔」同步过去的那一跳：
 * 把本跑工作区 HEAD 推到镜像仓库的**专属 ref**，再派发 `repository_dispatch`，
 * 让 `.github/workflows/pr-gate.yml` 按同一笔 sha 起跑。
 *
 * 推的是 `HEAD`（PR 事件上是平台合成的 merge 提交）而不是 PR head：cnb 工作区
 * 跑的就是这份树，GitHub 侧判同一份树才是对账；两个父提交的历史都在可达集里，
 * 推送时一并带上。镜像 ref 按请求 ID 收口（`cnb-pr-<IID>`）—— 不猜源分支名的
 * 环境变量形状，也没有同名互踩。
 *
 * ## 边界
 *
 * 1. **fail-closed**：令牌 / 请求 ID / HEAD / 目标仓库取不到 ⇒ 退 `2`（没跑起来），
 *    不冒充成功。第 5 条那一跳让「目标仓库还没有」也落进这一类 —— 它是**外部前提**
 *    没落地，不是这一格判出了红。
 * 2. **不打令牌值**（硬规则 17）：令牌只出现在进程参数里；一切回显先过脱敏。
 * 3. **它在主列，且自 2026-11-05 起承重**（ISSUE #2978 立案时放 `endStages`；#3051 前移进主列，
 *    同一单的期望第 3 条在回读格上线后落地）：平台的 `endStages` 语义是「stages 跑完才执行」，
 *    而这条流水线实测整跑 2546s ⇒ GitHub 那一跑最早只能在一个多小时后起跑，等「读回 GitHub
 *    对同一笔 sha 的判决」那一格上线就成了串行。前移是为了并行；主列的退码**承重**（某格
 *    `error` 会把后面的格整片 `skipped`），所以这里的取舍是刻意的：**推不出去 = 这跑没判过
 *    = 不许合**。`.cnb.yml` 主列那一格因此**不再带 `--readout`**。push 出口（#3426）同样
 *    不带：它也挪到了平台池流水线、退码生效。旗标保留给本地自查与快速回退。
 * 4. 推送用 `--force` 不用 `--force-with-lease`：lease 需要 expected 值（要先
 *    `ls-remote` 再推，两跳网络 + 竞态窗），而 ref 按 IID 专属、由并发锁保证
 *    同一 PR 同时只有一跑在推 —— 覆盖自己的旧值正是幂等语义。
 * 5. **推送前先问一次「仓库在不在」**（`ls-remote`，取它第一条 refs 行当代理）。
 *    为什么要有这一跳：目标仓库没建时，`git push` 的回话与「令牌坏了」**逐字同形**
 *    （`Invalid username or token` / `Authentication failed`）—— 现场四次跑都停在
 *    同一句上，读的人只能两边一起猜。分开它们的代价只要一次读，而猜错的代价是把
 *    「前提没落地」当成「判据红了」去改代码（ISSUE #3014 的形态）。
 *    刻意**不**用 HTTP 读 `api.github.com`：那要求令牌带读仓库元数据的权，而这一格
 *    该要的最小面只有 `contents: write`（PR 上游那一族连 `repo-cnb-history:r` 都没有，
 *    见 `.cnb.yml` 的令牌权限读数）；`ls-remote` 用的是**同一条**认证路径与同一枚令牌，
 *    所以「它探通了而推不通」仍然只可能是写权 / 保护规则那一层的事 —— 那才是红。
 *
 * 6. **推送不带本仓的钩子**（`-c core.hooksPath=`，ISSUE #3025 的第二现场）：平台侧检出
 *    是**工作区**，`prepare` 起的每一步都在同一棵树上，于是 `.githooks/pre-push` 会跟着
 *    每一次 `git push` 跑。那一跳判的是「这条分支要不要合进本仓 `master`」，对镜像仓库
 *    这一推没有对象；而它的前置（`refs/remotes/**`、`git-lfs`）在那一形态里都不成立 ——
 *    #3025 给钩子补了「按目的地放行」，但那条判据要求 `git remote get-url` 读得到本仓
 *    remote，平台检出连 remote 都没有（`refs/remotes/**` 零条）⇒ 读不到 ⇒ 按不对称口径
 *    照旧复算 ⇒ 又一次被自家钩子拦死。所以这一跳**不经过任何本地钩子**：`push` 要在
 *    别人的仓库上写东西，本仓的提交门槛对它没有管辖权。
 * 7. **`GIT_DIR` / `GIT_WORK_TREE` 一律不从环境继承**（同上）：平台 `prepare` 里有
 *    `export GIT_DIR=…` 的做法（本仓 `scripts/ci-*.mjs` 就有几处），那一形态下子进程里的
 *    `git push` 会推到别的树上 —— 这一格的每一条 git 调用都显式清掉这两个变量，只吃 `cwd`。
 * 8. **网络抖动的韧性**（判据演进、数字与 30s 首刀细节见 `ci-mirror-retry-policy.mjs` 文件头）：
 *    同一台 runner 时通时不通 ⇒ github.com:443 是间歇抖动而非硬阻断。推送那一跳单独吃一份
 *    4 分钟墙钟预算（`PUSH_RETRY_BUDGET_MS`，从第一刀推送前起算），至多 10 次、退避 5s→50s，
 *    只有 egress ∪ 远端 5xx 消耗重试，认证 / 权限类一次交账。**#3252 起不再先探活**（双跳等于
 *    把同一次出网试两遍，现场探活 6 次耗 201s、内容推送一次都没发起），失败读数直接来自真实推送。
 * 9. **LFS 对象先于 refs 推**（第二批，字体真身那一族）。镜像仓若只有指针文件，
 *    GitHub 侧 `checkout` 开 `lfs: true` 就撞「拉不到对象」的红；但顺序不能倒过来 ——
 *    GitHub 的 pre-receive 会拒掉「推送里引用到的 LFS 对象远端还不存在」的推送
 *    （`GH008: Your push referenced at least N unknown Git LFS objects`），refs 推不进去
 *    时 LFS 那一跳就永远轮不到：新加 LFS 资产的 PR 会死锁。所以**先** `git lfs push <镜像> HEAD`：
 *    **不带 `--all`**（增量由 git-lfs 对账，存量历史不重复计带宽），对象核对通过后再推 refs。
 *    失败 ⇒ exit 1 且**不派发**（派出去只会让 GitHub 侧拿指针文件跑出一格假红）。
 *    七类失败话术、配额风险与收尾小结见 `ci-mirror-failure-report.mjs` 模块头（#3106）。
 *    **之一（#3138）**：`git lfs push <url> HEAD` 有两处依赖「本地 ref 可枚举」——
 *    按 ref 对账该推哪些对象、以及参数 `HEAD` 本身要能解析。平台合成的合并提交 / 工作区
 *    形态下这两件都可能不成立（现场 `Error getting local refs.`）。这一类失败**自动回退**
 *    按对象 OID 推（`git lfs push --object-id`）：清单由 `git lfs ls-files --long` 按
 *    **index** 取（实测：删光 `refs/**` 之后它照样给得出 OID），不经过任何 ref 解析。
 *    回退通了就是通（原路径的 ref 枚举失败不构成结论）；回退也失败才按下面那条交账。
 *    清单为空（本地压根没有 LFS 对象）⇒ 回退没有对象，按原失败交账。
 * 10. **入口那一层也要有终点**（`861623ced` 带进来的回归）：`--master` 的执行面在
 *     `ci-github-mirror-master.mjs`、靠动态 `import` 取；那一份反过来静态 import 本文件。
 *     入口若用**顶层** `await import(...)`，两侧求值互等（本文件求值要等 master，
 *     master 求值要等本文件）⇒ Promise 永不 settle，事件循环空转后 Node 报
 *     `Detected unsettled top-level await` 并以 exit 13 收场：一格红，日志里没有一句
 *     三态读数。所以入口改成 `.then()` 收口（求值同步做完，环自然解开）；那一跳**装载**
 *     另挂显式上限 {@link MIRROR_ENTRY_TIMEOUT_MS} —— 到点按 exit 2 明念「在等什么 /
 *     等了多久 / 最后读数」，不靠 Node 的兜底退码。**只界装载那一跳**：跑起来之后的推送 /
 *     LFS 各自已有上限（见常量注释），外框 10m 包的是它们的最坏墙钟。
 *
 * ## `--master`：push 档（`master 合并复核`）的主干镜像
 *
 * 同一枚令牌、同一条推送链（推 LFS → 核对对象 → `--force` 推 ref → 回读 ref），三件事与 PR 模式不同：
 *
 *   1. **没有 IID**：push 事件上没有 `CNB_PULL_REQUEST_IID`，上下文集换成
 *      `resolveMasterContext()`（只要令牌与 HEAD 两件，ref 恒为 `master`）；
 *   2. **不派发**：`repository_dispatch` 是给 PR 门禁那一跑的起跑枪；master 这一推
 *      服务的对象是 GitHub 侧的 schedule（`daily.yml` / `package-desktop.yml`）——
 *      它们跑默认分支，推完即就位，没有要叫醒的 workflow；
 *   3. **日志前缀是 `[mirror-master]`**：与 PR 那一格的 `[mirror]` 分开 ——
 *      `check-mirror-attendance.mjs` 按格名 + `[mirror]` 正文认 PR 档那一格，
 *      两边各念各的，互不冒充出勤。
 *
 * 推 `HEAD:refs/heads/master` 仍带 `--force`：镜像的语义是「跟住 CNB 的 master」，
 * 这一格红过几跑（漏推）之后，下一推必须能自己追平，不需要人去镜像仓手工对齐。
 *
 * ## 用法
 *
 * ```text
 * node scripts/ci/ci-github-mirror-push.mjs               # 三态退码（CI 主列那一格：承重）
 * node scripts/ci/ci-github-mirror-push.mjs --readout     # 读数档：三态照打点、退码恒 0（本地自查 / 回退）
 * node scripts/ci/ci-github-mirror-push.mjs --dry-run     # 只打印计划与 payload，不发任何请求
 * node scripts/ci/ci-github-mirror-push.mjs --master      # push 档那一格：推 master，不派发
 * node scripts/ci/ci-github-mirror-push.mjs --once --readout
 *     # 托管机实验档（ISSUE #3346）：推送 / 回读 / LFS 推送 / LFS 核对四跳各只试一次、
 *     #   不重试（LFS 核对这一跳自 ISSUE #3400 起一并纳入）；配平台池那条影子流水线
 * node scripts/ci/ci-github-mirror-push.mjs --await-hosted
 *     # 回退档，当前没有活调用点（接线位置与保留理由见 ci-mirror-hosted-await.mjs 文件头）：
 *     # 主列那一格（ISSUE #3346）：先等托管机实验格的结果 —— refs 见本跑 HEAD 即跳过推送，
 *     # 预算（HOSTED_AWAIT_BUDGET_MS）到点没见才落回下面的正常推送
 * ```
 *
 * 环境变量：`GITHUB_MIRROR_TOKEN`（必填）、`GITHUB_MIRROR_REPO`（缺省
 * `wuxianyuedu/comfy-app`）、`CNB_PULL_REQUEST_IID`、`CNB_PULL_REQUEST_TARGET_SHA`
 * （后两件只属 PR 模式；`--master` 不读它们）。
 */
import path from "node:path";
import process from "node:process";

import { dispatchPayload } from "./ci-mirror-payload.mjs";
import { realRunGit, realSleep, runGitWithRetry } from "./ci-mirror-retry-policy.mjs";
import {
  CODE,
  MIRROR_ENTRY_TIMEOUT_MS,
  exitCodeFor,
  isTimeoutHandle,
  runMirror,
} from "./ci-github-mirror-push-parts.mjs";

export {
  CODE,
  DEFAULT_REPO,
  MASTER_REF,
  MIRROR_ENTRY_TIMEOUT_MS,
  buildPushUrl,
  exitCodeFor,
  mirrorRefFor,
  pushArgs,
  resolveContext,
  resolveMasterContext,
  runMirror,
  sanitize,
} from "./ci-github-mirror-push-parts.mjs";

/* 这几件随历次回闸切去 retry-policy / failure-report（#3346 / #3106 / #4315）：本文件已无
 * 本地消费的（gitSubcommand / gitTimeoutFor）改为原样转出；本地还要用的（重试执行器、
 * 真 git 执行器与失败话术）import 后再转出 —— 用例与调用方的导入面一个字不改。 */
export { gitSubcommand, gitTimeoutFor } from "./ci-mirror-retry-policy.mjs";
export { realRunGit, realSleep, runGitWithRetry };
/* 纯拼装切出去之后仍从这里转出，用例与调用方的导入面不用动（见该模块「为什么单独一份」）。 */
export { dispatchPayload };

/* LFS 那一族搬去 `ci-mirror-lfs-push.mjs`（#3146 的 900 行闸）；仍从这里转出，导入面不用改。
 * `MIRROR_REMOTE_NAME` / `lfsLockVerifyOff` 是 #5534 补的两件：那一跳的目标只能是具名
 * remote（裸 URL 派生不出 remote 名，git-lfs 发不出 batch 请求），锁校验跟着同一条 `-c` 关掉。 */
export {
  lfsLockVerifyOff,
  lfsObjectIdPushArgs,
  lfsPushArgs,
  MIRROR_REMOTE_NAME,
  parseLfsObjectIds,
  pushLfsObjects,
} from "./ci-mirror-lfs-push.mjs";

/* 这几件实现搬去 `ci-mirror-failure-report.mjs`（#3106 的 900 行闸）；仍从这里转出，导入面不用改。 */
export {
  classifyLfsPushFailure,
  DISPATCH_STATE_DIR,
  DISPATCH_STATE_FILE,
  explainLfsPushFailure,
  explainRemoteProbeFailure,
  isEgressFailure,
  LFS_FAILURE_KINDS,
  LFS_FAILURE_SHORT_ACTIONS,
  parseLfsObjectCount,
  renderMirrorSummary,
  writeDispatchState,
} from "./ci-mirror-failure-report.mjs";

/**
 * 入口的注入面。全部可缺省：生产路径吃 `.cnb.yml` 那一格的实际形态，
 * 用例吃假件（假定时器 / 永不 settle 的假装载）。
 *
 * @typedef {object} MirrorEntryIo
 * @property {boolean} [awaitHosted] 等托管机实验格的前置（ISSUE #3346；主列那一格带）
 * @property {(handle: unknown) => void} [clearTimer] 清超时定时器（缺省 `clearTimeout`）
 * @property {(dir: string, opts?: object) => void} [mkdirSync] 派发回执的建目录（透传给等托管机前置）
 * @property {() => number} [now] 墙钟注入点（透传）
 * @property {string} [root] 派发回执的落点根（透传）
 * @property {typeof realRunGit} [runGit] git 执行器（透传）
 * @property {(ms: number) => Promise<void>} [sleep] 等待注入点（透传）
 * @property {boolean} [dryRun]
 * @property {Record<string, string | undefined>} [env]
 * @property {() => Promise<{runMasterMirror: MirrorRunner}>} [importMaster] 取 `--master` 档执行面（缺省动态 import）
 * @property {(line: string) => void} [log]
 * @property {boolean} [master]
 * @property {boolean} [once] 三跳各只试一次（托管机实验档，ISSUE #3346）
 * @property {boolean} [readout]
 * @property {(file: string, data: string) => void} [writeFileSync] 派发回执的写文件（透传）
 * @property {MirrorRunner} [runPr] PR 档执行面（缺省 {@link runMirror}）
 * @property {(cb: () => void, ms: number) => unknown} [setTimer] 超时定时器（缺省 `setTimeout`）
 */

/**
 * 执行面（`runMirror` / `runMasterMirror`）的统一形状。
 *
 * @typedef {(io: {dryRun: boolean, env: Record<string, string | undefined>, log: (line: string) => void, readout: boolean}) => Promise<number>} MirrorRunner
 */

/**
 * 入口：跑完 PR 档或 `--master` 档，并保证**每一次等待都有终点**（文件头第 10 条）。
 *
 * 1. **不再是顶层 await**：求值同步收尾 ⇒ `ci-github-mirror-master.mjs` 里那句静态
 *    import 本文件不再与本文件的动态 import 互等（那一形是 ESM 循环顶层 await 死锁，
 *    Promise 永不 settle，Node 只在事件循环空转后报 `Detected unsettled top-level await`
 *    并退 13 —— 红在日志里一个字都对不上）。
 * 2. **装载那一跳显式到期**：到点退 `2` 并明念「在等什么 / 等了多久 / 最后读数」。
 *    悬挂不属于三态任何一形，所以这一档**不经 `exitCodeFor` 折零** ——
 *    `--readout` 的折零以「已经拿到读数」为前提；一个字都没有的等待不是读数。
 *
 * @param {MirrorEntryIo} [io] 注入面（用例用；生产走缺省）
 * @returns {Promise<number>} 交给进程的退出码
 */
export async function runMirrorEntry(io = {}) {
  const { awaitHosted = false, dryRun = false, master = false, once = false, readout = false } = io;
  const env = io.env ?? process.env;
  const log =
    io.log ??
    ((line) => {
      console.log(line);
    });
  const setTimer = io.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer =
    io.clearTimer ??
    ((handle) => {
      if (isTimeoutHandle(handle)) {
        clearTimeout(handle);
      }
    });
  /* `--master` 那一档的执行面在另一份文件（#3148 为回到 900 行闸切出去的）。动态取它：
   * 那一份反过来要 import 本文件的判据与话术，静态互相 import 会成环。 */
  /** @type {() => Promise<{runMasterMirror: MirrorRunner}>} */
  const importMaster = io.importMaster ?? (() => import("./ci-github-mirror-master.mjs"));
  const runPr = io.runPr ?? runMirror;
  const prefix = master ? "mirror-master" : "mirror";
  /* 「最后读数」：超时那一刻手里只有日志末行 —— 它是唯一能指认卡在哪一跳的自证。 */
  let lastLine = "";
  /** @param {string} line */
  const track = (line) => {
    lastLine = line;
    log(line);
  };
  const runIo = { dryRun, env, log: track, once, readout };
  /** @type {unknown} 定时器句柄（`setTimeout` 的返回形态由注入面决定） */
  let timer = null;
  /** @type {number} */
  let code = CODE.NO_FACT;
  try {
    /* 托管机实验格的等待前置（ISSUE #3346）：refs 回读见本跑 HEAD ⇒ 托管机已推送并派发，
     * 本格只落回执、跳过推送（「成功了就不在自托管跑」）；到点没见 ⇒ 落回原有推送（兜底）。
     * 动态 import 与 --master 同一纪律：那一份静态 import 本文件的判据与帮助件。 */
    if (awaitHosted && !master && !dryRun) {
      const hosted = await import("./ci-mirror-hosted-await.mjs");
      if ((await hosted.maybeSkipViaHosted(runIo, io)).skipped) {
        return exitCodeFor(CODE.OK, readout);
      }
    }
    if (master) {
      /** @type {Promise<{kind: "timeout"}>} */
      const deadline = new Promise((resolve) => {
        timer = setTimer(() => {
          resolve({ kind: "timeout" });
        }, MIRROR_ENTRY_TIMEOUT_MS);
      });
      /* 装载完成前不落任何读数：这一支正常情况下一条日志都不打。 */
      const loaded = await Promise.race([importMaster().then((mod) => ({ mod })), deadline]);
      clearTimer(timer);
      timer = null;
      if (!("mod" in loaded)) {
        log(`[${prefix}] 结论：exit 2 —— 等待超时：装载 --master 的执行面（没拿到三态任何一形）`);
        log(`[${prefix}]   在等什么：动态 import ./ci-github-mirror-master.mjs`);
        log(
          `[${prefix}]   等了多久：${Math.round(MIRROR_ENTRY_TIMEOUT_MS / 1000)}s（到点；上限 MIRROR_ENTRY_TIMEOUT_MS，外框 10m 之内）`,
        );
        log(
          `[${prefix}]   最后读数：${lastLine === "" ? "（还没打出任何读数：卡在模块装载）" : lastLine}`,
        );
        log(
          `[${prefix}]   为什么退非零：等待没有终点不属于三态任何一形；--readout 折零以「已拿到读数」为前提`,
        );
        return CODE.NO_FACT;
      }
      code = await loaded.mod.runMasterMirror(runIo);
    } else {
      code = await runPr(runIo);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    log(`[${prefix}] 结论：exit 2 —— 入口抛错（${detail}）`);
    log(
      `[${prefix}]   在等什么：${master ? "动态 import ./ci-github-mirror-master.mjs 与 runMasterMirror" : "runMirror"}`,
    );
    log(`[${prefix}]   最后读数：${lastLine === "" ? "（还没打出任何读数）" : lastLine}`);
    log(`[${prefix}]   为什么退非零：抛错不属于三态任何一形，进程故障不冒充这一格的判决`);
    return CODE.NO_FACT;
  } finally {
    if (timer !== null) {
      clearTimer(timer);
    }
  }
  /* 正常收工才折读数档（ISSUE #3051 / #3106）。 */
  return exitCodeFor(code, readout);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const dryRun = process.argv.includes("--dry-run");
  const readout = process.argv.includes("--readout");
  const master = process.argv.includes("--master");
  const once = process.argv.includes("--once");
  const awaitHosted = process.argv.includes("--await-hosted");
  /* 入口**不再**是顶层 await（文件头第 10 条）：求值同步收尾，跨文件那个环自然解开；
   * 等待的终点交给 `runMirrorEntry` 的显式超时，而不是 Node 的 exit 13 兜底。 */
  runMirrorEntry({ awaitHosted, dryRun, env: process.env, master, once, readout }).then((code) => {
    process.exit(code);
  });
}
