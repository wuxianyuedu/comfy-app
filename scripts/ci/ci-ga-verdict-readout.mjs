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

import { CODE } from "./ci-github-mirror-push.mjs";
import { readOption } from "./ci-ga-verdict-callback.mjs";
import { readDispatchEvidence, renderDispatchEvidence } from "./ci-ga-verdict-evidence.mjs";
import {
  ABSENT_MARK,
  DENIED_MARK,
  field,
  identityOfCallbackLog,
  readCallbackOwners,
  readCallbackSnList,
  readCallbackStatus,
  STATUS_PREFIX,
} from "./ci-ga-verdict-status.mjs";
/* 「这一档是谁、下一动作是什么」那几段人读读数住在 `ci-ga-verdict-hints.mjs`
 * （与上面那一层同一个理由：声明层与机制层分开，R5 的 900 行硬闸才够不着）。
 * 这里 import 进来给轮询用，再原样导出给既有 import（用例 / `no-platform-ci-config`）。 */
import {
  absentLines,
  notOursLines,
  ownerShaMissingLines,
  ownersDeniedLines,
  unrecognizedTerminalLines,
  unverifiedLines,
} from "./ci-ga-verdict-hints.mjs";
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
  notOursLines,
  ownerShaMissingLines,
  ownersDeniedLines,
  unrecognizedTerminalLines,
  unverifiedLines,
} from "./ci-ga-verdict-hints.mjs";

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

/** 明确终态词：绿一档、红一档，其余都算「还没判完」。 */
const GREEN_STATES = new Set(["success"]);
const RED_STATES = new Set(["failure", "error"]);

/** 跑完了的那几个词（绿词 ∪ 红词）。只用来回答「还值不值得等」，不参与折码。 */
const TERMINAL_STATES = new Set([...GREEN_STATES, ...RED_STATES]);

/**
 * 一次 HTTP 读数的最小形状（注入面用）。
 *
 * @typedef {{ok: boolean, status: number, json: () => Promise<any>}} FetchResponse
 * @typedef {(url: string, init: {headers: Record<string, string>}) => Promise<FetchResponse>} FetchLike
 */

/**
 * 这条读数**只属于别人那一跑**吗（ISSUE #6372）：看见的那几笔回调全部认得出绑的
 * sha，而一笔都不是本跑的预合并 sha。
 *
 * 与 {@link verdictFromStatus} 的「没判过」分开念的是**下一步**：`CODE.NO_FACT`
 * 是「再等等，本跑的回调会来」；本函数那一档是「来的那一笔不属于本跑，等也等不到」——
 * 后者退码与前者**同一个**（都是 2、fail-closed 拦合），差别只在话术与提前收工。
 *
 * #6372 第一跑的现场：`--sha` 传的是 `CNB_PULL_REQUEST_MERGE_SHA`，而平台把
 * `CNB_PULL_REQUEST_*` 注入到**集群侧**、值不进容器环境 ⇒ 本跑 sha 恒为空 ⇒
 * {@link belongsToOtherRun} 的「本跑 sha 缺席 ⇒ 照旧入账」那条安全边际被一笔绑着别人
 * sha 的旧回调填满，本跑那笔反而被一直排除在外，直到涨到 70m 预算。
 *
 * 判据只认**已有**的归属读数（那笔 build 绑的 sha），不比 PR 号：status 项自始至终
 * 没有「我属于哪张 PR」这个字段（#6240 已踩过）。任何一笔认不出 sha ⇒ 不算「只属于
 * 别人」（证据不全不作恶，照旧等满预算）。
 *
 * @param {{present: boolean, unverified?: boolean, others?: Array<{sha: string}>}} status 本族读数
 * @returns {boolean} true ⇒ 看见的回调没有一笔是本跑的
 */
export function onlyOthersRun(status) {
  if (status.present || status.unverified) {
    return false;
  }
  const seen = Array.isArray(status.others) ? status.others : [];
  return seen.length > 0 && seen.every((item) => String(item?.sha ?? "").trim() !== "");
}

