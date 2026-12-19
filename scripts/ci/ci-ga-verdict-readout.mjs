#!/usr/bin/env node
/**
 * `ci-ga-verdict-readout.mjs` —— PR 主列末尾的**承重回读格**（ISSUE #3378 转正）。
 *
 * ## 它替掉的是哪一段
 *
 * 旧 `GitHub 判决回读` 在自托管机上出站轮询 `api.github.com` 的 Actions
 * conclusion（45m 预算），再把几十 MB 日志压成分块打印，最后由
 * `GitHub 判决判定` 折成退码。自托管机到 github.com 的出网间歇不通，而
 * 托管机稳 —— 这一格把「CNB 出站去拉 GitHub 结论」换成「**站内读 GA 送回来的
 * 结论**」：读的是 `GET /{repo}/-/pulls/{n}/commit-statuses`，api.cnb.cool，
 * 与 `GitHub 镜像同步` 那格 `cnb pulls get-pull` 回读同一枚平台注入的
 * `CNB_TOKEN`、同一套站内链路。`ci-github-verdict-*` 那一族出站轮询与日志脚本
 * 保留在盘上，供 `pnpm ship --gh-logs` 按需复验与快速回退，不再在 PR 上跑。
 *
 * ## 数据源只有一个
 *
 * GA `pr-gate.yml` 的收尾 job（`if: always()`）用 `CNB_TRIGGER_TOKEN` 起一条
 * `api_trigger_ga_verdict` 短 build，把 `conclusion` 折成 `GA_VERDICT` 送回；
 * 平台把那条 build 的终态写进**本 PR 预合并 sha** 的 commit-statuses，context
 * 前缀 `cnb/api_trigger_ga_verdict/`。本格只认这一条 context 的**终态**：
 * success ⇒ 绿、failure/error ⇒ 红、pending/running ⇒ 还没判完、缺席/超时 ⇒
 * 没判过（fail-closed）。`cnb/pull_request/*` 那条 context 是**自己这一跑**，
 * 不能拿它给自己作证（自指面），聚合也不读它。
 *
 * ## fail-closed 三态
 *
 * 0 = 读到明确绿；1 = 读到明确红；2 = 没判过（前提不全 / 平台没回 / 到预算
 * 仍 pending 或 status 缺席）。2 与 1 一样折成流水线红，绝不让「GA 没送回来」
 * 被读成绿；占位腿因此不需要 —— 主列这条 build 自己活到出结论，超时即红。
 *
 * ## 判红时那条「错误日志怎么取」的指针
 *
 * 本格只回读 GA 送回的**结论**（commit-statuses），日志里没有失败 job 的正文。
 * 判红时看日志的人/AI 最容易卡在「看了这几行，不知道真正的错误日志去哪找」：
 * 正文由 GA 收尾 job 搬到 CNB（附件 + PR 评论/描述镜像，§13.5.33.4/.6），
 * 本地取回入口是 `pnpm ship --gh-logs pr:<号>`。于是明确判红（code=1）那一眼
 * 多打几行只读提示，把这条入口念出来。绿 / 没判过都不打，避免「没判过」被读成
 * 「有日志可取」；不改三态、不改退码、不发网络请求，`--json` 仍只给一行机器读数。
 *
 * ## 看见的回调一笔都不是本跑 ⇒ 提前收工（ISSUE #6372）
 *
 * `GA 结论判定` 那一格（`api_trigger_ga_verdict`）按设计**不注入**
 * `CNB_PULL_REQUEST_*`（#6218 实测），所以它新增的 `pr_check` 永远比不了、永远落
 * `match` —— 那一格里唯一分得开的只有「回调自己带的 sha」。**能判「这笔回调是不是
 * 本 PR 的」的只有本格**：它查得到平台的 commit-statuses，也回读得出每笔回调 build
 * 绑的 sha（{@link readCallbackOwners}）。
 *
 * 于是 #6240 的「按 sha 归户」在 #6372 又多了一档：归户之后**一笔本跑的都没有**、
 * 而看见的那几笔全部认得出绑的是别人的 sha ⇒ 本跑的回调再等也不会从它们变出来。
 * 这一档与「没判过」**同一个退码**（`2`，fail-closed 拦合），但话术要说清是哪一种，
 * 并且不再把 70m 预算花完 —— 否则 PR 就挂着等一个永远不会来的结论（#6372 的第一跑
 * 正是如此：`status` 里只有 `pr=6367 / sha=e3ff192c` 那笔，本跑 `sha` 根本不是它）。
 *
 * 判据只认已有的归属读数，不比 PR 号：status 项自始至终没有「我属于哪张 PR」这个
 * 字段（#6240 已踩过）。任何一笔认不出 sha ⇒ 不算「只属于别人」，照旧等。
 *
 * ## 用法
 *
 * ```text
 * node scripts/ci/ci-ga-verdict-readout.mjs --pr <IID> --repo <slug> \
 *   [--budget-ms <毫秒>] [--poll-ms <毫秒>] [--json] [--dry-run]
 * ```
 *
 * 令牌取 `CNB_TOKEN`（平台注入）或 `CNB_TRIGGER_TOKEN`。PR 号 / 仓库 slug
 * 从平台注入的 `CNB_PULL_REQUEST_IID` / `CNB_REPO_SLUG` 兜底。
 */
import path from "node:path";
import process from "node:process";

import { shapeOf } from "./ci-ga-verdict-owner.mjs";
import { bindChannel } from "./ci-ga-verdict-annotation.mjs";
import { executorVersionOf } from "./ci-ga-verdict-executor.mjs";
import { CODE } from "./ci-github-mirror-push.mjs";

/* 判红 / 判绿那一行的身份读数住在 `ci-ga-verdict-attribution.mjs`（R5 的 900 行硬闸拆
 * 出来的声明层）；这里再导出一次，让既有调用面（本文件的主流程、用例的转出口）
 * 逐字不变 —— 一份实现、多个出口（§12.18）。 */
