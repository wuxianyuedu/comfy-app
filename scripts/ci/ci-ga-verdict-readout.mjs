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

import {
  IDENTITY_NO_CONTENT,
  IDENTITY_NO_INPUT,
  isVerdictStageOf,
  shapeOf,
} from "./ci-ga-verdict-owner.mjs";
import { executorVersionOf } from "./ci-ga-verdict-executor.mjs";
import { CODE } from "./ci-github-mirror-push.mjs";
import { readOption } from "./ci-ga-verdict-callback.mjs";
/* 判红 / 判绿那一行的身份读数住在 `ci-ga-verdict-attribution.mjs`（R5 的 900 行硬闸拆
 * 出来的声明层）；这里再导出一次，让既有调用面（本文件的主流程、用例的转出口）
 * 逐字不变 —— 一份实现、多个出口（§12.18）。 */
import { attributionLines, greenCredentialLines } from "./ci-ga-verdict-attribution.mjs";
/* 「判红了，日志去哪取」那条提示（`ci-ga-verdict-hint-logs.mjs`，`max-lines` 400 行
 * 口径切出来的那份）：这里只 import 一次给主流程用，出口另在下面用一枚 `export {}`
 * 转出去 —— 同一份实现、两个出口（§12.18），不写第二条 `export … from` 的重复引用。 */
import { errorLogsHint } from "./ci-ga-verdict-hint-logs.mjs";
import { readDispatchEvidence, renderDispatchEvidence } from "./ci-ga-verdict-evidence.mjs";
import {
  ABSENT_MARK,
  DENIED_MARK,
  readRunShas,
  field,
  identityReadingOfCallbackLog,
  readCallbackOwners,
  readCallbackSnList,
  readCallbackStatus,
  STATUS_PREFIX,
} from "./ci-ga-verdict-status.mjs";
/* 「这一档是谁、下一动作是什么」那几段人读读数住在 `ci-ga-verdict-hints.mjs`
 * （与上面那一层同一个理由：声明层与机制层分开，R5 的 900 行硬闸才够不着）。
 * 这里 import 进来给轮询用，再原样导出给既有 import（用例 / `no-platform-ci-config`）。 */
/* `stopDecision` 也住在那儿（ISSUE #6491 / #6496）：收工口那几枚布尔与 `finishHints`
 * 是同一份读数的两个消费面，拆开住会把两份本文件各自顶到 `max-lines` 的余量上。 */
import { finishAndExit, stopDecision } from "./ci-ga-verdict-verdict.mjs";
import { RETRY_BACKOFF_MS } from "./ci-mirror-retry-policy.mjs";
import { makeRunner } from "../ship/ship-exec.mjs";

/* 读数与归属那一层住在 `ci-ga-verdict-status.mjs`（R5 的 900 行硬闸拆出来的）；这里
 * 原样再导出，让既有 import（用例、`tests/no-platform-ci-config.test.ts` 那一族）逐字
 * 不变 —— 一份实现、多个出口（§12.18）。 */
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

/**
 * 一次 HTTP 读数的最小形状（注入面用）。
 *
 * @typedef {{ok: boolean, status: number, json: () => Promise<any>}} FetchResponse
 * @typedef {(url: string, init: {headers: Record<string, string>}) => Promise<FetchResponse>} FetchLike
 */

/* 判红时「日志怎么取」那条提示住在 `ci-ga-verdict-hint-logs.mjs`（`max-lines` 400 行
 * 口径切出来的）；这里再导出一次，既有调用面（本文件主流程 + 用例的转出口）逐字不变 ——
 * 一份实现、多个出口（§12.18）。 */
export { errorLogsHint };

/**
 * 「已经等了多久 / 预算多少」那一句读数（#3593 / ISSUE #5544）。
 *
 * 两处共用一份：终态那一行与**每一眼未终态**的等待行。
 * 未终态那一支原先只打一句同文，读的人在长预算里看不到自己走到哪一段，
 * 只能数行数 —— 而行数不是答案（间隔里有失败退避那一支，长度并不相等）。
 *
 * @param {number} nowMs 当前时刻
 * @param {number} deadlineMs 预算到顶的时刻
 * @param {number} budgetMs 总预算
 * @returns {string} 形如 `已等 3m / 预算 70m`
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
  /** @type {number} */
  const code = CODE.NO_FACT;
  log(
    json
      ? JSON.stringify({ code, state, present, waitedMs })
      : "[ga-readout] 结论：exit 2 —— 没判过（fail-closed：没等到结论不许合）",
  );
  return code;
}