/**
 * 归属证据**这条路走不通**（ISSUE #6452）：三环里有任何一环被读权挡回来（403）。
 *
 * 与 {@link onlyOthersRun} / `unverified` 的关键区别是**下一步**：那两档是「平台上
 * 躺着一笔不属于本跑的结论」与「问过、平台没给出记录」，都可以在预算内等下去看看
 * 会不会变；这一档是**每 10s 问一次、每次都 403**，等满 70m 也不会读出一个字来
 * —— 但「我等不到」不是「本跑的回调不会来」，所以它**不许**提前收工。
 *
 * 现场（ISSUE #6452 · PR #6432 · `cnb-npn-1k9f2un8h`）：`#6437` 之后这一格 2.1s 就
 * 退 2 —— 三环全 403，`unverifiedStatus()` 把它折成「认不出归属」并走提前收工那一支，
 * 70m 预算根本没机会用上，日志还把下一动作指到「补读权 `repo-cnb-history:r`」，
 * 而那枚读权在 PR 事件上**没有开关可改**（#3491 / #3446）。
 *
 * @param {{denied?: boolean}} status 本族读数
 * @returns {boolean} true ⇒ 归属链是被读权挡住的
 */
export function ownersDenied(status) {
  return status?.denied === true;
}

/**
 * 本跑那一笔**认不出是谁的**（ISSUE #6372 第三跑）：归属表里没有它的 sha 读数，而
 * 本跑 sha 与归属链**都问过**（是那一跑「环 1 定向查 + 环 2 翻页全 403」的现场，
 * PR 档令牌没有 `repo-cnb-history:r`）。
 *
 * 这一档与「别人的」同档处置，理由是同一条：**「读不出来」不是「它是本跑的」**。
 * `#6240` 的安全边际把「认不出 ⇒ 照旧入账」写成了结论，于是那一跑的结果是
 * **一笔来路不明的 status 直接判红**，而同一个进程下一行的
 * `attributionLines` 对**同一笔**念的是「归属不可判：缺 sha 读数」—— 两句话互相
 * 打架，判决站在激进的那一边。认不出 ⇒ 退 `2`（没判过，fail-closed 拦合），
 * 与「别人的红」同一个出口，差别仍在话术：这一笔要先补**读权**，不是等下一个回调。
 *
 * **但「认不出」只有在那笔已经跑完时才收工**（`cnb-m8e-1k9ba2upc` 现场）：那一跑
 * 的 `state=pending` —— 回调 build 还在跑、GA 的结论就在路上，可这一档当时一看
 * 认不出就收工退 2，等于**用「我没读权」替 GA 抢答**，而它随后就把 `success`
 * 送回来了（`cnb-aag-1k9baanci`）。没终态 = 还有得等，那一支不归本条管；
 * 只有终态（`success` / `failure` / `error`）还认不出，才是「再等也变不出证据」。
 *
 * 而且**绿不算**：`success` 是 GA 自己把结论送到了，归属只说明「查不到这条 status
 * 属于哪一跑」，不说明这条绿不成立。把它降成 2 等于拿一枚读不到的读权去拦一个已经
 * 送到的结论 —— fail-closed 拦的是「没结论」，不是「结论来了但信使的工牌没带」。
 * 红仍然算（`failure` / `error`）：把别人的红折成本跑的红是拿别人的失败拦合，
 * 那一半的理由一个字没变。
 *
 * @param {{unverified?: boolean, state?: string}} status 本族读数
 * @returns {boolean} true ⇒ 本跑那一笔已跑完、且折出来的不是绿，却认不出归属
 */