import { attributionLines, greenCredentialLines } from "./ci-ga-verdict-attribution.mjs";
/* 「判红了，日志去哪取」那条提示（`max-lines` 400 行口径切出来的那份）：主流程用 + 下面转出。 */
import { errorLogsHint } from "./ci-ga-verdict-hint-logs.mjs";
import { readDispatchEvidence, renderDispatchEvidence } from "./ci-ga-verdict-evidence.mjs";
import {
  ABSENT_MARK,
  DENIED_MARK,
  callbackBuildClockOf,
  readRunShas,
  field,
  readCallbackOwners,
  readCallbackSnList,
  readCallbackStatus,
  STATUS_PREFIX,
} from "./ci-ga-verdict-status.mjs";
/* 收工话术与收工判定住在 `ci-ga-verdict-verdict.mjs`（`finishAndExit` / `stopDecision` /
 * `terminalLookPending`，ISSUE #6491 / #6496 / #6510）：同一份读数的几个消费面，
 * 拆开住会把本文件顶到 `max-lines` 的余量上。 */
import { finishAndExit, stopDecision, terminalLookPending } from "./ci-ga-verdict-verdict.mjs";
import { RETRY_BACKOFF_MS } from "./ci-mirror-retry-policy.mjs";
/* 「回调 build 不动了就再送一次」那一枚读数（ISSUE #6506）住在独立一份里：累计 / 准入 /
 * 该不该重跑 / 念什么，与轮询链隔开 —— 判据与退码一个字都不在那里。 */
import { handleStall } from "./ci-ga-verdict-rerun.mjs";
/* 「回调自报身份」这条证据的读取与缓存（ISSUE #6506 从这份文件搬出去）：缓存规则是
 * **策略**，每多一种「这一读没认出来」的成因长的都是它，轮询链一个字都不用动。 */
import { makeIdentityReader } from "./ci-ga-verdict-identity-reader.mjs";
import { readOption, sendCallback } from "./ci-ga-verdict-callback.mjs";
/* 归属链每一跳的「谁去执行、准它挂多久」（ISSUE #6685）住在独立一份里：它治的是
 * `spawnSync` 的同步阻塞把 `--budget-ms` 变成摆设，与本文件的轮询判据无关。 */
import { makeBudgetedExecutor } from "./ci-ga-verdict-hop-runner.mjs";

/* 读数与归属那一层住在 `ci-ga-verdict-status.mjs`；这里原样再导出，既有 import 逐字
 * 不变（一份实现、多个出口，§12.18）。 */
export {
  belongsToOtherRun,
  ownerOf,
  pipelineIdOf,
  prOfBuild,
  readCallbackOwners,
  readCallbackSnList,
  readCallbackStatus,
  readOneCallbackBuild,
  snOfTargetUrl,
  STATUS_PREFIX,
} from "./ci-ga-verdict-status.mjs";

/* 人读读数那一层同样原样再导出（一份实现、多个出口，§12.18）—— 用例与
 * `tests/no-platform-ci-config.test.ts` 那一族按这个入口 import，逐字不变。 */
export {
  absentLines,
  identityNotRecognizedLines,
  notOursLines,
  otherRunLines,
  ownerShaMissingLines,
  ownersDeniedLines,
  unrecognizedTerminalLines,
  unverifiedLines,
} from "./ci-ga-verdict-hints.mjs";
/* 「那一行比本跑还老」的读数与「只说一次」策略（ISSUE #6624）：话术与策略都在同族件，
 * 本格只负责每轮叫一次（回读格本体贴着 max-lines 余量，见 #6491）。 */
import { makeRunWindowObserver } from "./ci-ga-verdict-hints.mjs";
/* 自报身份那条出路的读数（#6476 / #6487 / #6490）：`missReasonOf` / `identityLine` 把「没
 * 认出来」的成因说成一句（这里要调用），`identityMarkLines` 折成人读话术（这里只做出口）。 */
import { identityLine, identityMarkLines, missReasonOf } from "./ci-ga-verdict-identity-hints.mjs";

/* `shapeOf` 的**判据**住在 `ci-ga-verdict-owner.mjs`（ISSUE #6499）：它读的就是
 * `out.probe` 交出来的那一份对象，两处形状放一起才不会漂开成「读数恒空、没人看得见」。
 * 出口照旧从这里转出去，既有 import 一字未改。 */
export { identityLine, identityMarkLines, missReasonOf, shapeOf };

/* 「这一眼折成什么」那几条纯判据（ISSUE #6372 / #6452）住在 `ci-ga-verdict-fold.mjs`：
 * 一份实现、多个出口（§12.18），既有 import 逐字不变。 */
import { onlyOthersRun, unverifiedStatus, verdictFromStatus } from "./ci-ga-verdict-fold.mjs";

export {
  onlyOthersRun,
  ownersDenied,
  unverifiedStatus,
  verdictFromStatus,
} from "./ci-ga-verdict-fold.mjs";

export { attributionLines, greenCredentialLines } from "./ci-ga-verdict-attribution.mjs";

/** 单次读数请求的墙钟预算（#4446）：无 `signal` 的 fetch 在对端不回话时会挂到
 *  undici 的默认超时；与同族请求层（`ci-github-verdict-request.mjs` 的 30s 档）
 *  对齐。 */
const REQUEST_TIMEOUT_MS = 30_000;

/** 网络类失败连续多少次才放弃整个轮询（#4446）：单次抖动（连接重置 / 代理闪断）
 *  不再直接把剩余的二三十分钟预算丢掉——预算内记一行读数、按退避阶梯续轮；
 *  连续 3 次仍发不出去才落「没判过」（fail-closed 方向不变）。 */
