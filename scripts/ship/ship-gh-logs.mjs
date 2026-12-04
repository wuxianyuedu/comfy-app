#!/usr/bin/env node
/**
 * `ship-gh-logs.mjs` —— ship 侧读 GitHub Actions（GA）失败日志的**取数与呈现**。
 *
 * ## 为什么单独一层
 *
 * `ci-github-verdict-logs.mjs` 是 CI 里的读者：它把失败 job 的摘要 / 注解 / 窗口打到
 * CNB stage，并把全量正文落进构建工作区。ship 是**本地**读者，要的两件事与它不同：
 * 台面上直接看见「哪条 run、哪个 job、哪个 step、全部 `##[error]`、失败 step 窗口、
 * 一行结论」，以及一份**可直接用资源管理器打开**的绝对路径。取数（重试 / 超时 /
 * 脱敏 / 窗口边界）仍走那份既有实现，这里不写第二套。
 *
 * 于是本模块只做三件：
 *
 *   1. **认目标**：`run id` 或 PR 号（`run:4242` / `pr:3195` 可消歧；裸数字按位数判）。
 *   2. **取数**：`requestJson` / `requestText`（`ci-github-verdict-request.mjs`）+
 *      `runJobsUrl` / `jobLogUrl` / `extractFailureWindow` / `redactSecrets`。
 *   3. **呈现**：run id/URL、失败 job / step、全部注解、失败窗口（head/tail 标记 +
 *      准确截断行数）、一行归因（环境侧 / 内容判据 / 未判定），以及全量日志绝对路径。
 *
 * ## 边界（与 CI 那一份同一口径）
 *
 *   1. **日志取不到 ≠ 判红**。没有令牌、401/403、404、网络不通，都只多一行缺因；
 *      不改三态判定、不改退码。本模块的 `runGhLogs` 只在**输入认不出**时退 2。
 *   2. **没有令牌只念一行**：`未设置令牌 ⇒ 跳过 GH 日志回读`，一次网络都不发。
 *   3. **落盘的是脱敏后的正文**：精确令牌值、`ghp_…` / `github_pat_…`、以及日志里的
 *      `KEY=value` / `{"key":"value"}` 形状都抹成 `<redacted>`（硬规则 17）。
 *   4. **落盘目录是系统临时目录**（`<tmp>/comfy-ship-gh-logs/`）：不进仓库、单 run
 *      一份、每次回读先清空上一次；屏幕打印绝对路径 + 清理提示。
 *
 * ## 双数据源（ISSUE #3437，2026-11-09）
 *
 * GA 收尾 job 判红时会把失败 job 的日志正文脱敏 + gzip + base64 存成 CNB 附件，
 * 并发一条带 `GA_LOG_RELAY_V1` marker 的 PR 评论（`ci-ga-logs-relay.mjs`）。本地
 * **优先从 CNB 站内读**这份（`ship-ga-logs-cnb.mjs`，`api.cnb.cool`，稳）；CNB 侧
 * 缺席（旧 PR 没跑过 relay / 平台读不到 / 评论被清）才退回下面的 GitHub 出站链路
 * （快速回退完整留盘）。CNB 命中时**不需要** `GITHUB_MIRROR_TOKEN` / `GITHUB_TOKEN`
 * —— 这正是「本地开发机到 github.com 不稳」那一格的解法。
 *
 * 呈现口径两套共用：CNB 那份是「已拼好的失败 job 正文」，照样过
 * `extractFailureWindow` / `shipFailureWindow` / `renderFailureWindow`，跑出来的
 * run / job / 注解 / 窗口 / 一行结论与 GitHub 链路同形。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { CODE } from "./ship-core.mjs";
import { DEFAULT_REPO } from "../ci/ci-github-mirror-push.mjs";
import { requestJson, requestText } from "../ci/ci-github-verdict-request.mjs";
import {
  extractFailureWindow,
  jobLogUrl,
  redactSecrets,
  runJobsUrl,
  JOB_LOG_FILE_MAX_BYTES,
  truncateJobLog,
} from "../ci/ci-github-verdict-logs.mjs";
import { RED_RUN_CONCLUSIONS, workflowRunsUrl } from "../ci/ci-github-verdict-read.mjs";
import { findRelayComment, normalizeSha, resolveRelayLogs } from "./ship-ga-logs-cnb.mjs";
import { ensureOnDemandLogs, triggerOnDemandLogs } from "./ship-ga-logs-on-demand.mjs";
/* `sha:` 形态的执行体在 `ship-gh-logs-sha.mjs`（ISSUE #5890）：它跟着「按提交找那一跑」
 * 这一维动，与「按 PR 号读 relay」是两条取数路径。呈现与落盘仍回传本文件的既有实现，
 * 那一份不抄第二遍。 */