export function unverifiedStatus(status) {
  if (status.unverified !== true) {
    return false;
  }
  const state = String(status.state ?? "").toLowerCase();
  /* 终态集合与 {@link verdictFromStatus} 同源（它才是三态那一个出处），这里只问
   * 「跑完了没有」—— 没跑完就照旧继续等，理由与 #3593 / #5807 同一条。
   * 绿再单独放行：它是「结论到了」，归属读不出来不该盖住它。 */
  return TERMINAL_STATES.has(state) && !GREEN_STATES.has(state);
}

/**
 * 把一条读数折成三态（绿 / 红 / 还没判完）。
 *
 * 只有「别人那几份」入不了账（`others` 非空、本跑一份没有）时仍是 `NO_FACT`：
 * 那条 context 集合里确实躺着一笔旧判决，但它不是本跑判了什么（ISSUE #6240）——
 * 要不要**提前收工**由调用方问 {@link onlyOthersRun}，本函数仍是三态那一个出处。
 *
 * 入参就是 {@link readCallbackStatus} 的原样返回值（`state` 在「本跑一份没有」时是
 * 空串），照抄那一形由用例直接喂 `{ present, others }` 读第四档 —— 所以形状里带上
 * `others`，别收窄成 `{present, state}`：那会把「第四档读什么」挡在类型面之外。
 *
 * @param {{present: boolean, state: string, unverified?: boolean, others?: Array<{sha: string}>}} status 本族读数
 * @returns {number} 0 绿 / 1 红 / 2 还没判完或没判过
 */
export function verdictFromStatus(status) {
  if (!status.present) {
    return CODE.NO_FACT;
  }
  if (GREEN_STATES.has(status.state)) {
    return CODE.OK;
  }
  if (RED_STATES.has(status.state)) {
    return CODE.FAIL;
  }
  return CODE.NO_FACT;
}

/**
 * 本条读数**归属于谁**（ISSUE #6369）：判红 / 判绿那一行后面补的身份读数。
 *
 * 这一格的读数此前只有一句 `state=failure ⇒ 红`：红的时候读者拿不到「这条 status
 * 属于哪笔回调、绑的是哪个 sha、什么时候写的」—— 于是 #6365 现场只能翻另一张单子的
 * 日志才知道「那是 #6367 的 failure」。而这三件读数**本来就在手上**：`context` 与
 * `updated_at` 是 status 项自带的，`target_url` 的那串 sn 还能回查到它绑的 sha
 * （{@link readCallbackOwners} 已经查过一轮）。
 *
 * 只读、不改三态、不进 `--json` 那一行机器读数（机器消费方读的是字段，不是散文）。
 *
 * @param {{context?: string, sn?: string, sha?: string, pr?: string, updatedAt?: string, mergeSha?: string}} status 本族读数
 * @param {string} mergeSha 本跑的预合并 sha（缺失时为空串）
 * @param {string} [myPr] 本 PR 号（ISSUE #6442：自报 PR 号才是主证据，缺省时退回只看 sha）
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）；没得念时为空数组
 */
export function attributionLines(status, mergeSha, myPr = "") {
  const sn = String(status?.sn ?? "");
  const sha = String(status?.sha ?? "");
  const context = String(status?.context ?? "");
  const shownPr = String(status?.pr ?? "");
  const pr = String(myPr ?? "").trim();
  const updatedAt = String(status?.updatedAt ?? "");
  if (sn === "" && sha === "" && context === "") {
    return [];
  }
  /* 本跑的预合并 sha：显式传的是第一来源，`status` 自己带着的那一份（`readCallbackStatus`
   * 从应答信封 / 按本跑 sha 枚举里读回来的）是第二来源 —— ISSUE #6437 现场这一格
   * 在 `--sha` 与平台注入都缺席时，只有 status 上那一份取得到；不认它就会把一条
   * 认得出是本跑的读数念成「归属不可判」。 */
  const mine = String(mergeSha || status?.mergeSha || "")
    .trim()
    .toLowerCase();
  /** @param {string} v 原值 @returns {string} 前 8 位（空串明写未标） */
  const short = (v) => (v === "" ? "(未标)" : v.slice(0, 8));
  /* 归属结论与 `belongsToOtherRun` **同一判据、同一顺序**（ISSUE #6442）：先看自报的
   * PR 号，再退回 sha。两处各判一份正是 #6442 记的那个「一处折 2、另一处说缺 sha
   * 读数」的自相矛盾 —— 这里是它的人读面，判据只能有一个出处。 */
  const relation =
    pr !== "" && shownPr !== ""
      ? shownPr === pr
        ? "本跑"
        : `**不是本跑**（自报 PR #${shownPr}）`
      : sha === "" || mine === ""
        ? "(归属不可判：缺 sha 读数)"
        : sha.toLowerCase() === mine
          ? "本跑"
          : "**不是本跑**";
  return [
    `[ga-readout] 这条读数属于：context=${context || "(空)"} · 回调 build=${sn || "(未标)"} · ` +
      `绑 sha=${short(sha)}${shownPr ? ` · 自报 PR #${shownPr}` : ""}` +
      `${updatedAt ? ` · 写入 ${updatedAt}` : ""} · ${relation}`,
  ];
}

