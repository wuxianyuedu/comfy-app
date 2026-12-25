#!/usr/bin/env node
/**
 * `ship-gh-logs-render.mjs` —— `ship --gh-logs` 的**呈现件包**（从 `ship-gh-logs.mjs`
 * 按职责拆出，后者贴 eslint `max-lines: 400` 硬闸）。
 *
 * 只做屏幕排版与落盘，不碰取数：窗口打印、全量落盘、一行归因、CNB relay 呈现的
 * 共用件。两条取数路径（`run:` / `pr:` / `sha:`）共用这一份，不抄第二遍（§12.18）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { extractFailureDigest, renderFailureDigestLines } from "./ship-ga-logs-digest.mjs";
import { SHIP_WINDOW_MAX_BYTES, shipFailureWindow } from "./ship-gh-logs-parts.mjs";
import { ghRunHtmlUrl } from "./ship-gh-logs-url.mjs";

/** 全量日志落点（系统临时目录；不进仓库）。 */
export const GH_LOGS_DIR = path.join(os.tmpdir(), "comfy-ship-gh-logs");

/* `SHIP_WINDOW_MAX_BYTES` 唯一出处在 `ship-gh-logs-parts.mjs`（不截断），这里只透传，
 * 免得两份常量漂移（§12.18）；`renderHelpers()` 与 `ship-gh-logs.mjs` 照旧拿到它。 */
export { SHIP_WINDOW_MAX_BYTES };

/** 判「内容判据」的强词：这些名字失败，说明本轮改动要过的那一格没过去。 */
export const CONTENT_NAME = [
  /typecheck/i,
  /lint/i,
  /oxlint/i,
  /eslint/i,
  /test/i,
  /vitest/i,
  /check/i,
  /verify/i,
  /build/i,
  /gate/i,
  /render/i,
  /doc/i,
  /格式/u,
  /类型/u,
  /用例/u,
  /判据/u,
  /构建/u,
  /文档/u,
  /自检/u,
  /静态/u,
];

/** 判「环境侧」的强词：这些名字失败，通常是准备步骤 / 运行时没到位，判据还没跑到。 */
export const ENV_NAME = [
  /checkout/i,
  /set up/i,
  /setup/i,
  /install/i,
  /cache/i,
  /runner/i,
  /docker/i,
  /network/i,
  /dependency/i,
  /缓存/u,
  /网络/u,
  /依赖/u,
  /准备/u,
  /检出/u,
  /安装/u,
];

/**
 * 一个失败名字属于哪一侧（step 名优先，其次 job 名）。
 *
 * @param {string} name 失败 step / job 名
 * @returns {"content" | "environment" | "unknown"} 侧别
 */
export function classifyFailureName(name) {
  const text = String(name);
  if (ENV_NAME.some((re) => re.test(text))) {
    return "environment";
  }
  if (CONTENT_NAME.some((re) => re.test(text))) {
    return "content";
  }
  return "unknown";
}

/**
 * 把若干失败读数的侧别收成一行结论（内容判据 / 环境侧 / 混合 / 未判定）。
 *
 * @param {Array<{name: string, kind: "content" | "environment" | "unknown"}>} failures 失败读数
 * @returns {string} 一行结论正文
 */
export function classifyFailureOrigin(failures) {
  const list = Array.isArray(failures) ? failures : [];
  const kinds = new Set(list.map((item) => item.kind));
  const first =
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底（列表可能为空）
    list.find((item) => item.kind !== "unknown")?.name ?? list[0]?.name ?? "(无名 step)";
  if (kinds.has("content") && kinds.has("environment")) {
    return `混合（既有环境侧也有内容判据；首个失败点名「${first}」）`;
  }
  if (kinds.has("content")) {
    return `内容判据（失败在判据步骤「${first}」—— 本轮改动要过的那一格没过去）`;
  }
  if (kinds.has("environment")) {
    return `环境侧（失败在准备步骤「${first}」—— 判据可能还没跑到）`;
  }
  return `未判定（失败步骤「${first}」不在已知环境 / 判据清单，按原日志判断）`;
}

/**
 * 把一次取数失败翻成**一行缺因**（带 HTTP / 网络原文），并明确「判决不受影响」。
 *
 * @param {(line: string) => void} log 日志出口
 * @param {string} what 缺的是什么
 * @param {{kind?: string, status?: number, error?: string}} res 失败读数
 * @returns {void}
 */