/**
 * 主流程：站内短轮询，直到拿到终态或预算到顶。
 *
 * @param {{argv?: string[], env?: Record<string, string | undefined>, fetchImpl?: FetchLike, now?: () => number, sleep?: (ms: number) => void | Promise<void>, log?: (line: string) => void, run?: ((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null, identityOf?: (sn: string) => {pr: string, sha: string}}} io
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
  /* 本跑的预合并 sha 与「本分支头 sha」（ISSUE #6240 / #6442）：取值与各来源的强弱
   * 都收在 `readRunShas` 一处 —— 这条链上还有两处要用它们，别在这里再抄一遍。 */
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
  const json = argv.includes("--json");
  /* 仓库 slug 缺席 ⇒ 那几条 `cnb build …` **全部**只会换回 404 / 空体，而它们在旧读数上
   * 与「读权 403」「平台没答」长得一模一样（ISSUE #6479 现场就是这么绕了两跑：`stage-0`
   * 报「没读到 content」、按名字查又报「被 403 挡回来」，其实两条都只是 slug 为空）。
   * `.cnb.yml` 那一格只传 `--sha` / `--pr`，slug 全靠 `CNB_REPO_SLUG` 注入 —— 它缺席时
   * 先把它念出来。**这不是前提门禁**：平台那条读 status 的 GET 与 slug 无关，照样跑，
   * 退码也一个字不改（认不出归属仍是 `2`）。 */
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
  /* 开跑前先问一句「派发到底发生没发生」（派发者口径：等的是 GA 的结果，推送镜像
   * 失败时那个结果永远不会来）。三态里只有 `failed` 会提前收工：`dispatched` 与
   * `unknown` 都照旧按预算等 —— 取证自己坏掉不许把一条本来等得到的跑提前判红。 */
  const evidence = argv.includes("--skip-evidence")
    ? null
    : readDispatchEvidence({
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
  const seenOthers = new Set(); /* 已念过的「不入账」读数（同一笔每 10s 一次会淹掉日志） */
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
  /* 归属链的执行者（`cnb`）：与开跑前取证共用同一份注入面 —— 用例给假执行者就
   * 不碰平台，显式给 `null` 就整条链不取（归属表为空 ⇒ 照旧入账）。 */
  /** @type {((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null} */
  const ownersRun =
    "run" in io && io.run !== undefined
      ? /** @type {((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null} */ (
          io.run
        )
      : makeRunner(path.resolve(import.meta.dirname, "../.."));
  /** 构建号 → 「回调自报身份」这一格日志**读成了什么**（ISSUE #6452 / #6476）。
   *
   *  缓存只缓存**认出来了的那一份**（ISSUE #6493）：每 10s 一眼时不该每眼都去读同一格
   *  日志 —— 而且这一读是**两次**平台调用（认格 id + 读日志）。但「没认出来」不能跟着
   *  缓存到底：那一读可能发生在回调 build **还没跑到结论判定**的时候，那时 `stage-0`
   *  在平台上只有骨架（PR #6487 现场：读的那一眼已等 6m，回调还在排队；等它跑完，同一
   *  格有 89 行、第 86 行就是 `callback self sha=… pr=…`）。缓存一个「当时为空」的读数
   *  等于把这一跑唯一一条走得通的归属证据永久判死。 */
  const selfReported = new Map();
  /**
   * 「回调自报身份」这条证据：给了什么身份、以及这条路上走到了哪一步。
   *
   * @param {string} sn 回调 build 的构建号
   * @returns {{identity: {pr: string, sha: string}, mark: string, text: string}} 身份 + 缺席形态 +
   *   那一格**实际读到的日志正文**（ISSUE #6487：认不出时靠它分「真没有那一行」与
   *   「有、只是判据没认下」；只喂话术）
   */
  const identityReadingOf = (sn) => {
    const cached = selfReported.get(sn);
    /* 什么才落缓存，一条判据两半：**认出来了的**才认缓存（ISSUE #6493），而**骨架**
     * `(no-content)` 不落（ISSUE #6490 第三处）—— 它只是「那一笔还在跑 / 日志还没落全」
     * 的暂时形态，下一眼同一格就会变成能读的那一份；缓存一个「当时为空」的读数等于把
     * 这一跑唯一一条走得通的归属证据永久判死。
     *
     * 更前的成因（ISSUE #6493 现场）：没认出来的那一份可能只是「那一刻平台上还没有」，
     * 轮询下一眼要重新问一次 —— 认不出仍是 `2`，这里改的只是「要不要再读一眼」。 */
    if (
      cached === undefined ||
      cached.identity.pr === "" ||
      cached.identity.sha === "" ||
      cached.mark === IDENTITY_NO_CONTENT
    ) {
      /* `shape` 是那一跳的读数（哪一格 / 读没读到 / 几行 / 自报行命中没命中），只念、
       * 不判（ISSUE #6479 / #6494）。 */
      let shape = "";
      /* 这一眼读到的那一格**是不是「还没跑到」的判定格**（ISSUE #6500）：回调 build 一启动
       * 判定格就挂在排行榜上（`duration=0`、无正文），而平台答回来的格名正是
       * `GA 结论判定`。那一形要的是**再等一眼**，不是「换通路」—— 而它此前一落缓存就把
       * 整跑唯一的归属证据判死了（PR #6499 · `cnb-u38-1k9hepfvb` 现场：读到骨架的那一眼
       * 之后回调才写完 89 行，回读格却一直念着缓存里那份 `(no-content)`）。 */
      let pendingVerdictStage = false;
      const reading =
        ownersRun === null
          ? { identity: { pr: "", sha: "" }, mark: IDENTITY_NO_INPUT, text: "" }
          : identityReadingOfCallbackLog(ownersRun, repo, sn, {
              /* 「读的是哪一格」按**平台答回来的格 id** 念（ISSUE #6488）：旧读数念的是
               * 「第一格 / 第二格」，而现场（PR #6484 · `cnb-p79-1k9gb2o1o`）那一格回的
               * 是 `prepare` 的日志、真正的判定格叫别的名字 —— 话术自己都说不出这一点，
               * 读的人只能去猜「第一格是哪个」。 */
              /* 「格名 / 几行 / 自报行命中没命中」合成**同一行**读数（ISSUE #6494）：
               * 拆两行念时读者得先自己对齐才知道它们打不打架（现场：一行说「没读到
               * content」、另一行说「里面没有那一行」，而同一次读其实回得来 89 行）。 */
              probe: (one) => {
                /* 两个出口都只读 `one`（`out.probe` 的契约对象）：形状与判据住在一起
                 * （ISSUE #6499 —— 形状漂开时这两条读数会一起静默失效）。 */
                shape = shapeOf(one);
                pendingVerdictStage = one.ok !== true && isVerdictStageOf(one);
              },
            });
      /* 判据与上面 `if` 的入口同一份（认出来才落；骨架不落 —— ISSUE #6493 / #6490）。
       * 「骨架」有两种成因，只有**已过清理期**那一种该落缓存：判定格还没跑到的那一眼
       * （`pendingVerdictStage`）下一眼就会变成能读的那一份（ISSUE #6500）。 */
      if (
        reading.identity.pr !== "" &&
        reading.identity.sha !== "" &&
        (reading.mark !== IDENTITY_NO_CONTENT || !pendingVerdictStage)
      ) {
        selfReported.set(sn, reading);
      }
      /* 读数、不是判据（#6479）：这条路是 403 下唯一走得通的归属证据。认不出时按 mark 分开
       * 念（#6490）—— `(no-content)` 是「没读到正文」，不是「里面没有那一行」；
       * `(no-line)` 而正文在手时由 `identityLine` 转述那一行（ISSUE #6487）。 */
      if (!json) {
        const { identity, mark } = reading;
        log(`[ga-readout] 自报身份：build ${sn} ⇒ ${identityLine(identity, mark, shape)}`);
        /* 「读到了骨架」那一档补一行**执行者读数**（ISSUE #6494 / #6493）：同一份日志线上
         * 读不到、本机读得到时，两边已知的唯一差别是容器里那份 `cnb` CLI 的版本
         * （镜像装的是构建时的 latest）。这条只念**这一跳实际跑的那一版**，不改判决。 */
        if (mark === IDENTITY_NO_CONTENT && !json) {
          log(
            `[ga-readout]   执行者：cnb ${ownersRun === null ? "(这一跑没有执行者)" : executorVersionOf(ownersRun) || "(读不到版本)"}`,
          );
        }
      }
      return reading;
    }
    /* 缓存命中 ⇒ 交回那一份；一次都没读过 ⇒ 与「没问过」同形（`text` 是契约必填那枚，
     * ISSUE #6487：缺了它调用方分不开「有正文但没那一行」与「压根没读到」）。 */
    return cached ?? { identity: { pr: "", sha: "" }, mark: IDENTITY_NO_INPUT, text: "" };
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
      ...attribution,
    });
    lastPresent = status.present;
    lastState = status.state;
    /* 回调自报身份那条路（#6476 / #6487）：只在本跑那一笔认出了构建号时才问（问的是它自己的日志）。
     * `text` 是实际读到的正文 —— 认不出时靠它把「真没有那一行」与「有、只是判据没认下」分开。 */
    if (status.sn !== "") {
      const { mark = "", text = "" } = identityReadingOf(status.sn);
      lastIdentity = { identityMark: mark, identityText: text };
    }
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
    /* 「认不出是谁的那一笔」不许判红（#6372 第三跑）：`verdictFromStatus` 仍是三态
     * 那一个出处，这里只把「证据不足以判它属于本跑」的那一档降回 `NO_FACT` ——
     * 与「别人的红」同一个出口（`2`，fail-closed 拦合），话术另说。 */
    const code = unverifiedStatus(status) ? CODE.NO_FACT : verdictFromStatus(status);
    /* 第四档读数（#6372）：本族一笔都没入账，而看见的那几笔全都认得出绑的是**别人**
     * 的预合并 sha ⇒ 本跑的回调再等也不会从它们变出来。退码仍走 `CODE.NO_FACT` 的出口
     * （`2`，fail-closed 拦合），差别只在话术与「不必把 70m 预算等完」——
     * `verdictFromStatus` 仍是三态那一个出处，这里不另立第二份判定。 */
    const notOurs = onlyOthersRun(status);
    /* 收工口那几枚布尔搬去了 `ci-ga-verdict-verdict.mjs`（ISSUE #6491 / #6496）：
     * 它们是 `status` 读数的**声明层折法**，与那里的 `finishLine` / `finishHints` 是同
     * 一份读数的两个消费面。搬出去的理由与那一段的注释一并搬了过去；这里只取结果，
     * 轮询链一行未动、退码一个字未改。 */
    const stop = stopDecision({
      status,
      code,
      deadline,
      at: now(),
    });
    /* 话术那几段要的几枚读数（`finishHints` 的入参契约）与收工判定同源：**同一份**
     * `stopDecision()` 的返回值，别在这里按老名字再折一遍（§12.12）。 */
    const {
      codeWithOwner,
      terminalUnknown,
      terminalUnreachable,
      ownerShaMissing,
      ownerIdentifiedBySelfReport,
      otherRun,
    } = stop;
    /* `notVerifiable` 是 `finishHints` 的入参名（`unverifiedStatus()` 那一档）。 */
    const notVerifiable = unverifiedStatus(status);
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
      });
    }
    /* state 为空的读数 = 回调 build 已建档（status 行已写）但还没跑到「GA 结论
     * 判定」那一格——排队 / 启动中。这正是「GA 侧已经跑完、CNB 侧还没有结果」
     * 体感的来源之一（ISSUE #3924）：把话说全，别让「(空)」被读成判据坏了。
     * 同时把「已等多久 / 预算多少」一起念（ISSUE #5544）：70m 预算下这条每 10s
     * 打一行、同文重复 ⇒ 读的人看不到自己在预算的哪一段，只能数行数；
     * 行数也不是答案——每一步的间隔不同（含失败退避那一支）。 */
    const waiting =
      status.state === ""
        ? "回调 build 已建档、尚未跑到结论判定（排队/启动中）"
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
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (invokedDirectly) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`[ga-readout] 没判过：${String(error)}`);
      process.exitCode = CODE.NO_FACT;
    },
  );
}