import { relayScopeOf, renderRelayLogs, runShaLogs } from "./ship-gh-logs-sha.mjs";

/* `renderRelayLogs` 与它的档位判定 `relayScopeOf`（ISSUE #3667）的实现跟着「CNB 正文
 * 怎么排版」走、已随 `sha:` 形态一起住在 `ship-gh-logs-sha.mjs`；这里原样再导出，
 * 既有调用点（`ship-standalone`、按需发起方与用例）的 import 一字不用改。 */
export { relayScopeOf, renderRelayLogs };

/** 全量日志落点（系统临时目录；不进仓库）。 */
export const GH_LOGS_DIR = path.join(os.tmpdir(), "comfy-ship-gh-logs");

/** 台面上失败 step 窗口的字节预算（12 KiB）：再大就会把上面那几行读数挤出屏幕。 */
export const SHIP_WINDOW_MAX_BYTES = 12 * 1024;

/** 窗口截断时保留的首 / 尾行数（尾部为主 —— 失败 step 的真因通常就在尾部）。 */
export const SHIP_WINDOW_HEAD_LINES = 20;
export const SHIP_WINDOW_TAIL_LINES = 120;

/** 裸数字多长才当 run id 认：本仓 PR 号是 4 位数，GA run id 至少 10 位数，6 位起足够分开。 */
export const GH_RUN_ID_MIN = 100_000;

/** 本仓 `run-name` 的 PR 前缀（`.github/workflows/pr-gate.yml`：`PR #号 · [标题 · ]sha`）。 */
const PR_TITLE_PREFIX = /PR #(?<num>\d+)(?![0-9])/u;