/**
 * 判红那一眼补的人读提示：本格只读 GA 结论，失败 job 的日志正文怎么取。
 *
 * 日志正文由 GA 收尾 job 搬到 CNB（附件 + PR 评论/描述镜像），本地取回入口是
 * `pnpm ship --gh-logs pr:<号>`（站内读、无需出站 github.com）。提示只在**明确判红**
 * 时打（绿 / 没判过都不打），且只读：不改三态、不改退码、不发网络请求。命令形状与
 * `ci-ga-logs-relay.mjs` 评论/描述里那条同源，由用例逐字对账，别两处各写一份形状。
 *
 * @param {string} pr PR 号（IID；前提齐全时必是数字串）
 * @returns {string[]} 逐行日志（每行自带 `[ga-readout]` 前缀）
 */
export function errorLogsHint(pr) {
  return [
    "[ga-readout] 判红了：本格只站内回读 GA 送回的结论（commit-statuses），这里没有失败 job 的日志正文。",
    `[ga-readout] 错误日志怎么取：\`pnpm ship --gh-logs pr:${pr}\`（优先从 CNB 站内读判红日志附件，无需出站 github.com，也不需要 GitHub 令牌）。`,
    "[ga-readout] 同一份附件链也挂在本 PR 的评论与描述里，可直接点开；CNB 侧缺席会如实念一行并退回 GitHub 链路。",
  ];
}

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
 * @param {{argv?: string[], env?: Record<string, string | undefined>, fetchImpl?: FetchLike, now?: () => number, sleep?: (ms: number) => void | Promise<void>, log?: (line: string) => void, run?: ((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null}} io
 *   `run` 是**取证**那一跳的平台执行者（`cnb build …`）；不注入时不取证 —— 取证是
 *   让「等一个不存在的东西」提前收工的增益，缺席时退回「照旧等满预算」的老行为。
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
  /* 本跑的预合并 sha（ISSUE #6240）：归属判据的主证据 —— 这条 status 集合本身就是
   * 「按 sha 分会话」的，读的时候不该把它丢掉。平台在 PR build 上注入
   * `CNB_PULL_REQUEST_MERGE_SHA`；缺席时归属判据退化成「只认 target_url 的 PR 号」。 */
  /* 本跑的预合并 sha。`--sha` / `CNB_PULL_REQUEST_MERGE_SHA` 是第一来源，但这一格
   * **取不到它**（#6372 现场：`--sha ""`，平台把 `CNB_PULL_REQUEST_*` 注入到集群侧、
   * 值不进容器环境 —— #6218 已记过同一件事）。第二来源是**同一次轮询的应答自己**：
   * `GET /pulls/{n}/commit-statuses` 的信封顶层带 `sha`，那正是这条 PR 的预合并 sha
   * （实测 `4b901d1e…` = 本跑的 `CNB_PULL_REQUEST_MERGE_SHA`），而同一次请求已经
   * 用来读 status 了 ⇒ 不多一次网络、不要任何新权限（`repo-cnb-history:r` 那一枚
   * PR 档拿不到，#3491）。两处都没有才是空串（当时逐条降级为不按归属筛）。 */
  const mergeShaGiven = (readOption(argv, "--sha") || env.CNB_PULL_REQUEST_MERGE_SHA || "").trim();
  /* 「本分支头」那一份 sha（ISSUE #6442）：回调 build 绑的是**合并态**合成提交，标题形如
   * `Merged <head> into <base>` —— 它的 `commitTitle` 里那个 head 就是本分支头。归属
   * 判据第二层拿它比，比只比预合并 sha 多一条能对上的路（预合并 sha 与它天然不同源）。 */
  const headSha = (readOption(argv, "--head-sha") || env.CNB_PULL_REQUEST_HEAD_SHA || "").trim();
  /** 本跑预合并 sha 的**当前值**（信封里那份每眼可能刷新，故不折成常量）。 */
  let mergeSha = mergeShaGiven;
  const token = (env.CNB_TOKEN || env.CNB_TRIGGER_TOKEN || "").trim();
  const endpoint = (env.CNB_API_ENDPOINT || DEFAULT_API_ENDPOINT).replace(/\/+$/, "");
  const budgetRaw = Number(readOption(argv, "--budget-ms") || DEFAULT_BUDGET_MS);
  const pollRaw = Number(readOption(argv, "--poll-ms") || DEFAULT_POLL_MS);
  const budgetMs = Number.isFinite(budgetRaw) && budgetRaw > 0 ? budgetRaw : DEFAULT_BUDGET_MS;
  const pollMs = Number.isFinite(pollRaw) && pollRaw > 0 ? pollRaw : DEFAULT_POLL_MS;
  const json = argv.includes("--json");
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
      return emitNoFact({ json, log, present: false, state: "", waitedMs: 0 });
    }
  }
  const deadline = now() + budgetMs;
  let lastState;
  let lastPresent;
  /** 已经念过的「不入账」读数（同一笔每 10s 念一次会淹掉日志）。 */
  const seenOthers = new Set();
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
  /** 构建号 → 回调 build 自报的身份（ISSUE #6452）。读一次就缓存：每 10s 一眼时不该
   *  每眼都去读同一格日志。空值也缓存（「认过、认不出」与「还没认」要分得开）。 */
  const selfReported = new Map();
  /**
   * 不依赖构建历史读权的那一条归属证据（`get-build-stage` → 日志里那句 `callback`）。
   *
   * @param {string} sn 回调 build 的构建号
   * @returns {{pr: string, sha: string}} 自报的身份（认不出时为空串）
   */
  const identityOf = (sn) => {
    if (selfReported.has(sn)) {
      return selfReported.get(sn);
    }
    const hit =
      ownersRun === null ? { pr: "", sha: "" } : identityOfCallbackLog(ownersRun, repo, sn);
    selfReported.set(sn, hit);
    return hit;
  };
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
    /* 「认不出」也是**提前收工**那一支：本跑 sha 与归属链都问过、什么都没读回来
     * ⇒ 再等一眼也还是同一个空表，等满 70m 不会把读权等出来。 */
    const notVerifiable = unverifiedStatus(status);
    /* 「问不出来」不许冒充「还没等到」（ISSUE #6452）：归属链整片 403 时，`unverified`
     * 那一档**不再提前收工** —— 读权缺席不是「本跑的回调不会来」，而 2.1s 收工等于拿
     * 「我没读权」替 GA 抢答（#6372 第四跑同一个错，只是换了成因）。
     * 退码一个字不改（仍走 `CODE.NO_FACT` 的出口），变的只是**等满预算**与话术 ——
     * 话术由 {@link ownersDeniedLines} 换掉那条走不通的「补读权」指针。 */
    /* 读权被拒那一档**不提前收工**（ISSUE #6452）：三环全 403 时每 10s 问一次、每次
     * 都 403，等满 70m 也读不出一个字来 —— 但「我读不出来」不是「本跑的回调不会来」。
     * 2.1s 收工等于拿读权的缺席替 GA 抢答（#6372 第四跑同一个错，只是换了成因）。 */
    /* 归属链的缺席分两个方向，**收工判定要一起看**（ISSUE #6477）：
     *   · `denied`（403）—— 读完 #6452 那一轮之后，这一支**不再**提前收工，理由写在那儿；
     *   · `absent`（`cnb` 不在 PATH）与 `denied` 同类：都是「这条路结构性地走不通」。
     * 而本笔一旦**已是终态**，等下去的唯一指望就是「归属读数下一眼答出来」——
     * 结构性缺席下那件事不会发生 ⇒ 收工。现场（PR #6466 · `cnb-tvv-1k9fpk6im`）正是
     * `unverified=true` 且两枚标记同时在（环 1 / 环 3 `ENOENT`、环 2 403），
     * `deniedEarly` 为假、预算被一眼一眼走满 70m。 */
    const deniedEarly = notVerifiable && status.denied !== true;
    /** 终态 + 归属链结构性读不到 ⇒ 再等也等不到新读数（`unverified` 那一支的收工口）。 */
    const unverifiedUnreachable =
      notVerifiable && (status.absent === true || status.denied === true);
    /* 本笔**已经报出终态**（ISSUE #6477 的收工口）。
     *
     * 收工依据只有一句：**再等下去不会有新读数**。平台已经对这一笔报了终态，
     * status 不会因为多等 70m 而改变 —— 变的只可能是归属读数，而归属读数在两种
     * **结构性**缺席下永远到不了：
     *   · `absent`（`cnb` 不在 PATH）—— 这一格一条请求都发不出去；
     *   · `denied`（403）—— PR 档令牌没有 `repo-cnb-history:r`（#3491），也没有开关可改
     *     （#3446）。
     * 其余缺席（问过、平台没给出记录）不在这一档：下一眼可能就答了，照旧等满预算。
     *
     * 现场（`cnb-3jn-1k9fuqqso` · stage-0 · 这一格的日志）把两件事读成了矛盾：
     * 终局那一行念的是 `state=error ⇒ 还没判完`，而每一眼都念「已等 Nm / 预算 70m，
     * 继续等」。上一版只修了「认不出归属」那一支（`unverified`），而这一跑的
     * `unverified` 是假的（`owners` 非空）⇒ `unverifiedUnreachable` 也不成立
     * ⇒ **一条判据都没接上**，直到预算见底。
     * 所以这一档**不挂在 `unverified` 上**：它只问「本笔终态了吗」+「归属还读得出来吗」，
     * 与 `unverified` / `unrecognizedTerminal` 那两条（都要求「归属表是全空的」）互补。 */
    const terminalUnreachable =
      status.present &&
      status.terminal === true &&
      code === CODE.NO_FACT &&
      (status.absent === true || status.denied === true);
    /* 「本笔已是终态、而我不认识它」也是**提前收工**那一支（ISSUE #6477）：
     * 现场（PR #6466 · `cnb-tvv-1k9fpk6im`）本跑 sha 三个来源全空 ⇒ `unverified` 恒假
     * ⇒ 这笔 `state=error` 的终态回调既折不成红也收不了工，70m 预算被一眼一眼走满。
     * 收工依据是「再等也等不到新读数」：status 已经是终态，变的只可能是归属读数，而
     * 执行者缺席（`absent`）/ 全 403（`denied`）时那一份**结构性**到不了。
     * **`absent` / `denied` 不参与这一档的判定**（与 `deniedEarly` 那一支相反）：
     * 那里等的是「归属读数可能下一眼答出来」，而这两种缺席都是**结构性**的
     * （工具不在 / 读权没有），且这一笔已经是终态 ⇒ 再等一眼必然还是同一句读数。
     * 现场那一跑正是两枚标记同时在（环 1 / 环 3 `ENOENT`、环 2 403），于是
     * `deniedEarly` 为假、预算被走满。 */
    const terminalUnknown = status.unrecognizedTerminal === true;
    /* 「认得出是本跑的、只是它绑的 sha 读不到」（ISSUE #6472）：与上一档**同一类收工
     * 依据**（本笔已是终态 ⇒ 再等也还是同一行读数），但成因与下一动作完全不同 ——
     * PR #6466 现场（`cnb-9kj-1k9fvtout5`）那一跑：记录读到了、`title` 里自报
     * `(#6466)`，而记录上没有 sha 字段。话术必须先于「认不出」那一档念。 */
    const ownerShaMissing = status.ownerShaMissing === true;
    /* 认得出归属、只是读不到它绑的 sha ⇒ **同一类收工依据、不是「认不出」**（ISSUE #6472）：
     * `unverifiedStatus` 只管「认不出」那一档，这里补上这一档的 `NO_FACT` —— 否则一笔
     * 已认出本跑、记录却缺 sha 的终态回调会被折成红（PR #6466 · `cnb-9kj-1k9fvtout5`
     * 现场正是这样：`state=error` 直接判红，而 sha 一个都没读到）。
     * 三态的唯一出处仍是 `verdictFromStatus`，这里只把「归属读数不全」那一档降回没结论。 */
    const codeWithOwner = ownerShaMissing ? CODE.NO_FACT : code;
    /* 「只属于别人」是**提前收工**那一支（#6372）：看见的回调一笔都不是本跑的 ⇒ 再等也
     * 等不到「本跑的回调变成它」，收工的话术与「派发没发生」同一档（都是没结论）。
     * 退码不变（`emitNoFact` 恒 `2`），变的只是「不必把 70m 预算花完」。 */
    if (
      notOurs ||
      deniedEarly ||
      terminalUnknown ||
      terminalUnreachable ||
      ownerShaMissing ||
      unverifiedUnreachable ||
      codeWithOwner !== CODE.NO_FACT ||
      now() >= deadline
    ) {
      /* 「没判过」那一档要能把「等了多久、预算多少」念出来（#3593）：
       * 「GA 还在预算里跑」与「GA 压根没起跑」不该共用一句无声的 status 缺席。
       * 与未终态那一行共用同一个读数函数，免得两处各算一份（ISSUE #5544）。 */
      const waited = waitedLabel(now(), deadline, budgetMs);
      /* 这一行说的是「**这一笔**状态是什么、我据此判了什么」（ISSUE #6461 复核 / #6477）：
       * `state=error` 明明是终态，旧话术却一律写「还没判完（已等 2m / 预算 70m）」——
       * 读者看到「红了还在等」只会以为是循环没退出。真正没判的是**归属**（`2` 那一档
       * 走 `unrecognizedTerminalLines` / `absentLines` / `ownersDeniedLines` 说清了），
       * 状态本身是判得出的。所以终态那一档单独说「这一笔没有可用判决」，而**没报终态**
       * 的才说「还没判完」—— 两者的下一步不同：前者收工，后者继续等。
       * 判据一个字没松：退码仍走 `2` 那个出口。 */
      const line = status.present
        ? `[ga-readout] ${STATUS_PREFIX}：state=${status.state || "(空)"} ⇒ ${
            codeWithOwner === CODE.OK
              ? "绿"
              : codeWithOwner === CODE.FAIL
                ? "红"
                : status.terminal === true
                  ? `这一笔没有可用判决（已是终态，${waited}）`
                  : `这一笔没有可用判决（${waited}）`
          }`
        : `[ga-readout] ${STATUS_PREFIX}：status 缺席 ⇒ GA 还没送回结论（${waited}）${status.others.length > 0 ? "；平台上另有一笔回调，但那不是本跑的（已按 sha 归户排除）" : ""}`;
      if (codeWithOwner === CODE.NO_FACT || notOurs) {
        /* 「没判过」走**同一个**出口（`emitNoFact`），与「派发没发生」提前收工那一路
         * 共用一份话术与退码：三处都是「没等到本跑的结论」，差别只在前面那句原因。
         * `--json` 那一档仍只吐一行机器读数（`emitNoFact` 自己那一行），人读的话不掺进去。 */
        if (!json) {
          log(line);
          if (notOurs) {
            for (const hint of notOursLines(status, mergeSha)) {
              log(hint);
            }
          }
          if (ownerShaMissing) {
            /* 与 `terminalUnknown` 同一类收工依据、成因不同（ISSUE #6472）：这一档要先念，
             * 因为「认不出」那句话在**认得出**的现场是错的。 */
            for (const hint of ownerShaMissingLines(status, mergeSha)) {
              log(hint);
            }
          }
          if (terminalUnknown) {
            /* 这一档此前只在预算到点那一行里被读成「还没判完」，而成因（本跑 sha 一个
             * 都没读到）一个字都没念 —— 读的人只会看见「state=error 却在等」（ISSUE #6477）。 */
            for (const hint of unrecognizedTerminalLines(status, mergeSha, {
              absent: status.absent === true,
              denied: status.denied === true,
            })) {
              log(hint);
            }
          }
          /* `terminalUnknown` 与 `notVerifiable` 可能同时为真（现场那一跑就是：本跑 sha
           * 由信封救回 ⇒ `unverified` 成立，而它读不出来的成因是缺席 / 403）——
           * 上面那一档已经把「为什么收工」说全了，别再叠三行同义的下一动作
           * （ISSUE #6477：同时打两段会让「该装工具」与「该补读权」并列，读者二选一）。 */
          /* 终态 + 结构性读不到（ISSUE #6477 复核那一跑）：成因与下一动作同 `absent` /
           * `denied` 那两档，只是这一支不要求「归属表全空」—— 表里认出了别的笔，
           * 说明归属链**跑得通**，而挡住本笔那一份的是执行者或读权。 */
          if (terminalUnreachable) {
            for (const hint of status.absent
              ? absentLines(status, mergeSha)
              : ownersDeniedLines(status, mergeSha)) {
              log(hint);
            }
          }
          if (notVerifiable && !terminalUnknown && !terminalUnreachable) {
            /* 三种缺席的下一动作各不相同，所以逐条分开念（ISSUE #6452 / #6461）：
             *   · `absent` —— 这一格根本没有 `cnb`，把工具装上；
             *   · `denied` —— 有 `cnb` 但没读权，走回调自报身份那条路；
             *   · 其余 —— 问过、平台没给记录。
             * 三者都**不许**被读成「本跑的回调不会来」，预算照旧走满。 */
            for (const hint of status.absent
              ? absentLines(status, mergeSha)
              : status.denied
                ? ownersDeniedLines(status, mergeSha)
                : unverifiedLines(status, mergeSha)) {
              log(hint);
            }
          }
        }
        emitNoFact({
          json,
          log,
          present: lastPresent,
          state: lastState,
          waitedMs: Math.max(0, now() - (deadline - budgetMs)),
        });
      } else {
        log(
          json
            ? JSON.stringify({
                code,
                state: lastState,
                present: lastPresent,
                waitedMs: Math.max(0, now() - (deadline - budgetMs)),
              })
            : line,
        );
      }
      /* 判红 / 判绿都把「这条 status 是谁的」念出来（#6369）：判红时它是「这条红
       * 归谁」的唯一当场读数，判绿时它让「凭什么是绿的」也落得下证据。 */
      if (!json) {
        for (const attrib of attributionLines(status, mergeSha, pr)) {
          log(attrib);
        }
      }
      if (!json && codeWithOwner === CODE.FAIL) {
        for (const hint of errorLogsHint(pr)) {
          log(hint);
        }
      }
      return codeWithOwner;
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
