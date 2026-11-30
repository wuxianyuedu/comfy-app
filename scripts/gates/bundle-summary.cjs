#!/usr/bin/env node
// @ts-nocheck -- bundle 读数写进 CI 摘要（供 check-bundle-budget.cjs --summary 调用，ISSUE #5391）
/**
 * bundle 摘要读数 —— ISSUE #5391「CI 性能预算读数写进摘要」那一档。
 *
 * 它**只出读数、不判定、不改基线**：搭每日生产构建那一档（GA `daily.yml` 的一个 step），
 * 不进 PR 红灯（口径同 #4876 的 E2E 分档与 #2634 的总量暂撤）。预算判据红不红由
 * `check-bundle-budget.cjs` 的默认档 / `--enforce-totals` 回答，这一格只让「体积涨了多少、
 * 启动关键 chunk 多大」在 CI 界面上直接看得见，不必翻日志。
 *
 * 量具由调用方注入（`deps.measure` / `readBaseline` / `kb` / `delta` / `totalsEnforced`）——
 * 摘要与判定共用判据文件里**同一把尺**（§12.12 不造孪生），而这里不 import 判据文件，
 * 避开「判据 require 摘要、摘要又 require 判据」的循环。启动关键 chunk 分组来自
 * `bundle-startup-groups.cjs`（读 build-manifest，不猜文件名）。
 *
 * 三组读数：① 总量（当前 / 基线 / 净差）；② 启动关键 chunk 分组（读不出就如实说，不拿总量
 * 冒充）；③ 判据当前档位（暂撤 / 在场）——降档必须被念出来（§13.5.25），不许在摘要里
 * 长得像「已在预算内」。
 *
 * `$GITHUB_STEP_SUMMARY` 是接缝：有就追加（同 ci-step-verdict 的 appendSummary 口径），
 * 没有（本地 / CNB）只打日志、静默跳过写盘。路径可注入便于夹具测试。
 */
const fs = require("node:fs");
const { readStartupGroup } = require("./bundle-startup-groups.cjs");

/**
 * 把本次 bundle 读数写进 CI 摘要。
 *
 * @param {{summaryPath?: string|null, env?: Record<string,string|undefined>, deps: {
 *   measure: () => {files:number, raw:number, gzip:number},
 *   readBaseline: () => {generatedAt:string, metric:{gzip:number, files:number}}|null,
 *   kb: (n:number)=>string, delta: (n:number)=>string, totalsEnforced: boolean
 * }, log?: (line:string)=>void}} opts
 * @returns {{written:boolean, markdown:string, table:{current:string, baseline:string|null, startup:string, tier:string}}}
 */
function writeSummary(opts) {
  const { measure, readBaseline, kb, delta, totalsEnforced } = opts.deps;
  const env = opts.env ?? process.env;
  const log =
    opts.log ??
    ((line) => {
      console.log(line);
    });
  const target = opts.summaryPath === undefined ? env.GITHUB_STEP_SUMMARY : opts.summaryPath;
  const now = measure();
  const base = readBaseline();
  const startup = readStartupGroup();

  const netGzip = base ? now.gzip - base.metric.gzip : null;
  const netFiles = base ? now.files - base.metric.files : null;
  /* 文件数是「个数」，不是字节 —— 用带符号整数，别套 delta()（那是字节格式化，会打出「+36 B」）。 */
  const filesDelta = netFiles === null ? "" : `（${netFiles > 0 ? "+" : ""}${netFiles}）`;
  const totalsLine = base
    ? `gzip ${kb(now.gzip)}（${delta(netGzip)}） · 文件数 ${now.files}${filesDelta}` +
      `；基线 ${kb(base.metric.gzip)} / ${base.metric.files} 个（生成于 ${base.generatedAt}）`
    : `gzip ${kb(now.gzip)} · 文件数 ${now.files}；基线缺失（先跑 --update）`;

  let startupLine;
  if (startup.state === "ok" && startup.group) {
    startupLine =
      `${startup.group.files} 个（rootMainFiles + polyfillFiles）· gzip ${kb(startup.group.gzip)}` +
      ` · raw ${kb(startup.group.raw)}`;
  } else {
    startupLine = `读不出（${startup.note}）—— 不拿总量冒充分组读数`;
  }

  /* 档位只认默认常量（由调用方传入），不吃 --enforce-totals 自查旗标 —— 那是临时自查口，
   * 不是常态档位；摘要要说清的是「日常这一格判不判」。 */
  const tierLine = totalsEnforced
    ? "总量判据**在场**（gzip / 文件数超基线即阻断）"
    : "总量判据**开发期暂撤**（ISSUE #2634）—— 这里只是读数，**这一格没判**，勿读成「已在预算内」";

  const markdown = [
    "## Bundle 体积预算读数（ISSUE #5391，规范 §13.5.4）",
    "",
    `- 总量（client chunk）：${totalsLine}`,
    `- 启动关键 chunk 分组：${startupLine}`,
    `- 判据档位：${tierLine}`,
    "",
    "尺寸口径：`.next/static/chunks` 下 `.js` 的 gzip 之和；启动组取自 `build-manifest.json` 的 `rootMainFiles` + `polyfillFiles`（非文件名猜测）。" +
      "棘轮只许下降，抬高要带 before/after + `--allow-increase`（§13.5.4）。",
    "",
  ].join("\n");

  /* 日志永远打（本地无 summary 文件也看得见）；写盘只在有接缝时做。 */
  log("[bundle-budget] 摘要读数：");
  for (const l of markdown.trimEnd().split("\n")) {
    log(`  ${l}`);
  }
  let written = false;
  if (typeof target === "string" && target.length > 0) {
    try {
      fs.appendFileSync(target, `${markdown}\n`, "utf8");
      written = true;
      log(`[bundle-budget] ✓ 已写入 CI 摘要（${target}）`);
    } catch (error) {
      /* 写不进去只念读数、不改判定 —— 摘要是读数档，不因为平台接缝坏了而红。 */
      log(`[bundle-budget] CI 摘要没写成（读数仍在日志里）：${String(error?.message ?? error)}`);
    }
  }
  return {
    written,
    markdown,
    table: {
      current: totalsLine,
      baseline: base ? `${kb(base.metric.gzip)} / ${base.metric.files} 个` : null,
      startup: startupLine,
      tier: tierLine,
    },
  };
}

module.exports = { writeSummary };