/** 判「内容判据」的强词：这些名字失败，说明本轮改动要过的那一格没过去。 */
const CONTENT_NAME = [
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
const ENV_NAME = [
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
 * 是不是可按键取值的对象（API 回话里的条目都是 `unknown`，先过这一跳）。
 *
 * @param {unknown} value 任意值
 * @returns {value is Record<string, unknown>} true ⇒ 对象
 */
function isRecord(value) {
  return typeof value === "object" && value !== null;
}

/**
 * 数组读数（不是数组时给空表）。
 *
 * @param {unknown} value 任意值
 * @returns {Array<unknown>} 列表
 */
function asList(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * 从环境变量取令牌：`GITHUB_MIRROR_TOKEN` 优先，兼容 `GITHUB_TOKEN`。
 *
 * @param {Record<string, string | undefined>} [env] 进程环境
 * @returns {string} 令牌；没有时是空串
 */
export function resolveGhToken(env = {}) {
  const mirror = String(env?.GITHUB_MIRROR_TOKEN ?? "").trim();
  return mirror === "" ? String(env?.GITHUB_TOKEN ?? "").trim() : mirror;
}

/**
 * GitHub 侧仓库坐标：`GITHUB_MIRROR_REPO` 优先，缺省复用镜像格的 {@link DEFAULT_REPO}。
 *
 * **不能拿 CNB origin 的 slug 顶替**：本地 origin 是 `https://cnb.cool/moon-read/comfy-app-t3`，
 * 从中解析出的是 CNB 的 `<org>/<repo>`，拿去打 GitHub API 一律 404 —— 2026-11-05 的
 * `pnpm ship --gh-logs 42121584357` 就是这条（run 本身在 `wuxianyuedu/comfy-app` 上）。
 * 镜像仓是私有仓，两边的 slug 不会恰好同名，所以这里只认镜像那一枚环境变量。
 *
 * @param {Record<string, string | undefined>} [env] 进程环境
 * @returns {string} `owner/repo`
 */
export function resolveGhRepo(env = {}) {
  const repo = String(env?.GITHUB_MIRROR_REPO ?? "").trim();
  return repo === "" ? DEFAULT_REPO : repo;
}

/**
 * 认 `--gh-logs` 的输入：run id / PR 号（可带 `run:` / `pr:` / `sha:` 前缀或 GitHub URL）。
 *
 * `sha:<sha>` 是 ISSUE #5890 加的**第四种目标**：问的是「这一笔提交在 GA 上跑过没有、
 * 红的哪一格」，而不是「这张 PR 最近一次搬过什么」。`pr:` 形态本地会自动补上 PR HEAD
 * 当目标 sha；显式给 `sha:` 时以它为准（想核上一笔 / 某笔特定提交时用）。
 *
 * @param {unknown} raw 命令行上那一个 token
 * @returns {{kind: "run", id: number} | {kind: "pr", number: number} | {kind: "sha", sha: string} | {kind: null, bad: string}} 目标
 *   `sha` 形态只有在**认得出**一笔提交时才成立；认不出的串走 `bad`，不猜。
 */
export function parseGhLogsTarget(raw) {
  const text = String(raw ?? "").trim();
  if (text === "") {
    return { bad: "(缺 run id / PR 号 / sha)", kind: null };
  }
  const shaPrefix = /^sha:\s*(?<sha>[0-9a-f]{7,40})$/iu.exec(text);
  if (shaPrefix) {
    return { kind: "sha", sha: (shaPrefix.groups?.sha ?? "").toLowerCase() };
  }
  if (/^sha:/iu.test(text)) {
    return { bad: text, kind: null };
  }
  const runPrefix = /^run:\s*#?(?<id>\d+)$/iu.exec(text);
  if (runPrefix) {
    return { id: Number(runPrefix.groups?.id), kind: "run" };
  }
  const prPrefix = /^pr:\s*#?(?<id>\d+)$/iu.exec(text);
  if (prPrefix) {
    return { kind: "pr", number: Number(prPrefix.groups?.id) };
  }
  const runUrl = /\/actions\/runs\/(?<id>\d+)(?:\/|\b)/u.exec(text);
  if (runUrl) {
    return { id: Number(runUrl.groups?.id), kind: "run" };
  }
  const prUrl = /\/pull\/(?<id>\d+)(?:\/|\b)/u.exec(text);
  if (prUrl) {
    return { kind: "pr", number: Number(prUrl.groups?.id) };
  }
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    if (n >= GH_RUN_ID_MIN) {
      return { id: n, kind: "run" };
    }
    if (n >= 2) {
      return { kind: "pr", number: n };
    }
  }
  return { bad: text, kind: null };
}

/**
 * 单条 run 的 API / 网页 URL。
 *
 * @param {string} repo `owner/repo`
 * @param {number | string} runId run id
 * @returns {string} URL
 */
export function ghRunApiUrl(repo, runId) {
  return `https://api.github.com/repos/${repo}/actions/runs/${String(runId)}`;
}

/**
 * @param {string} repo `owner/repo`
 * @param {number | string} runId run id
 * @returns {string} 网页 URL（人直接点开的那一条）
 */
export function ghRunHtmlUrl(repo, runId) {
  return `https://github.com/${repo}/actions/runs/${String(runId)}`;
}

/**
 * 这条 run 的标题是不是人点名的那个 PR。
 *
 * @param {unknown} run workflow_runs 里的一条
 * @param {number} number PR 号
 * @returns {boolean} true ⇒ 是本 PR 的 run
 */
export function matchesPrNumber(run, number) {
  const title = isRecord(run) ? String(run.display_title ?? "") : "";
  const hit = PR_TITLE_PREFIX.exec(title);
  return hit !== null && Number(hit.groups?.num) === number;
}

/**
 * 从触发表里挑这条 PR 的 run：**判红的优先**，同类里取最新；没有判红的就取最新一条。
 *
 * @param {Array<unknown>} runs workflow_runs 全表
 * @param {number} number PR 号
 * @returns {Record<string, unknown> | null} 挑中的 run
 */
export function selectRunForPr(runs, number) {
  /** @type {Record<string, unknown>[]} */
  const mine = [];
  for (const run of runs) {
    if (isRecord(run) && matchesPrNumber(run, number)) {
      mine.push(run);
    }
  }
  if (mine.length === 0) {
    return null;
  }
  const red = mine.filter((run) => RED_RUN_CONCLUSIONS.has(String(run.conclusion)));
  const pool = red.length > 0 ? red : mine;
  /** @param {unknown} run 一条 @returns {number} 排序用的 id */
  const idOf = (run) => (isRecord(run) ? Number(run.id ?? 0) : 0);
  return [...pool].sort((a, b) => idOf(b) - idOf(a))[0] ?? null;
}

/**
 * 把一段失败窗口压进台面预算：**尾部为主**，并给出 head/tail 标记与准确省略行数。
 *
 * 与 CI 那一份的 `capStageWindow` 不同：这里不猜「读者想要哪一半」，而是明确告诉
 * 读者「原文多少行、这里示 head 多少 + tail 多少、省略了多少」。单行超长时压这一行
 * 本身（不改变行数口径）。
 *
 * @param {string[]} lines 失败窗口原文
 * @param {number} [maxBytes] 台面预算
 * @returns {{head: string[], tail: string[], headLines: number, tailLines: number, omittedLines: number, shownLines: number, totalLines: number, totalBytes: number, maxBytes: number, truncated: boolean, longLineTrimmed: boolean}} 可打印窗口
 */
export function shipFailureWindow(lines, maxBytes = SHIP_WINDOW_MAX_BYTES) {
  const all = Array.isArray(lines) ? lines : [];
  const totalLines = all.length;
  const totalBytes = Buffer.byteLength(all.join("\n"), "utf8");
  if (totalBytes <= maxBytes) {
    return {
      head: [...all],
      headLines: totalLines,
      longLineTrimmed: false,
      maxBytes,
      omittedLines: 0,
      shownLines: totalLines,
      tail: [],
      tailLines: 0,
      totalBytes,
      totalLines,
      truncated: false,
    };
  }
  let head = all.slice(0, SHIP_WINDOW_HEAD_LINES);
  let tail = all.slice(-SHIP_WINDOW_TAIL_LINES);
  let omittedLines = totalLines - head.length - tail.length;
  let longLineTrimmed = false;
  /** @returns {number} 当前可打印正文的字节数 */
  const bytesOf = () => Buffer.byteLength([...head, ...tail].join("\n"), "utf8");
  /* 先让头部让位（尾部才是真因），不够再让尾部；两组都空时压最后一行。 */
  while (bytesOf() > maxBytes && head.length > 0) {
    head = head.slice(0, -1);
    omittedLines += 1;
  }
  while (bytesOf() > maxBytes && tail.length > 1) {
    tail = tail.slice(1);
    omittedLines += 1;
  }
  if (bytesOf() > maxBytes && tail.length === 1) {
    let last = String(tail[0] ?? "");
    while (last.length > 0 && Buffer.byteLength([...head, last].join("\n"), "utf8") > maxBytes) {
      last = last.slice(0, Math.max(0, last.length - 400));
    }
    tail = [`${last}…（本行已截短）`];
    longLineTrimmed = true;
  }
  return {
    head,
    headLines: head.length,
    longLineTrimmed,
    maxBytes,
    omittedLines,
    shownLines: head.length + tail.length,
    tail,
    tailLines: tail.length,
    totalBytes,
    totalLines,
    truncated: true,
  };
}

/**
 * 一个失败名字属于哪一侧（step 名优先，其次 job 名）。
 *
 * @param {string} name 失败 step / job 名
 * @returns {"content" | "environment" | "unknown"} 侧别
 */
export function classifyFailureName(name) {
  const text = String(name ?? "");
  /* 准备步骤先判：`Checkout` 也含 `check`，若先跑判据词会被误归为内容判据。 */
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
function noteReadFailure(log, what, res) {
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
 * @param {ReturnType<typeof shipFailureWindow>} win 窗口
 * @returns {string[]} 行
 */
export function renderFailureWindow(label, win) {
  const out = [
    `[ship]   ── ${label}失败窗口（原文 ${String(win.totalLines)} 行 / ${String(win.totalBytes)} 字节；上限 ${String(win.maxBytes)} 字节）${win.truncated ? "【已截断】" : ""} 开始 ──`,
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
 * relay 的 sha 是不是我们要的那一笔（短 sha 比前缀）。没有目标 sha 时恒真 ——
 * 那种情况下调用方本来就在读「最新一条」（#3437 原行为）。
 *
 * @param {string | null} want 目标 sha（未归一，可能为 null）
 * @param {string} got relay marker 里的 sha
 * @returns {boolean} 是不是同一笔
 */
function shaMatches(want, got) {
  const w = normalizeSha(want);
  if (w === null) return true;
  const g = String(got ?? "").toLowerCase();
  const n = Math.min(g.length, w.length);
  return g !== "" && g.slice(0, n) === w.slice(0, n);
}

/**
 * 比对「relay 属于哪一笔」与「我们要哪一笔」，给一句可直接读的判决（ISSUE #5890）。
 *
 * 不给目标 sha 时明说「没有 sha 判据」—— 那种情况下读到的是最新一条 relay，与当前
 * HEAD 未必是同一笔；不把这件事说出来，「旧 sha 冒充当前失败」就还是隐形的。
 *
 * @param {string | null} want 目标 sha（未归一，可能为 null）
 * @param {string} got relay marker 里的 sha
 * @returns {string} 拼在身份读数尾部的一句话
 */
function shaVerdict(want, got) {
  const w = normalizeSha(want);
  if (w === null) {
    return ` · 本次没有 sha 判据（读到的是最新一条 relay，未必属于当前 HEAD）`;
  }
  return shaMatches(w, got)
    ? ` · 与目标 sha ${shortRelaySha(w)} 一致`
    : ` · 与目标 sha ${shortRelaySha(w)} **不一致**`;
}

/** 呈现件包（`renderRelayLogs` 与 `sha:` 形态共用的那一批）。 */
function renderHelpers() {
  return {
    GH_LOGS_DIR,
    SHIP_WINDOW_MAX_BYTES,
    classifyFailureName,
    classifyFailureOrigin,
    ghRunHtmlUrl,
    noteReadFailure,
    renderFailureWindow,
    shipFailureWindow,
    shortRelaySha,
    writeGhLogsFile,
  };
}

/**
 * 真身回读：**永不抛异常、永不改三态**（输入认不出时退 2，那是用法错误）。
 *
 * @param {{
 *   input: string,
 *   repo: string | null,
 *   env?: Record<string, string | undefined>,
 *   log: (line: string) => void,
 *   fetchImpl?: typeof fetch,
 *   sleep?: (ms: number) => void | Promise<void>,
 *   dryRun?: boolean,
 *   windowMaxBytes?: number,
 *   dir?: string,
 *   cnbIo?: {run: (cmd: string, args: string[]) => {stdout:string,stderr:string,status:number,error:string|null}, slug: string} | undefined,
 *   sha?: string | null,
 *   headSha?: string | null,
 *   onDemand?: {sleep?: (ms:number)=>void|Promise<void>, now?:()=>number, intervalMs?:number, maxMs?:number} | undefined,
 * }} io 注入面
 * @returns {Promise<number>} 退码（只在「输入认不出」时是 2）
 */
export async function runGhLogs(io) {
  const env = io.env ?? {};
  const log = io.log;
  const target = parseGhLogsTarget(io.input);
  if (target.kind === null) {
    log(
      `[ship] [ERROR] --gh-logs 收的是 run id / PR 号 / sha（可写 run:4242 / pr:3195 / sha:61f010df），` +
        `这里认不出：「${String(target.bad)}」`,
    );
    return CODE.NOT_RUN;
  }
  /* `sha:` 形态（ISSUE #5890）：问的是「这一笔提交跑过没有、红的哪一格」。
   * 它比 `pr:` 更精确 —— 同一张 PR 上会累积多条 relay 评论，每条属于它自己那一笔
   * 提交；只按 PR 号读会拿到「最近一次有人搬过的」而不是「这一笔的」。 */
  if (target.kind === "sha") {
    return runShaLogs({
      ghRepo: io.repo,
      helpers: { ...renderHelpers(), renderRelayLogs, resolveGhToken },
      io,
      log,
      sha: target.sha,
    });
  }
  /* ── CNB 侧优先（ISSUE #3437）：按 PR 号站内读 relay 正文 ──────────────
   * 放在「GitHub 令牌」那一闸**之前**：CNB 命中时本地不需要任何 GitHub 凭据，
   * 也不发一条 api.github.com。只有 `pr:` 形态够得着（CNB 附件按 PR 号归属）；
   * `run:` 形态照旧走 GA 出站链路。
   *
   * §12.20：给了 `onDemand` 时，一条 `--gh-logs pr:<号>` 自己把「按需发起搬运 →
   * 等 CNB 站内回读」也做完 —— 判绿的 run 没有失败 job、relay 一条评论都不写，
   * 过去这一格必须先手工敲一遍 `cnb build start-build`。`onDemand` 缺席的旧调用方
   * （判红自动回读 / 单测）行为逐字不变。 */
  if (target.kind === "pr" && io.cnbIo) {
    const cnb = { run: io.cnbIo.run, slug: io.cnbIo.slug };
    if (io.dryRun) {
      if (io.onDemand) {
        triggerOnDemandLogs({ ...cnb, dryRun: true, log, pr: target.number });
        log(
          `[ship] --dry-run 计划：随后轮询 CNB PR #${String(target.number)} 的 scope=all relay 评论并站内读回（一条写动作都不发）。`,
        );
      }
    } else {
      try {
        /* ISSUE #5890：`pr:` 形态要的是**当前 HEAD 那一跑**的日志，不是「最近一次
         * 有人搬过的那一条」。不给 sha 时 `--gh-logs pr:<号>` 现场会读到上一笔提交的
         * relay（HEAD 换了、GA 还没搬完），拿旧 sha 的日志去归因当前失败 —— 结论看着
         * 齐全，其实挂错了提交。目标 sha 的优先级：显式 `sha:<sha>` > `headSha`
         * （调用方从 PR HEAD 读）> 不给（按需搬运那条链显式传 null，行为逐字不变）。 */
        const wantSha = io.sha ?? io.headSha ?? null;
        const relay = resolveRelayLogs({ ...cnb, number: target.number, sha: wantSha });
        if (relay.failed === "none" && relay.text !== null && relay.meta) {
          /* 身份读数先念一遍：日志属于哪一笔提交，与「当前 HEAD 是哪一笔」必须在同一屏上。 */
          log(
            `[ship] CNB 侧 relay 身份：run ${relay.meta.run} · sha ${shortRelaySha(relay.meta.sha)}${shaVerdict(wantSha, relay.meta.sha)}`,
          );
          renderRelayLogs(
            relay.text,
            relay.meta,
            { dir: io.dir, log, windowMaxBytes: io.windowMaxBytes },
            renderHelpers(),
          );
          return CODE.GREEN;
        }
        if (relay.failed === "sha-mismatch") {
          /* 这一格是 #5890 的正题：relay 有，但没有**当前 HEAD 那一笔**的。
           * 如实说，不拿旧 sha 的日志冒充当前失败；也不再退回 GitHub 链路替它猜 ——
           * 退回那条路同样只能读到「最新一条 run」，读出来的仍是同一笔旧提交。
           * 但**按需搬运照常发起**：这一跑判红而 GA 还没搬，正是该按需搬一次的时刻，
           * 硬拦在「已有一笔旧 relay」上等于把一个能自愈的状态报成终点。 */
          log(
            `[ship] CNB 侧有 ${String(relay.shas.length)} 笔 relay，但没有当前 HEAD ${shortRelaySha(wantSha)} 那一笔` +
              `（列表里的是 ${relay.shas.map((x) => shortRelaySha(x)).join(" · ") || "（空）"}）⇒ ` +
              "不拿旧 sha 的日志冒充当前失败。",
          );
          if (io.onDemand) {
            log(
              "[ship] 当前这一跑的日志还没搬进 CNB ⇒ 发起一次按需搬运并等回读（GA 判红收尾跑到过的不会重复写）",
            );
            const ensured = await ensureOnDemandLogs({
              ...cnb,
              baselineAssetPath: relay.meta?.assetPath ?? null,
              dryRun: false,
              intervalMs: io.onDemand.intervalMs,
              log,
              maxMs: io.onDemand.maxMs,
              now: io.onDemand.now,
              pr: target.number,
              sleep: io.onDemand.sleep ?? (() => Promise.resolve()),
            });
            if (ensured.relay && shaMatches(wantSha, ensured.relay.meta.sha)) {
              log(
                `[ship] CNB 侧 relay 身份：run ${ensured.relay.meta.run} · sha ${shortRelaySha(ensured.relay.meta.sha)}${shaVerdict(wantSha, ensured.relay.meta.sha)}`,
              );
              renderRelayLogs(
                ensured.relay.text,
                ensured.relay.meta,
                { dir: io.dir, log, windowMaxBytes: io.windowMaxBytes },
                renderHelpers(),
              );
              return CODE.GREEN;
            }
          }
          log(
            `[ship] ⇒ **当前 HEAD 无可用 GA 日志附件**（这一跑 GA 还没把日志搬进 CNB）。` +
              `要核这一跑本身先 \`pnpm ship --diagnose <sn>\`，等 relay 写完再回读一次 \`--gh-logs pr:${String(target.number)}\`。`,
          );
          return CODE.GREEN;
        }
        /* 有 marker 却读不回正文 = 读失败，不是「日志不存在」；此时**不**重复发起
         * 搬运（那会白派一条 GA run），如实退回原链路。只有连 marker 都没有，才是
         * #3667 那个根因：判绿 run 一条评论都没写。 */
        const stale = findRelayComment(cnb.run, cnb.slug, target.number);
        if (io.onDemand && stale === null) {
          const ensured = await ensureOnDemandLogs({
            ...cnb,
            dryRun: false,
            intervalMs: io.onDemand.intervalMs,
            log,
            maxMs: io.onDemand.maxMs,
            now: io.onDemand.now,
            pr: target.number,
            sleep: io.onDemand.sleep ?? (() => Promise.resolve()),
          });
          if (ensured.relay) {
            renderRelayLogs(
              ensured.relay.text,
              ensured.relay.meta,
              { dir: io.dir, log, windowMaxBytes: io.windowMaxBytes },
              renderHelpers(),
            );
            return CODE.GREEN;
          }
          log("[ship] 按需搬运没拿到日志 ⇒ 退回 GitHub 链路（快速回退留盘，缺的只是日志）");
        } else if (stale === null) {
          log("[ship] CNB 侧没有 GA 日志 relay 评论 ⇒ 退回 GitHub 链路（快速回退留盘）");
        } else {
          log("[ship] CNB 侧有 relay 评论但附件没读回 ⇒ 退回 GitHub 链路（不重复发起搬运）");
        }
      } catch (error) {
        log(`[ship] CNB 侧读回异常 ⇒ 退回 GitHub 链路（不改三态）：${String(error)}`);
      }
    }
  }
  const token = resolveGhToken(env);
  if (token === "") {
    log("[ship] 未设置令牌 ⇒ 跳过 GH 日志回读（GITHUB_MIRROR_TOKEN / GITHUB_TOKEN）");
    return CODE.GREEN;
  }
  if (!io.repo) {
    log("[ship] GH 日志回读：取不到仓库 slug ⇒ 跳过（缺的只是日志）");
    return CODE.GREEN;
  }
  if (io.dryRun) {
    log(
      `[ship] --dry-run：将回读 GH run（${target.kind === "run" ? `run:${String(target.id)}` : `pr:${String(target.number)}`}），一条网络都不发。`,
    );
    return CODE.GREEN;
  }
  const fetchImpl = io.fetchImpl ?? globalThis.fetch;
  const sleep = io.sleep ?? (() => Promise.resolve());
  /**
   * @param {number} ms 毫秒
   * @returns {Promise<void>} 等到点
   */
  const reqSleep = async (ms) => {
    await sleep(ms);
  };
  const reqIo = { fetchImpl, log, sleep: reqSleep, token };
  try {
    let run = null;
    if (target.kind === "run") {
      const res = await requestJson(reqIo, ghRunApiUrl(io.repo, target.id), "run");
      if (!res.ok) {
        noteReadFailure(log, "run", res);
        return CODE.GREEN;
      }
      run = isRecord(res.body) ? res.body : null;
      if (run === null) {
        log("[ship] GH 日志回读：run 回话不是对象 ⇒ 跳过（缺的只是日志）");
        return CODE.GREEN;
      }
    } else {
      const res = await requestJson(reqIo, workflowRunsUrl(io.repo), "runs 列表");
      if (!res.ok) {
        noteReadFailure(log, "runs 列表", res);
        return CODE.GREEN;
      }
      const runs = asList(isRecord(res.body) ? res.body.workflow_runs : null);
      run = selectRunForPr(runs, target.number);
      if (run === null) {
        log(
          `[ship] GH 日志回读：触发表里没有 PR #${String(target.number)} 的 run（最近 ${String(runs.length)} 条 repository_dispatch）—— 缺的只是日志`,
        );
        return CODE.GREEN;
      }
    }
    const runId = String(run.id ?? "?");
    const conclusion = String(run.conclusion ?? run.status ?? "?");
    const title = String(run.display_title ?? "");
    const url = String(run.html_url ?? ghRunHtmlUrl(io.repo, runId));
    log(
      `[ship] GH run #${runId}（conclusion=${conclusion}）${title === "" ? "" : `「${title}」`}：${url}`,
    );
    if (!RED_RUN_CONCLUSIONS.has(conclusion)) {
      log(`[ship] 该 run 不是红的 ⇒ 没有失败 job 要回读（conclusion=${conclusion}）。`);
      return CODE.GREEN;
    }
    if (run.id === undefined || run.id === null) {
      log("[ship] run 回话里没有 id ⇒ 跳过 job 日志（只回读 conclusion）");
      return CODE.GREEN;
    }
    const jobsRes = await requestJson(reqIo, runJobsUrl(io.repo, runId), "job 列表");
    if (!jobsRes.ok) {
      noteReadFailure(log, "job 列表", jobsRes);
      return CODE.GREEN;
    }
    const jobs = asList(isRecord(jobsRes.body) ? jobsRes.body.jobs : null);
    if (jobs.length === 0) {
      log("[ship] job 列表读到了但为空（0 个 job）—— 与「取不到」不是同一形");
      return CODE.GREEN;
    }
    const failed = jobs.filter(
      (job) =>
        isRecord(job) &&
        RED_RUN_CONCLUSIONS.has(String(job.conclusion)) &&
        job.conclusion !== "skipped",
    );
    if (failed.length === 0) {
      log(
        `[ship] 这条 run 的 ${String(jobs.length)} 个 job 里没有失败项（日志无对象）—— conclusion=${conclusion}`,
      );
      return CODE.GREEN;
    }
    const archive = [
      "# ship GH 失败日志回读（全量正文，已脱敏）",
      `# run ${runId} / conclusion=${conclusion} / ${url}`,
      `# 单 job 文件上限 ${String(JOB_LOG_FILE_MAX_BYTES / 1024 / 1024)} MB`,
    ];
    let archiveFiles = 0;
    let archiveBytes = 0;
    /** @type {Array<{name: string, kind: "content" | "environment" | "unknown"}>} */
    const failureReadings = [];
    for (const job of failed) {
      if (!isRecord(job)) {
        continue;
      }
      const jobName = String(job.name ?? "(未命名 job)");
      log(`[ship] ✗ job「${jobName}」（${String(job.conclusion)}）`);
      const failedSteps = asList(job.steps).filter(
        (step) => isRecord(step) && RED_RUN_CONCLUSIONS.has(String(step.conclusion)),
      );
      /** @type {string[]} */
      const stepNames = [];
      if (failedSteps.length === 0) {
        log("[ship]   失败 step：回话里没有失败的 steps 读数（只回读 job 结论）");
      }
      for (const step of failedSteps) {
        if (!isRecord(step)) {
          continue;
        }
        const stepName = String(step.name ?? "(未命名 step)");
        stepNames.push(stepName);
        log(
          `[ship]   失败 step #${String(step.number ?? "?")}「${stepName}」（${String(step.conclusion)}）`,
        );
      }
      const originNames = stepNames.length > 0 ? stepNames : [jobName];
      for (const name of originNames) {
        failureReadings.push({ kind: classifyFailureName(name), name });
      }
      if (job.id === undefined || job.id === null) {
        log(`[ship]   job「${jobName}」没有 id ⇒ 跳过日志（只回读 conclusion）`);
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- 逐个 job 串行取日志：并行会打乱屏幕顺序，也更容易撞 GitHub 限流
      const logRes = await requestText(
        reqIo,
        jobLogUrl(io.repo, String(job.id)),
        `job「${jobName}」日志`,
      );
      if (!logRes.ok) {
        noteReadFailure(log, `job「${jobName}」日志`, logRes);
        continue;
      }
      if (logRes.text.trim() === "") {
        log(`[ship]   job「${jobName}」日志取到了但为空（0 行）—— 与「取不到」不是同一形`);
        continue;
      }
      const clean = redactSecrets(logRes.text, token);
      const raw = extractFailureWindow(clean);
      if (raw.errors.length === 0) {
        log("[ship]   失败注解：没有 ##[error] 行（日志里没有注解）");
      } else {
        log(`[ship]   失败注解（共 ${String(raw.errors.length)} 条）：`);
        for (const line of raw.errors) {
          log(`[ship]     ${line}`);
        }
      }
      const win = shipFailureWindow(raw.lines, io.windowMaxBytes ?? SHIP_WINDOW_MAX_BYTES);
      for (const line of renderFailureWindow(`job「${jobName}」`, win)) {
        log(line);
      }
      const cut = truncateJobLog(clean, JOB_LOG_FILE_MAX_BYTES);
      archiveBytes += cut.bytes;
      archiveFiles += 1;
      archive.push(
        "",
        `== run ${runId} / job「${jobName}」（${String(job.conclusion)}）==`,
        cut.truncated
          ? `# 已截到 ${String(cut.shownLines)} 行 / 上限 ${String(JOB_LOG_FILE_MAX_BYTES)} 字节（原始 ${String(cut.totalLines)} 行 / ${String(cut.bytes)} 字节）`
          : `# ${String(cut.totalLines)} 行 / ${String(cut.bytes)} 字节`,
        cut.text,
      );
    }
    if (archiveFiles === 0) {
      log("[ship] 没有取到任何 job 日志正文 —— 不落盘（缺的只是日志）");
    } else {
      const absPath = writeGhLogsFile(archive.join("\n"), runId, io.dir ?? GH_LOGS_DIR);
      log(
        `[ship] 全量日志已落盘：${absPath}（${String(archiveFiles)} 份 job / ${String(archiveBytes)} 字节）`,
      );
      log(`[ship] 清理提示：删掉 ${path.dirname(absPath)} 即可（系统临时目录，不进仓库）`);
    }
    log(`[ship] 结论：${classifyFailureOrigin(failureReadings)}`);
    return CODE.GREEN;
  } catch (error) {
    /* 这一格只加读数：任何意外都折成一行脱敏读数，绝不改变调用方的退码。 */
    log(`[ship] GH 日志回读出现异常（不改三态）：${redactSecrets(String(error), token)}`);
    return CODE.GREEN;
  }
}

/**
 * auto 触发：ship 轮询读到 build 红时，按 PR 号做一次日志回读。
 *
 * 「blocked 里的失败项」也在这一格里：CNB 把 GA 判红折算成 build 红，下游被阻塞的
 * job 在同一批 `failed` 读数里出现，不另开第二个入口。
 *
 * `cnbIo` 透传给 `runGhLogs`（ISSUE #3437）：判红自动回读也优先走 CNB 站内。
 *
 * @param {Omit<Parameters<typeof runGhLogs>[0], "input"> & {number: number, buildState: string}} io 注入面
 * @returns {Promise<void>} 到点兑现（不参与退码）
 */
export async function runGhLogsOnRed(io) {
  if (io.buildState !== "red") {
    return;
  }
  await runGhLogs({ ...io, input: `pr:${String(io.number)}` });
}
