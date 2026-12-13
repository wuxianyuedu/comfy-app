#!/usr/bin/env node
/**
 * `ci-ga-verdict-identity-record.mjs` —— 回调自报身份那条证据的**第二条通路**：
 * 从这一笔 build 的**记录**认身份的（ISSUE #6550）。
 *
 * ## 为什么单独一份
 *
 * 与 `ci-ga-verdict-identity-reader.mjs` / `ci-ga-verdict-identity-hints.mjs` 拆开时
 * 同一个理由：`ci-ga-verdict-owner.mjs` 顶在 `check-infra-file-size.cjs` 的 R5（900 行）
 * 余量上 —— 那条闸**没有基线可登记**，撞上去就是阻断。而这一段是**一条独立的读通路**
 * （另一次平台请求、另一套应答形状），本来就不该和「日志正文怎么认」挤在同一份里。
 *
 * ## 判据一个字都不在这里
 *
 * 认出的 sha / PR 号仍是原始读数，判「这笔是不是本跑的」是 `ci-ga-verdict-owner.mjs`
 * 的 `belongsToOtherRun()`。认不出仍是 `2`（fail-closed 拦合）。
 *
 * ## 同一份应答只有一份认法（ISSUE #6563）
 *
 * 环 1（`ci-ga-verdict-probe.mjs` 的 `readOneCallbackBuild()`）与本模块问的是**逐字同一条**
 * 命令，此前各自从应答里挑记录、各自决定「认不出时怎么落」—— 于是同一笔 build 上，
 * 环 1 说「认不出」（记 `denied` / `asked`），本模块却在同一份应答里读出了 sha。
 * 现在「把应答认成一条记录」只有一处实现：{@link pickCallbackRecord}。两个出口拿到的
 * 是**同一条记录**，差别只剩「各自要不要那几枚字段」——不再有第二种「认不出」口径。
 *
 * @module scripts/ci/ci-ga-verdict-identity-record — 从构建记录认身份的第二条通路
 */
import { asArray } from "../ship/ship-build.mjs";
import { cnbJson } from "../ship/ship-exec.mjs";
/* 回调事件名与派发 / 归属链几环**同一枚常量**（`CALLBACK_EVENT`）—— 一处定义，
 * 别再写第二份字面量：`--event` 与平台上的 `api_trigger_ga_verdict` 是同一个字符串，
 * 抄一份就会在改名那天静默分成两份。 */
import { CALLBACK_EVENT } from "./ci-ga-verdict-callback.mjs";
import { field, isRecord, prOfBuild, shaFromTitle } from "./ci-ga-verdict-ids.mjs";

/**
 * 把 `get-build-logs --sn` 的应答认成**这一笔的那条记录**（ISSUE #6563）。
 *
 * 这是本族「定向查的应答怎么读」的**唯一**一处判据：环 1 的归属读数
 * （`readOneCallbackBuild`）与本模块的身份读数都从这里拿记录，别再各挑一遍 ——
 * 两处各挑一次的代价是「同一份应答、两个结论」，而读者分不出哪一行才是这笔 build
 * 的读数（#6550 现场：CI 拿到骨架、开发机 89 行，同一枚令牌、同一版 CLI）。
 *
 * 认法只有两条，都不猜：`sn` 对得上那条优先，一条都对不上时取首条（平台按 `--sn`
 * 收窄过，首条就是它）。应答读不成（不是对象 / 没有 `data` 数组）⇒ `null`。
 *
 * @param {unknown} json 应答体（`cnbJson` 的 `.json`）
 * @param {string} sn 构建号（空串 ⇒ 取首条，与「没有可对号的那一枚」同一处置）
 * @returns {Record<string, unknown> | null} 那一条记录；应答里一条都没有时 `null`
 */
export function pickCallbackRecord(json, sn) {
  /* 应答形状用 `asArray` 那一份（`ci-build-readout` 的 `fetchBuildList` 同源）：它同时认
   * 「直挂 `data`」与「套一层 `data.data`」两种信封。裸数组这一形在这儿进不来 ——
   * `cnbJson` 只从第一个 `{` 起解析，顶层是数组的正文它一次都认不下（回 `null`）。 */
  const list = asArray(json);
  if (!Array.isArray(list)) {
    return null;
  }
  const rec = list.find((item) => String(field(item, "sn") ?? "") === sn) ?? list[0];
  /* 记录必须是对象：`asArray` 那一层只保证「是数组」，元素形状由这里收口 ——
   * 两个出口拿到的记录形状因此也只可能是一种。 */
  return isRecord(rec) ? rec : null;
}