const MAX_CONSECUTIVE_REQUEST_FAILURES = 3;

/** CNB OpenAPI 的缺省服务地址。 */
export const DEFAULT_API_ENDPOINT = "https://api.cnb.cool";

/** 站内短轮询的缺省预算（GA 判据跑完通常远小于它；超时即「没判过」）。
 *
 * 预算对齐 **GA 的最坏路径**（#3593）：`pr-gate.yml` 最重的 `heavy-gates` job 顶层
 * `timeout-minutes: 60`，收尾回调 job（`ga-verdict-callback`）再要 5m，加派发/排队
 * 余量 5m ⇒ 70m。旧值 45m 比 GA 自己的预算还短：GA 正常跑满被 cancel 后才由
 * `if: always()` 发回调时，这里先到点判「没判过」—— 红的是「没等到」，不是 GA 判了红。
 * **别单独动这个数**：`tests/ci-ga-verdict-readout.test.ts` 的不变式用例会拿
 * `pr-gate.yml` 的 job 预算现算这条下限 —— 抬 GA 的 job 预算而不抬这里，当场红。
 *
 * #5807 曾把它压到 30m（「PR 在 30m 上一定出结论」），随后退回 70m：30m 比 GA 自己的
 * 最坏路径还短，等于**用「没等到」替 GA 抢答**。真正该治的不是预算长度，而是
 * 「推送镜像失败后还在等一个永远不会来的结论」—— 那一格由**开跑前取证**兜住
 * （{@link readDispatchEvidence}），与本预算并存：派发失败 ⇒ 一秒不轮询。
 */
export const DEFAULT_BUDGET_MS = 70 * 60 * 1000;

/** 两眼之间的间隔。10s：GA 结论落地后，这里最多再等一个间隔才把 PR 翻绿/翻红
 *  ——「GA 侧已经绿了、CNB 侧迟迟不翻」的体感直接由这个间隔决定（ISSUE #3924）；
 *  70m 预算下 10s 一眼的开销可忽略。 */
export const DEFAULT_POLL_MS = 10 * 1000;

/* 绿 / 红 / 终态三个词表住在 `ci-ga-verdict-verdict.mjs`（折三态那一个出处）——
 * 这里 import 回来给轮询用，别在本文件再写一份。 */

/* 一次 HTTP 读数的最小形状（注入面用），既有调用方逐字不变。 */
/** @typedef {{ok: boolean, status: number, json: () => Promise<any>}} FetchResponse */
/** @typedef {(url: string, init: {headers: Record<string, string>}) => Promise<FetchResponse>} FetchLike */

/* 判红时「日志怎么取」那条提示住在 `ci-ga-verdict-hint-logs.mjs`（`max-lines` 400 行口径
 * 切出来的）；这里再导出一次，既有调用面逐字不变（§12.18）。 */
export { errorLogsHint };

/**
 * 「已经等了多久 / 预算多少」那一句读数（#3593 / ISSUE #5544）：终态那一行与每一眼
 * 未终态**共用一份**（后者原先只打同文，读的人在长预算里看不到自己走到哪一段）。
 *
 * @param {number} nowMs 当前时刻
 * @param {number} deadlineMs 预算到顶的时刻
 * @param {number} budgetMs 总预算
 */
export function waitedLabel(nowMs, deadlineMs, budgetMs) {
  const waitedMin = Math.round(Math.max(0, nowMs - (deadlineMs - budgetMs)) / 60_000);
  return `已等 ${waitedMin}m / 预算 ${Math.round(budgetMs / 60_000)}m`;
}

/**
 * 「没判过」那一档的**统一出口**（三态里的 `2`）：fail-closed，绝不冒充绿。
 *
 * 两个入口共用它：预算到顶（照旧）与**取证提前收工**（派发没发生）。共用一份是
 * 为了让「没等到」在两处念成同一件事 —— 差别只在前面那句原因，退码一个字不改。
 *
 * @param {{json: boolean, state: string | undefined, present: boolean | undefined,
 *   waitedMs: number, log: (line: string) => void}} io 出口参数
 * @returns {number} 恒为 `CODE.NO_FACT`
 */
export function emitNoFact({ json, state, present, waitedMs, log }) {
  log(
    json
      ? JSON.stringify({ code: CODE.NO_FACT, state, present, waitedMs })
      : "[ga-readout] 结论：exit 2 —— 没判过（fail-closed：没等到结论不许合）",
  );
  return CODE.NO_FACT;
}

/**
 * 主流程：站内短轮询，直到拿到终态或预算到顶。
 *
 * @param {{argv?: string[], env?: Record<string, string | undefined>, fetchImpl?: FetchLike, callbackFetch?: import("./ci-ga-verdict-callback.mjs").FetchLike, now?: () => number, sleep?: (ms: number) => void | Promise<void>, log?: (line: string) => void, run?: ((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null, identityOf?: (sn: string) => {pr: string, sha: string}}} io
 *   `run` 是**取证**那一跳的平台执行者（`cnb build …`）；不注入时不取证 —— 取证是
 *   让「等一个不存在的东西」提前收工的增益，缺席时退回「照旧等满预算」的老行为。
 *   `identityOf` 是**只读**的身份读数替身（回调 build 自己日志里那句
 *   `callback sha=… pr=…`）：与 `run` 同一条「证据缺席不作恶」的口径，它不参与任何
 *   判决，只替用例把现场那一形摆出来（归属链 403 时唯一还走得到的那条证据）。
 * @returns {Promise<number>} 0 绿 / 1 红 / 2 没判过
 */
