#!/usr/bin/env node
/**
 * `ci-ga-verdict-probe.mjs` —— 归属链上「**按构建号问一笔**」的只读探针，外加一个
 * 「本跑那一笔叫什么」的纯读数（ISSUE #6218 / #6452 / #6477）。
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

/* 取值 / 认号原语与「这一笔是谁的」那几层判据都住在**叶子模块**里（ISSUE #6472 拆出来的
 * `ci-ga-verdict-ids.mjs` / `ci-ga-verdict-owner.mjs`）—— 直接从那里 import，别绕回
 * `ci-ga-verdict-status.mjs`：那一份**又会 import 本模块**，绕回去就是一条读起来像
 * 死循环的反向依赖（虽然取值发生在调用期、ESM 不会真炸）。 */
import { field, snOfTargetUrl, STATUS_PREFIX } from "./ci-ga-verdict-ids.mjs";
import { belongsToOtherRun, ownerOf } from "./ci-ga-verdict-owner.mjs";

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

/**
 * 从**本跑自己的那一条 status 项**里认出回调 build 的构建号（ISSUE #6477 复核第二跑）。
 *
 * 现场（`cnb-l16-1k9g074ha` · stage-0 · 2m17s）那一格值得修的地方不在判据、在**线索**：
 *
 *   L18   回调 build=cnb-0bq-1k9g0au6l · state=error · 绑 sha=(未标)
 *   L28   这条读数属于：… · 回调 build=cnb-0bq-1k9g0au6l · … · (归属不可判：缺 sha 读数)
 *
 * 构建号**已经在手上了**，而话术里那两条可走的路（① 读回调 build 自己的日志认它自报的
 * 身份）却要读者先自己把它认出来 —— 认它的那条判据就在本模块里（`snOfTargetUrl` 从
 * `target_url` 取），只是此前没有交回给话术。这里补一个只读的取值口：调用方拿不到
 * 构建号时自己算，别在话术里再写一遍正则。
 *
 * 认不出（没有 `target_url` / 链接里没有 sn）⇒ 空串，话术退回「自己去看那条 status」。
 *
 * @param {unknown} payload 平台的 `commit-statuses` 应答
 * @param {{pr?: string, sha?: string, headSha?: string}} run 本跑读数（预合并 sha / 本分支头 / PR 号）
 * @param {Map<string, unknown>} [owners] 归属表（值是 `ownerOf()` 的产物，也可能是裸 sha 串）
 * @returns {string} 本跑那一笔的构建号；认不出时为空串
 */
export function callbackSnOf(payload, run = {}, owners = new Map()) {
  const data = field(payload, "data");
  const raw =
    [payload, data, field(data, "statuses"), field(payload, "statuses")].find((candidate) =>
      Array.isArray(candidate),
    ) ?? [];
  /** 本跑那一笔的构建号（多条并列时取 `updated_at` 最新那条，与 `readCallbackStatus` 同一口径）。 */
  let sn = "";
  let best = "";
  for (const item of raw) {
    if (!String(field(item, "context") ?? "").startsWith(STATUS_PREFIX)) {
      continue;
    }
    const candidate = snOfTargetUrl(field(item, "target_url"));
    if (candidate === "") {
      continue;
    }
    /* 归属表里有它的读数 ⇒ 走同一条「是不是别人的」判据（一份实现、两个出口）。 */
    const owner = owners.get(candidate);
    /* `ownerOf()` 本身就把 `title` / `eventUrl` 折成了 `pr`，别在这里重折一遍。 */
    if (owner !== undefined && belongsToOtherRun(ownerOf(owner), run)) {
      continue;
    }
    const at = String(field(item, "updated_at") ?? field(item, "created_at") ?? "");
    if (sn === "" || at >= best) {
      sn = candidate;
      best = at;
    }
  }
  return sn;
}