/**
 * 按构建号问一笔回调 build 的**记录**（`get-build-logs --sn`；只读一次、不抛）。
 *
 * 归属链环 1 与「从记录认身份」共用这一步：同一条命令、同一片权限域，差别只在
 * 调用方要哪几枚字段。
 *
 * 三条边界：**只读**（一次 GET）、**认不出就当没有**（没答 / 解析不出 / 没这条记录
 * ⇒ `null`）、**不抛**（平台抖动不许把一条本来等得到的跑判红 —— 异常在这里就地折成
 * `null`）。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} exec 平台执行者
 * @param {string} slug 仓库 slug
 * @param {string} sn 构建号
 * @returns {Record<string, unknown> | null} 那一条记录；认不出时 `null`
 */
export function readCallbackBuildRecord(exec, slug, sn) {
  if (!sn || !slug) {
    return null;
  }
  let res;
  try {
    res = cnbJson(exec, [
      "build",
      "get-build-logs",
      "--repo",
      slug,
      "--event",
      CALLBACK_EVENT,
      "--sn",
      sn,
      "-v",
    ]);
  } catch {
    /* 定向查自己坏掉不构成结论：退回翻页那一环，判决一个字不改。 */
    return null;
  }
  /* `cnbJson` 的契约是「取不到就回 `null`」（它自己不抛），所以这一条是那个契约点，
   * 不是防御性冗余。 */
  if (res === null) {
    return null;
  }
  return pickCallbackRecord(res.json, sn);
}

/**
 * 从这一笔回调 build 的**记录**（`get-build-logs --sn`）里认它的身份 —— 一条**不读日志
 * 正文**的归属证据（ISSUE #6550）。
 *
 * ## 为什么要有第二条路
 *
 * 日志正文那条路（`get-build-stage` 的 `content`）是本格此前的**唯一**证据源，而它的
 * 可得性由平台决定、不由我们决定：PR #6521 现场（`cnb-8gu-1k9idtpaq`）同一枚令牌、同一
 * 版 CLI（1.25.25），**CI 里拿到骨架、开发机上同一格 89 行**，于是这一格每次抖动都被折成
 * 「没判过」并拦合。证据挂在最脆的那条链上，再多的「认不出时怎么念」也治不了。
 *
 * ## 这条路读什么
 *
 * `get-build-logs --sn <号>` 回的是一条**记录**，字段与列表档逐字同形：`sha`（这一笔绑的
 * 合并态 sha）/ `title`（PR 标题，尾巴带 `(#N)`）/ `eventUrl`（指向那张 PR）。它不读正文，
 * 所以「正文骨架」这一形打不到它；权限与 `get-build-stage` 同一片域（`repo-cnb-trigger:r`
 * 族的构建读取），不额外要 `repo-cnb-history:r` —— 那一枚在 PR 档恒 403（#3491）。
 *
 * PR 号可能认不出（标题缺号、`eventUrl` 不是 PR 形状）：那时**只交 sha**，由调用方按
 * {@link belongsToOtherRun} 的既有口径处置（「没读到号」不许当成「它是别人的」）。
 *
 * 认不出（没答 / 没这条记录 / 一条记录都没有 sha）⇒ 两枚空串，调用方照旧落
 * `(no-content)` —— 证据缺席不作恶，退码一个字不改（仍是 2，fail-closed 拦合）。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} exec 平台执行者
 * @param {string} slug 仓库 slug
 * @param {string} sn 回调 build 的构建号
 * @returns {{identity: {pr: string, sha: string}}} 记录上的身份读数（认不出时两枚空串）
 */
export function identityFromBuildRecord(exec, slug, sn) {
  /** @type {{identity: {pr: string, sha: string}}} */
  const empty = { identity: { pr: "", sha: "" } };
  const rec = readCallbackBuildRecord(exec, slug, sn);
  if (rec === null) {
    return empty;
  }
  /* 两枚原值直接从记录上取（与 `ownerOf` 同一口径：`sha` 是原值、PR 号由 `prOfBuild`
   * 从 `title` / `eventUrl` 里认）—— 这里**不**整份折成 owner，是因为那会绕回
   * `ci-ga-verdict-owner.mjs`，而本模块正被它 import（一条真的 import 环）。
   * `sha` 字段缺席时回落标题里派发侧写进去的那枚（ISSUE #6550：现场出现过「记录带
   * title 而 sha 为 null」，那时身份只剩日志正文一条脆路；标题与 sha 字段同源同一次
   * 派发，谁先读到都算数）。 */
  const title = String(field(rec, "title") ?? "").trim();
  const sha = String(field(rec, "sha") ?? "").trim() || shaFromTitle(title);
  if (sha === "") {
    return empty;
  }
  /* PR 号由 `prOfBuild` 一处认（`title` 与 `eventUrl` 两条来源都在它里面）。这里不出
   * 第二份正则：同一枚号被两处认，只会在某一天给出两个答案。 */
  return { identity: { pr: prOfBuild(rec), sha } };
}
