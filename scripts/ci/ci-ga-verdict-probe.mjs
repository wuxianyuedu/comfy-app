#!/usr/bin/env node
/**
 * `ci-ga-verdict-probe.mjs` —— 归属链上「**按构建号问一笔**」的两个只读探针
 * （ISSUE #6218 / #6452）。
 *
 * ## 为什么单独一份
 *
 * 它们与 `ci-ga-verdict-status.mjs` 的读数是同一族的，但变化方向不同：那一份折的是
 * **一份应答**（纯函数、一输入一输出），这两个发的是**一次定向请求**、还要从
 * 原始 stderr 里分辨「403 被挡回来」与「答了但没有这条记录」。混在一份里时后者的
 * 增长（每多一种失败形状就多一段）会把前者推到 R5 的 900 行硬闸上，而两者本来
 * 只共享一个 `ownerOf()`。
 *
 * ## 三条边界（与列表档同形）
 *
 * **只读**（一次 GET）、**认不出就当没有**（没答 / 解析不出 / 没这条记录 ⇒ 回空读数，
 * 退回翻页那一环）、**不抛**（平台抖动不许把一条本来等得到的跑判红 —— 异常在这里
 * 就地折成空读数）。
 *
 * @module scripts/ci/ci-ga-verdict-probe — 归属链的单笔定向探针
 */
import { asArray } from "../ship/ship-build.mjs";
import { cnbJson } from "../ship/ship-exec.mjs";

import { ownerOf } from "./ci-ga-verdict-status.mjs";

/* ⚠️ 这一行是**反向依赖**（probe → status），而 status 又会 import 本模块 ——
 * 两个 ESM 模块互相 import 时只要**取值发生在调用期**（不发生在模块求值期）就没有
 * 死循环：`ownerOf` 是函数声明（hoisted），本模块只在函数体里用它。别把这里的用法
 * 挪到模块顶层（顶层取值会撞上 TDZ）。 */

/**
 * 按构建号定向问一笔回调 build 绑的 sha（ISSUE #6218 的归属主路）。
 *
 * 平台**支持** `get-build-logs --sn <构建号>`（实测：应答里就一条记录，字段与列表档
 * 逐字同形，带 `sha` / `title` / `event`），所以归属不必靠「翻列表撞见它」——
 * 那件事在并行 PR 下会**结构性地**失败：每条 PR 都派发、列表按创建时间倒序，
 * 老 PR 的回调会被别的 PR 的回调挤出三页，而「证据取不到 ⇒ 照旧入账」就把一条
 * **别人的旧判决**记成了本跑的结论。
 *
 * 三条边界与列表档同形：**只读**（一次 GET）、**认不出就当没有**（没答 / 解析不出 /
 * 没这条记录 ⇒ 回空串，退回翻页那一环）、**不抛**（平台抖动不许把一条本来等得到的
 * 跑判红 —— 异常在这里就地折成空串）。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} exec 平台执行者
 * @param {string} slug 仓库 slug
 * @param {string} sn 构建号
 * @returns {{sha: string, title: string, eventUrl: string, pr: string, selfReported: boolean}} 那笔 build 的归属读数
 *   （ISSUE #6442：不止 sha —— 判「这笔是不是本跑的」还要 `title` / `eventUrl` 里的 PR 号）；
 *   认不出时各字段为空串
 */
export function readOneCallbackBuild(exec, slug, sn) {
  if (!sn) {
    return ownerOf("");
  }
  let res;
  try {
    res = cnbJson(exec, [
      "build",
      "get-build-logs",
      "--repo",
      slug,
      "--event",
      "api_trigger_ga_verdict",
      "--sn",
      sn,
      "-v",
    ]);
  } catch {
    /* 定向查自己坏掉不构成结论：退回翻页那一环，判决一个字不改。 */
    return ownerOf("");
  }
  const list = res ? asArray(res.json) : null;
  const rec = list?.find((item) => String(item?.sn ?? "") === sn) ?? list?.[0];
  return ownerOf(rec ?? "");
}

/**
 * 这一笔定向查**是不是被读权挡回来的**（ISSUE #6452）。
 *
 * `readOneCallbackBuild` 的「读不到」有两形，而它们的下一步完全不同：
 *
 *   · 平台答了、只是没这条记录 ⇒ 「问过没答」，归属链这条路是通的；
 *   · 平台答 403（PR 档令牌没有 `repo-cnb-history:r`，`#3491`）⇒ 这条路**走不通**，
 *     再问一百眼还是 403，而补那枚读权在 PR 事件上**没有开关可改**（`#3446`）。
 *
 * 回读格要的正是这个区分：前者可以「认不出归属」，后者不许提前收工、也不许把
 * 「补读权」印成下一动作。只读一次、结果由调用方决定怎么用。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} exec 平台执行者
 * @param {string} slug 仓库 slug
 * @param {string} sn 构建号
 * @returns {boolean} true ⇒ 这一笔被读权挡回来了
 */
export function callbackBuildDenied(exec, slug, sn) {
  if (!sn || !slug) {
    return false;
  }
  /* 这里**不能**只 `cnbJson`：403 那一形的 stdout 是空的，`cnbJson` 于是回 `null` ——
   * 而「解析不出 JSON」与「被拒绝」在那一层长得一模一样。读原始 stderr 才分得开。 */
  let res;
  try {
    res = exec("cnb", [
      "build",
      "get-build-logs",
      "--repo",
      slug,
      "--event",
      "api_trigger_ga_verdict",
      "--sn",
      sn,
      "-v",
    ]);
  } catch (error) {
    return /\b403\b|permission|forbidden|unauthor|not allowed/i.test(String(error));
  }
  const { stdout, stderr } = /** @type {{stdout?: unknown, stderr?: unknown}} */ (res ?? {});
  return /\b403\b|permission|forbidden|unauthor|not allowed/i.test(
    `${String(stdout ?? "")}\n${String(stderr ?? "")}`,
  );
}