export async function main(io = {}) {
  const argv = io.argv ?? process.argv.slice(2);
  const env = io.env ?? process.env;
  const log =
    io.log ??
    ((line) => {
      console.log(line);
    });
  const now = io.now ?? (() => Date.now());
  const sleep = io.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const fetchImpl = io.fetchImpl ?? fetch;
  const pr = (readOption(argv, "--pr") || env.CNB_PULL_REQUEST_IID || "").trim();
  const repo = (readOption(argv, "--repo") || env.CNB_REPO_SLUG || "").trim();
  /* 本跑预合并 sha 与分支头 sha（ISSUE #6240 / #6442）：取值与强弱都收在 `readRunShas`。 */
  const { mergeShaGiven, headSha } = readRunShas({
    option: (name) => readOption(argv, name),
    env,
  });
  /** 本跑预合并 sha 的**当前值**（信封里那份每眼可能刷新，故不折成常量）。 */
  let mergeSha = mergeShaGiven;
  const token = (env.CNB_TOKEN || env.CNB_TRIGGER_TOKEN || "").trim();
  const endpoint = (env.CNB_API_ENDPOINT || DEFAULT_API_ENDPOINT).replace(/\/+$/, "");
  const budgetRaw = Number(readOption(argv, "--budget-ms") || DEFAULT_BUDGET_MS);
  const pollRaw = Number(readOption(argv, "--poll-ms") || DEFAULT_POLL_MS);
  const budgetMs = Number.isFinite(budgetRaw) && budgetRaw > 0 ? budgetRaw : DEFAULT_BUDGET_MS;
  const pollMs = Number.isFinite(pollRaw) && pollRaw > 0 ? pollRaw : DEFAULT_POLL_MS;
  /* 终态后那一读前先等多久（ISSUE #6519）：平台把那一格的正文写上去要时间，落终态立刻
   * 读仍然读在写完之前（PR #6513 现场：落终态后那一读还是骨架，隔几分钟同一格 89 行）。
   * 默认就是下一拍的间隔（10s）；单独一枚而不是复用 `pollMs`，是因为它只影响这一读 ——
   * 后续各眼的间隔与预算一个字不动。 */
  const finalLookRaw = Number(readOption(argv, "--final-look-wait-ms") || pollMs);
  const finalLookWaitMs =
    Number.isFinite(finalLookRaw) && finalLookRaw >= 0 ? finalLookRaw : pollMs;
  const json = argv.includes("--json");
  /* 仓库 slug 缺席 ⇒ 那几条 `cnb build …` 只会换回 404 / 空体，而它们在旧读数上与「读权
   * 403」「平台没答」长得一模一样（ISSUE #6479 现场为这绕了两跑）。**不是前提门禁**：
   * 平台那条读 status 的 GET 与 slug 无关，照样跑，退码也一个字不改。 */
  if (!json && repo === "") {
    log(
      "[ga-readout] 仓库 slug 缺席（`--repo` / `CNB_REPO_SLUG` 都空）⇒ 归属链与取证那几条 " +
        "`cnb build …` 只会换回 404，读不到任何日志；下一动作是先把它带上。",
    );
  }

  const reasons = [];
  if (!/^\d+$/.test(pr)) {
    reasons.push("PR 编号缺席（--pr / CNB_PULL_REQUEST_IID）");
  }
  if (!repo) {
    reasons.push("仓库 slug 缺席（--repo / CNB_REPO_SLUG）");
  }
  if (!token) {
    reasons.push("令牌缺席（CNB_TOKEN / CNB_TRIGGER_TOKEN）");
  }
  if (reasons.length > 0) {
    for (const reason of reasons) {
      log(`[ga-readout] 前提不成立：${reason}`);
    }
    return CODE.NO_FACT;
  }
  const url = `${endpoint}/${repo}/-/pulls/${pr}/commit-statuses`;
  if (argv.includes("--dry-run")) {
    log(`[ga-readout] DRY-RUN：GET ${url}`);
    return CODE.NO_FACT;
  }
  /* 开跑前先问「派发到底发生没发生」（等的是 GA 的结果，推送镜像失败时那个结果永远不会来）。
   * 只有 `failed` 提前收工：`dispatched` / `unknown` 照旧按预算等。 */
  const evidence = argv.includes("--skip-evidence")
    ? null
    : readDispatchEvidence({
        /* PR 档形态由这枚注入变量判（ISSUE #6606）：注入的令牌恒无 `repo-cnb-history:r`
         * ⇒ 取证那一族列表查询一次都不发。用例注入假 `env` 即可走另一支。 */
        env,
        log,
        pr: Number(pr),
        /* `run` 是注入面：用例给假执行者就不碰平台；**不给**时按检出根起 `cnb`
         * （线上形态）；显式给 `null` 才是「这一跑不取证」。 */
        ...("run" in io ? { run: io.run } : {}),
        slug: repo,
      });
  if (evidence !== null) {
    /* `--json` 只吐机器读数（一行）：取证的人读话术只留给正常档，与「判红提示不给
     * --json」同一条口径 —— 机器消费方不该被一段散文打断。 */
    if (!json) {
      for (const line of renderDispatchEvidence(evidence)) {
        log(line);
      }
    }
    if (evidence.state === "failed") {
      /* 一秒都不轮询：派发没发生 ⇒ GA 那一跑不存在 ⇒ 回调永远不会来。退码仍是 2
       * （没判过 = fail-closed 拦合），只是不再把 70m 预算花在一个不存在的结果上。 */
      /* 派发没发生 ⇒ 这一跑既没有状态也没有在场证明，两枚都是定值。 */
      return emitNoFact({ json, log, present: false, state: "", waitedMs: 0 });
    }
  }
  const deadline = now() + budgetMs;
  let lastState;
  let lastPresent;
  /* 回调自报身份那条路的读数（#6476 / #6487）：走到哪一步 + 实际读到的正文，只喂话术。 */
  let lastIdentity = { identityMark: "", identityText: "" };
  /**
   * 收工口要的那一份「终态后那一眼到底等了多久、读到了什么」（ISSUE #6519）。
   *
   * 三个数只有在这一读真发生过时才有值；没发生过就是「没等」，读者据此分开
   * 「没等到正文」与「压根没等到」（后者是判据没走到那条路）。
   *
   * @param {{at: {mark?: string}, done: boolean, waitedMs: number}} io 这一读的状态
   * @returns {{waitedMs: number, mark: string}} 读数（`done` 为假时 `mark` 是空串）
   */
  const lastFinalLook = ({ at, done, waitedMs }) =>
    done ? { waitedMs, mark: at.mark ?? "" } : { waitedMs: 0, mark: "" };
  const seenOthers = new Set(); /* 已念过的「不入账」读数（同一笔每 10s 一次会淹掉日志） */
  /* 本跑窗口里两条归属读数（旧行 / 本跑期间出现），含「只说一次 + 不掺机器档」：
   * 话术与策略都在同族件，这里只拿一个出口（ISSUE #6624 / #6627，余量见 #6491）。 */
  const observeRunWindow = makeRunWindowObserver({ json, log });
  /** 构建号 → 那笔回调 build 绑的 sha（认过就不再翻列表；值空 = 认过但认不出）。 */
  const ownerShaOf = new Map();
  /** 「真发过请求、平台没给出可用记录」的那几串 sn（ISSUE #6372 第四跑）。
   *  与上面那张表里的空值不同：空值只是「这张表没有它的读数」，而这一枚是
   *  「归属链问过、它没答」的当场读数 —— 只有它能支撑「认不出归属」这一档结论。 */
  const ownerUnanswered = new Set();
  /** 「归属链被读权挡回来了」（ISSUE #6452）：三环里任何一环 403 就记进来。
   *  与上面那一枚同为**输出面**，区别是它回答的是「这条路走不通」而不是「问过没答」。
   *  同一个集合里还挂着 {@link ABSENT_MARK}（ISSUE #6461）—— 那是**比 403 更前一层**
   *  的缺席（这台机器上根本没有 `cnb`），两档的下一动作完全不同，所以分开念。 */
  const ownerDenied = new Set();
  /* 归属链的执行者：**谁去执行、准它挂多久**都在 `ci-ga-verdict-hop-runner.mjs`
   * （ISSUE #6685）—— `ownersRun` 被三处消费（身份读取 / 归属链 / 回调时钟），
   * 漏一处就等于没压预算，所以装配只留这一行。 */
  const ownersRun = makeBudgetedExecutor({ deadline, injection: io, now });
  /* 「同一笔回调 build 连续几眼一动不动」的累计（ISSUE #6506）：连了几眼 / 上一眼那份签名 /
   * 这一轮重送了几次 / 距上一次重送过了几眼。四枚只由 `handleStall()` 改 —— 计数与准入的
   * 先后本身就是判据的一半（现场：`Pending` 12 次后转 `State=Failed`、`updateTime` 不动）。 */
  let rerunState = { reruns: 0, signature: "", sinceRerun: 0, stall: 0 };
  /* 「上一读形态 / 终态后读过没」（ISSUE #6510）：收工之前要不要为那一格补一次读数，
   * 靠 `terminalLookPending()` 拿这两枚判（判据住在 `ci-ga-verdict-verdict.mjs`）。 */
  let finalLook = { mark: "", pending: false };
  let finalLookDone = false;
  /* 「这一次为终态后的那一眼等了几毫秒」（ISSUE #6519）：平台把那一格的正文写上去要时间，
   * 落终态立刻读仍然读在写完之前。等一拍再读；这一枚只喂读数，不改判决 ——
   * 读者要能分开「没等 / 等了但没读到 / 等了读到了」三件事。 */
  let finalLookWaitedMs = 0;
  /* 「回调自报身份」这条证据的读取与缓存搬去了 `ci-ga-verdict-identity-reader.mjs` 的
   * `makeIdentityReader()`（ISSUE #6506）：缓存规则是**策略**，每多一种「这一读没认出来」
   * 的成因长的都是它，轮询链一个字都不用动 —— 它要在这份文件里做的只有交几个出口。 */
  const readIdentity = makeIdentityReader({
    json,
    log,
    repo,
    run: ownersRun,
    version: executorVersionOf,
  });
  /**
   * 同一读再包一层，把「这一格这一刻是不是骨架」这枚**原始读数**交回给收工口
   * （ISSUE #6510）：`terminalLookPending()` 要它决定「落终态之后要不要再读一眼」，
   * 而读取与缓存那一份只认身份与话术。`pending` 不按 `mark` 反推 —— 认不出时
   * `(no-content)` 之外还有 `(denied)` / `(broken)`，它们的下一动作不同。
   *
   * @param {string} sn 回调 build 的构建号
   * @returns {{identity: {pr: string, sha: string}, mark: string, text: string}} 与
   *   {@link makeIdentityReader} 同一份契约（逐字不加字段 —— 调用方按三枚消费）
   */
  const identityReadingOf = (sn) => {
    const reading = readIdentity(sn);
    finalLook = { mark: reading.mark, pending: reading.pending === true };
    return reading;
  };
  /**
   * 不依赖构建历史读权的那一条归属证据（`get-build-stage` → 日志里那句 `callback`）。
   * 注入面优先（用例给假身份就不碰平台）；不注入时走同一份缓存（#6491）。
   *
   * @param {string} sn 回调 build 的构建号
   * @returns {{pr: string, sha: string}} 自报的身份（认不出时为空串）
   */
  const identityOf = (sn) =>
    io.identityOf instanceof Function ? io.identityOf(sn) : identityReadingOf(sn).identity;
  /* 网络类失败连续计数（#4446）：预算内按退避阶梯续轮，连续超限才放弃。 */
  /* 绑定注解通道（只在「认不出归属」那一档调用；按 sn 只问一次，缓存住在通道里）。
   * 拆成 `target` + `run` 两枚是为了贴住本文件那条 `max-lines` 余量口径：一枚九字段
   * 字面量在 printWidth 100 下会被拆成 11 行，而通道要的只是「怎么问」和「窗口多宽」。 */
  const target = { endpoint, fetch: fetchImpl, log, repo, sha: mergeSha, token };
  const bind = bindChannel(target, { json, now, start: deadline - budgetMs });
  let requestFailures = 0;
  for (;;) {
    let response;
    try {
      // oxlint-disable-next-line no-await-in-loop -- 轮询本就是串行等待，并行没有意义
      response = await fetchImpl(url, {
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      requestFailures = 0;
    } catch (error) {
      requestFailures += 1;
      const left = Math.max(0, deadline - now());
      if (requestFailures >= MAX_CONSECUTIVE_REQUEST_FAILURES || left <= 0) {
        log(
          `[ga-readout] 请求连续 ${requestFailures} 次没发出去（预算余 ${Math.round(left / 1000)}s）：${String(error)}`,
        );
        return CODE.NO_FACT;
      }
      const backoff =
        RETRY_BACKOFF_MS[Math.min(requestFailures - 1, RETRY_BACKOFF_MS.length - 1)] ?? 10_000;
      log(
        `[ga-readout] 请求失败（连续 ${requestFailures} 次，${Math.round(left / 1000)}s 后继续轮）：${String(error)}`,
      );
      // oxlint-disable-next-line no-await-in-loop -- 轮询本就是串行等待，并行没有意义
      await sleep(Math.min(backoff, Math.max(0, deadline - now())));
      continue;
    }
    if (!response.ok) {
      log(`[ga-readout] 平台回 ${response.status} ⇒ 没取到读数`);
      return CODE.NO_FACT;
    }
    let payload;
    try {
      // oxlint-disable-next-line no-await-in-loop -- 轮询本就是串行等待，并行没有意义
      payload = await response.json();
    } catch {
      log("[ga-readout] 应答不是 JSON ⇒ 没取到读数");
      return CODE.NO_FACT;
    }
    /* 归属链第二环：这条 status 的 target_url 指哪笔回调 build，那笔 build 绑的 sha
     * 才是它的归属。只翻**还没认过**的那几串 sn，认过一次就进缓存（每 10s 一眼时
     * 不该每眼都翻三页构建列表）。读不到就空表 ⇒ 照旧入账，不改判决。 */
    for (const item of readCallbackSnList(payload)) {
      if (!ownerShaOf.has(item)) {
        ownerShaOf.set(item, "");
      }
    }
    /* 信封自带的 `sha` 一旦读到就收下（见 `mergeSha` 那段注释）：它是这一跑的
     * 预合并 sha，而归属判据要的正是它。读不到就保持原值，一个字不改。
     * ⚠️ 这一段**必须排在归属链之前**：归属链的「按本跑 sha 定向枚举」（ISSUE #6437）
     * 拿的就是这一份值 —— 排在前者永远看到上一眼（首眼为空）的旧值。 */
    const bodySha = String(field(payload, "sha") ?? "").trim();
    if (mergeSha === "" && bodySha !== "") {
      mergeSha = bodySha;
      log(
        `[ga-readout] 本跑预合并 sha 取自应答信封：${bodySha.slice(0, 8)}（--sha 与平台注入都缺席）`,
      );
    }
    const unknownSns = [...ownerShaOf].filter(([, sha]) => sha === "").map(([sn]) => sn);
    /* 「按本跑预合并 sha 定向枚举」（ISSUE #6437）：`fromTargetUrl` 收「从 status 项的
     * `target_url` 认出来的那几笔」，`byRunSha` 收「按本跑 sha 枚举出来的那几笔」。
     * 后者是**归属链的另一端**（前几环都从 `target_url` 起头，而平台那份 status 项
     * 可以不带它 —— #6436 现场一条都没有 ⇒ 一笔都问不出去）。认出来的按 sn 入表，
     * 与前者走同一张表；`ownersRead` 也靠这两份非空来数「这一眼到底问成没问成」。 */
    /** @type {{byRunSha: Map<string, {sha?: string, title?: string, eventUrl?: string}>, fromTargetUrl: number}} */
    const attribution = { byRunSha: new Map(), fromTargetUrl: 0 };
    if (unknownSns.length > 0 || (ownerShaOf.size === 0 && mergeSha !== "")) {
      const found = readCallbackOwners({
        deniedOut: ownerDenied,
        /* 同上（ISSUE #6606）：PR 档 ⇒ 环 3 / 环 2/4 那两族列表查询不发，输出面与「403 挡回来」同形。 */
        env,
        /* `--json` 只吐机器读数那一行（与「判红提示不给 --json」同一条口径）：归属链
         * 的人读散文不进机器档，否则机器消费方会被几行散文打断。 */
        log: json ? () => {} : log,
        run: ownersRun,
        slug: repo,
        sns: unknownSns,
        mergeSha,
        unanswered: ownerUnanswered,
      });
      const linked = new Set(readCallbackSnList(payload));
      for (const [sn, owner] of found) {
        ownerShaOf.set(sn, owner);
        if (linked.has(sn)) {
          attribution.fromTargetUrl += 1;
        } else {
          attribution.byRunSha.set(sn, owner);
        }
        /* 这一轮读出来了 ⇒ 摘掉「问过没答」那枚读数（ISSUE #6472）。但「**问到了记录**」
         * 与「**读到了它能对号的那枚 sha**」是两件事：记录读回来、自报 PR 号是本跑、
         * 而记录里没有 `sha` 字段时（PR #6466 · `cnb-9kj-1k9fvtout5` 现场），那枚读数
         * 必须留着 —— `readCallbackStatus` 的「认得出、只是缺 sha」那一档（`ownerAsked`）
         * 靠它，扫掉就退回「照旧入账」，一笔本跑终态会被折成红。 */
        if (owner.sha !== "") {
          ownerUnanswered.delete(sn);
        }
      }
    }
    /* 枚举出来的那一笔也进这张表（ISSUE #6491）：`target_url` 缺席时它就是这条 status 的
     * 构建号，而 `unknownSns` 只收这张表的键。多笔时无解，与 `onlyOneEnum` 同一条前提。 */
    const one = attribution.byRunSha.size === 1 ? attribution.byRunSha.entries().next() : null;
    if (unknownSns.length === 0 && one?.done === false) {
      ownerShaOf.set(one.value[0], one.value[1]);
    }
    /* 「这一笔认不出是谁的」要说得出为什么（#6372 第三跑）：`payloadSha` 是信封
     * 顶层那份本跑 sha，`ownersRead` 说明归属链**问过平台**（哪怕读回来是空的）。
     * 两枚只喂 `unverified` 那一个读数，不参与入不入账的判定。 */
    const status = readCallbackStatus(payload, { headSha, pr, sha: mergeSha }, ownerShaOf, {
      /* 两枚成因都从同一个 Set 里取（`readCallbackOwners` 的输出面），但折成的布尔
       * **各是各的**（ISSUE #6461）：执行者缺席比 403 更前一层，下一动作完全不同。 */
      absent: ownerDenied.has(ABSENT_MARK),
      denied: ownerDenied.has(DENIED_MARK),
      identityOf,
      ownersRead: true,
      payloadSha: bodySha,
      ownersUnanswered: ownerUnanswered,
      /* 本跑回读格的起始时刻（ISSUE #6624）：早于它的终态行**可能是上一跑**写的（网页重建不改
       * tip ⇒ 复用同一枚预合并合成提交，sha 上分不出来）。只用来出一条读数，不改判决。 */
      runStartMs: deadline - budgetMs,
      /* 上一眼这一族一行都没有（`lastPresent` 就是那一眼的读数，无需另立状态）：
       * 与这一眼的终态合起来 ⇒ 归属由出现时机证明（ISSUE #6627）。 */
      sawAbsentBefore: lastPresent === false,
      ...attribution,
    });
    lastPresent = status.present;
    lastState = status.state;
    /* 本跑窗口里的两条归属读数：旧行（只说、不摘）与本跑期间出现（#6624 / #6627）。 */
    observeRunWindow(status, deadline - budgetMs);
    /* 回调自报身份那条路（#6476 / #6487）：只在本跑那一笔认出了构建号时才问（问的是它自己的日志）。
     * `text` 是实际读到的正文 —— 认不出时靠它把「真没有那一行」与「有、只是判据没认下」分开。
     * 绑定先问一次（按 sn 只发一问）：命中定案时这一问**不发**，缺席 / 未认下时照旧逐字相同。 */
    // oxlint-disable-next-line no-await-in-loop -- 这一问按 sn 只发一次（缓存挡着），轮询本就串行：并行会把归属读数与状态读数打乱
    if (status.sn !== "" && !(await bind.consult(status)).decided) {
      const { mark = "", text = "" } = identityReadingOf(status.sn);
      lastIdentity = { identityMark: mark, identityText: text };
    }
    /* 「这一笔再等也不会动」⇒ 请 GA 侧再送一次（ISSUE #6506）：判据、累计、准入、发请求与
     * 那句读数全在 `handleStall()` 里（它要在这份文件里做的只有交读数与接回累计）。 */
    // oxlint-disable-next-line no-await-in-loop -- 重送是轮询里的一步，串行才有意义
    rerunState = await handleStall({
      clockOf: (sn) => callbackBuildClockOf(ownersRun, repo, sn),
      /* 重送与派发那一跳**同一份**请求形状（§12.18）：`sendCallback` 就是那一条。 */
      send: (ctx) =>
        sendCallback({ ctx: { endpoint, repo, token, ...ctx }, fetchImpl: io.callbackFetch, log }),
      counted: rerunState,
      log,
      pr,
      sha: mergeSha,
      silence: json,
      sn: status.sn,
      state: lastState,
    });
    /* 看见了、但**不是本跑**的那几条（绑的是别的预合并 sha）：念一次读数就够了。
     * 它们是「平台上另有一笔旧判决」，折成红没有任何依据 —— 不入账，也不静默吞掉。 */
    for (const other of status.others) {
      const otherKey = `${other.context}|${other.sha}|${other.state}`;
      if (seenOthers.has(otherKey)) {
        continue;
      }
      seenOthers.add(otherKey);
      log(
        `[ga-readout] 不入账：平台上另一笔回调（build ${other.sn || "(未标)"} 绑 ` +
          `sha=${other.sha.slice(0, 8) || "(未标)"} · state=${other.state || "(空)"}）` +
          `不是本跑（sha=${mergeSha.slice(0, 8) || "(未给)"}）的结论`,
      );
    }
    /* 「认不出是谁的那一笔」不许判红（#6372）：三态仍只由 `verdictFromStatus` 折，这里只把
     * 「证据不足以判它属于本跑」那一档降回 `NO_FACT`（`2`，fail-closed 拦合）。
     *
     * 绑定注解是这一档的**升级出口**（规范 §13.5.33.15）：回调 build 在判定之前把本次派发的
     * 原始事实写进预合并 sha 的 commit 元数据，而那条读路径不要 `repo-cnb-history:r`。
     * 命中要同时满足「`ga-build` 等于这行的构建号」与「`ga-at` 不早于本跑开跑」——
     * 后者是防假权威：重建不改分支 tip ⇒ 复用同一枚预合并 sha，上一跑的键名完全相同。
     * 每轮先问一次（上面 `consult` 已问过 ⇒ 这里复用缓存，不再发网络）；读不到 / 读失败 ⇒ 判决与改动前逐字相同。 */
    const fold = verdictFromStatus(status);
    // oxlint-disable-next-line no-await-in-loop -- 按 sn 只发一问（命中轮次已由 consult 问过），轮询本就串行，与上面 status 那一问同一口径。
    const code = unverifiedStatus(status) ? await bind.resolve(status, fold, CODE.NO_FACT) : fold;
    const notOurs = onlyOthersRun(status);
    const stop = stopDecision({ status, code, deadline, at: now() });
    const {
      codeWithOwner,
      terminalUnknown,
      terminalUnreachable,
      ownerShaMissing,
      ownerIdentifiedBySelfReport,
      otherRun,
    } = stop;
    /* `notVerifiable` 是 `finishHints` 的入参名（`unverifiedStatus()` 那一档）。绑定认下之后
     * 这个前提就不成立了 —— 话术必须跟着判决走，否则同一份日志里会同时出现「判红」与
     * 「绿红未知」两句打架的话。 */
    const notVerifiable = unverifiedStatus(status) && code === CODE.NO_FACT;
    /* 终态之后那一眼（#6510 / #6499 现场）：`stopDecision()` 只看这一眼，而回调刚落终态时
     * 「自报身份」那一格可能正好在这之后才写完。读完再走同一条收工判定（认不出仍是 `2`）。 */
    if (terminalLookPending({ status, stop, at: finalLook, done: finalLookDone })) {
      finalLookDone = true;
      /* 先等一拍再读（ISSUE #6519）：落终态与那一格写完正文不是同一刻，立刻读还是骨架。
       * 只等这一跑剩下的预算，不多花 —— 预算到顶时等 0 毫秒，读数如实念「没等」
       * （那不是「读作通过」，它仍按认不出折 `2`）。 */
      finalLookWaitedMs = Math.max(0, Math.min(finalLookWaitMs, deadline - now()));
      if (finalLookWaitedMs > 0) {
        // oxlint-disable-next-line no-await-in-loop -- 这一等是本次重读序的一部分
        await sleep(finalLookWaitedMs);
      }
      if (!json) {
        log(
          "[ga-readout] 回调已落终态，而「自报身份」那一格这一刻还是骨架 ⇒ 落终态之后再读一眼" +
            `（${finalLook.mark || "(未读)"}；先等 ${Math.round(finalLookWaitedMs / 1000)}s 再读，` +
            "这一读只为认身份，不改判决）",
        );
      }
      identityReadingOf(status.sn);
    }
    if (stop.stop) {
      /* 收工那一刻念什么、退什么住在 `ci-ga-verdict-verdict.mjs` 的 `finishAndExit()`
       * （ISSUE #6491）：与 `finishLine` / `finishHints` 是同一个收工口的四句话，搬出去
       * 只为把这份文件从 `max-lines` 的余量上让开 —— 判据与退码一个字未改。 */
      return finishAndExit({
        attributionLines,
        code,
        codeWithOwner,
        emitNoFact,
        errorLogsHint,
        greenCredentialLines,
        hints: {
          notOurs,
          ownerIdentifiedBySelfReport,
          ownerShaMissing,
          terminalUnknown,
          terminalUnreachable,
          ...lastIdentity,
          notVerifiable,
          otherRun,
        },
        json,
        log,
        mergeSha,
        notOurs,
        prefix: STATUS_PREFIX,
        present: lastPresent,
        pr,
        state: lastState,
        status,
        waited: waitedLabel(now(), deadline, budgetMs),
        waitedWall: Math.max(0, now() - (deadline - budgetMs)),
        finalLook: lastFinalLook({
          at: finalLook,
          done: finalLookDone,
          waitedMs: finalLookWaitedMs,
        }),
      });
    }
    /* 「还没等到终态」有**两种形态**，话术必须分开（ISSUE #6617）：
     *   · `present === false` —— 本跑那一族**一行 status 都没有** ⇒ 回调**还没被派发出来**，
     *     这一刻 GA 仍在跑它自己的判据。实测这段就是几分钟量级：GA run 执行 138–308s，
     *     收尾 job 完成 → 回调 build 建档只差 2–8s，回调本身 p50 3.9s（60 笔样本）。
     *     旧话术在这一支也念「回调 build 已建档…（排队/启动中）」—— 把一件**没发生过**的事
     *     写成现场读数，正是「平台 runner 排队 4–6 分钟」那个假结论的来源（#6572 正文同病）。
     *   · `present === true` 而 `state === ""` —— 这一形才是「已建档、还没跑到『GA 结论判定』
     *     那一格」（ISSUE #3924 当初要分开的就是它：别让「(空)」被读成判据坏了）。
     * 判据共用 `readCallbackStatus()` 那份 `present`，与终态那一支的「status 缺席」同一条口径，
     * 不另立一份；「已等多久 / 预算多少」三档同用 `waitedLabel()`（ISSUE #5544），一个字不动。 */
    const waiting =
      status.state === ""
        ? status.present
          ? "回调 build 已建档、还没跑到「GA 结论判定」那一格"
          : "本跑那一族还没有任何 status 行 ⇒ 回调尚未派发（GA 判定仍在跑）"
        : `state=${status.state}`;
    /* `--json` 只吐机器读数那一行（与归属链散文、判红提示同一条口径）。 */
    if (!json) {
      log(
        `[ga-readout] ${STATUS_PREFIX}：${waiting}（未终态，${waitedLabel(now(), deadline, budgetMs)}），继续等`,
      );
    }
    // oxlint-disable-next-line no-await-in-loop -- 轮询本就是串行等待，并行没有意义
    await sleep(Math.min(pollMs, Math.max(0, deadline - now())));
  }
}

const invokedDirectly =
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (invokedDirectly) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    /** @param {unknown} error */ (error) => {
      console.error(`[ga-readout] 没判过：${String(error)}`);
      process.exitCode = CODE.NO_FACT;
    },
  );
}
