#!/usr/bin/env node
/**
 * `ci-ga-verdict-fold.mjs` —— GA 回读族里**「这一眼折成什么」的那几个纯判据**
 * （ISSUE #6372 / #6452）：看见的回调是不是别人的、归属链被不被读权挡、认不认得出
 * 本跑那一笔、以及三态的**唯一**折法。
 *
 * ## 为什么单独一份
 *
 * 与 `ci-ga-verdict-status.mjs` / `ci-ga-verdict-hints.mjs` 拆开时同一个理由：这几条
 * 是**声明层**（一个输入一个答案、不发请求、不写日志），而
 * `ci-ga-verdict-readout.mjs` 是**机制层**（轮询、收工、退码出口）。混在一份里时
 * 后者的增长会把它推到 `check-infra-file-size.cjs` 的 900 行硬闸上 —— 那一闸没有
 * 基线可登记（§12.6 R5），撞上去就是阻断。
 *
 * ## 边界
 *
 * 全是纯函数：入参是 `ci-ga-verdict-status.mjs` 的**原样读数**，出参是布尔或三态码。
 * 不收工、不决定等多久、不写任何一行日志（那些在 readout 的轮询里）。
 *
 * @module scripts/ci/ci-ga-verdict-fold — 「这一眼折成什么」的纯判据
 */

import { CODE } from "./ci-github-mirror-push.mjs";

/* 绿 / 红 / 终态三个词表：折三态与「还值不值得等」共用一份（唯一出处）。
 * 与 `ci-ga-verdict-readout.mjs` 里那份是**同一条口径** —— 它从这里 import 回去，
 * 别在两边各写一份。 */
export const GREEN_STATES = new Set(["success"]);
export const RED_STATES = new Set(["failure", "error"]);
export const TERMINAL_STATES = new Set([...GREEN_STATES, ...RED_STATES]);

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
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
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
 * 而那枚读权在 PR 事件上**没有开关可改**（#3491 / #2551）。
 *
 * @param {{denied?: boolean}} status 本族读数
 * @returns {boolean} true ⇒ 归属链是被读权挡住的
 */
export function ownersDenied(status) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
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
 * @param {{unverified?: boolean | undefined, state?: string}} status 本族读数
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
