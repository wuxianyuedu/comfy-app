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
 * @module scripts/ci/ci-ga-verdict-identity-record — 从构建记录认身份的第二条通路
 */
import { asArray } from "../ship/ship-build.mjs";
import { cnbJson } from "../ship/ship-exec.mjs";
/* 回调事件名与派发 / 归属链几环**同一枚常量**（`CALLBACK_EVENT`）—— 一处定义，
 * 别再写第二份字面量：`--event` 与平台上的 `api_trigger_ga_verdict` 是同一个字符串，
 * 抄一份就会在改名那天静默分成两份。 */
import { CALLBACK_EVENT } from "./ci-ga-verdict-callback.mjs";
import { field, prOfBuild } from "./ci-ga-verdict-ids.mjs";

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
  const empty = { identity: { pr: "", sha: "" } };
  if (!sn || !slug) {
    return empty;
  }
  let res;
  try {
    /* 带 `--event` 与归属链那几环同一形状（`readOneCallbackBuild` 的定向查）：同一条命令、
     * 同一片权限，差别只在「要的是哪几枚字段」—— 那边要归属、这边要身份。 */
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
    /* 这一路坏掉不构成结论：退回「没读到正文」那一档，与改动前逐字相同。 */
    return empty;
  }
  /* `cnbJson` 的契约是「取不到就回 `null`」（它自己不抛），所以这一条是那个契约点，
   * 不是防御性冗余。 */
  if (res === null) {
    return empty;
  }
  /* 应答形状用 `asArray` 那一份（`ci-build-readout` 的 `fetchBuildList` 同源）：它同时认
   * 「直挂 `data`」与「套一层 `data.data`」两种信封。裸数组这一形在这儿进不来 ——
   * `cnbJson` 只从第一个 `{` 起解析，顶层是数组的正文它一次都认不下（回 `null`）。 */
  const list = asArray(res.json);
  if (!Array.isArray(list)) {
    return empty;
  }
  const rec = list.find((item) => String(field(item, "sn") ?? "") === sn) ?? list[0];
  /* 两枚原值直接从记录上取（与 `ownerOf` 同一口径：`sha` 是原值、PR 号由 `prOfBuild`
   * 从 `title` / `eventUrl` 里认）—— 这里**不**整份折成 owner，是因为那会绕回
   * `ci-ga-verdict-owner.mjs`，而本模块正被它 import（一条真的 import 环）。 */
  const sha = String(field(rec, "sha") ?? "").trim();
  if (sha === "") {
    return empty;
  }
  return { identity: { pr: prOfBuild(rec), sha } };
}