export function noteReadFailure(log, what, res) {
  if (res.kind === "auth") {
    log(
      `[ship] GH 日志回读：${what}取不到（HTTP ${String(res.status)}，令牌缺 actions: read）—— 缺的只是日志`,
    );
    return;
  }
  if (res.kind === "http") {
    const hint = res.status === 404 ? "（run / job 不在，或日志已过期）" : "";
    log(`[ship] GH 日志回读：${what}取不到（HTTP ${String(res.status)}${hint}）—— 缺的只是日志`);
    return;
  }
  log(
    `[ship] GH 日志回读：${what}取不到（网络没通：${String(res.error ?? "未知")}）—— 缺的只是日志`,
  );
}

/**
 * 全量日志落盘：先清空上一次（单 run 只留一份），再写这一份；返回**绝对路径**。
 *
 * @param {string} text 已脱敏的全量正文
 * @param {number | string} runId run id（文件名里只用数字）
 * @param {string} [dir] 落点目录
 * @returns {string} 绝对路径
 */
export function writeGhLogsFile(text, runId, dir = GH_LOGS_DIR) {
  fs.rmSync(dir, { force: true, recursive: true });
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `run-${String(runId).replaceAll(/[^0-9A-Za-z_-]/gu, "_")}.log`);
  fs.writeFileSync(file, text, "utf8");
  return path.resolve(file);
}

/**
 * 把失败窗口排版成屏幕上的那几行（带 head / tail 标记与准确省略行数）。
 *
 * @param {string} label 窗口标题（job / step）
 * @param {ReturnType<typeof import("./ship-gh-logs-parts.mjs").shipFailureWindow>} win 窗口
 * @returns {string[]} 行
 */
export function renderFailureWindow(label, win) {
  const budget = Number.isFinite(win.maxBytes)
    ? `；上限 ${String(win.maxBytes)} 字节`
    : "；完整输出";
  const out = [
    `[ship]   ── ${label}失败窗口（原文 ${String(win.totalLines)} 行 / ${String(win.totalBytes)} 字节${budget}）${win.truncated ? "【已截断】" : ""} 开始 ──`,
  ];
  if (win.truncated) {
    out.push(`[ship]   [head ${String(win.headLines)} 行]`);
    out.push(...win.head);
    out.push(
      `[ship]   …（已截断：省略 ${String(win.omittedLines)} 行；原文 ${String(win.totalLines)} 行，这里只示 head ${String(win.headLines)} + tail ${String(win.tailLines)}）…`,
    );
    out.push(`[ship]   [tail ${String(win.tailLines)} 行]`);
    out.push(...win.tail);
  } else {
    out.push(...win.head);
  }
  out.push(
    `[ship]   ── ${label}失败窗口结束（${win.truncated ? `已截断：省略 ${String(win.omittedLines)} 行` : "未截断"}${win.longLineTrimmed ? "；末行超长已截短" : ""}）──`,
  );
  return out;
}

/**
 * 短 sha（8 位）—— 屏幕上够认，又不把一行读数撑得太长。
 *
 * @param {unknown} sha 任意 sha 读数
 * @returns {string} 8 位短 sha；空串时 `n/a`
 */
export function shortRelaySha(sha) {
  const s = String(sha ?? "");
  return s === "" ? "n/a" : s.slice(0, 8);
}

/**
 * `--brief` 单 job 的失败点呈现（与 `sha:` / `run:` 形态共用）。
 *
 * @param {(line: string) => void} log 日志出口
 * @param {string} clean 已脱敏的 job 日志正文
 * @param {string} [label] 前缀标题（run / job 身份）
 * @returns {void}
 */
export function renderBriefJob(log, clean, label = "") {
  const digest = extractFailureDigest(clean);
  const rows = renderFailureDigestLines(digest);
  /* 条数取 `digest.total`（去重后命中总数），不是 `rows.length` —— 超上限时那行
   * 「…另有 N 条」让 rows 比 total-上限 多一条，两个数会打架。 */
  log(`[ship] ${label === "" ? "" : `${label} · `}失败点（${String(digest.total)} 条）：`);
  for (const row of rows) {
    log(`[ship]     ${row}`);
  }
}

/** 呈现件包（`renderRelayLogs` 与 `sha:` 形态共用的那一批）。 */
export function renderHelpers() {
  return {
    GH_LOGS_DIR,
    SHIP_WINDOW_MAX_BYTES,
    classifyFailureName,
    classifyFailureOrigin,
    ghRunHtmlUrl,
    noteReadFailure,
    renderBriefJob,
    renderFailureWindow,
    shipFailureWindow,
    shortRelaySha,
    writeGhLogsFile,
  };
}
