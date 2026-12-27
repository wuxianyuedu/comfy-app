/**
 * `ci-ga-failure-log-shape.mjs` —— GA 失败日志的「形状」层：失败 step 定位、失败窗口收口、
 * 关键行摘录。纯函数、零 IO，供 `ci-ga-failure-logs.mjs` 的正文渲染调用。
 *
 * 关键行判据复用 PR 档 `stageLogExcerpt()`（`ci-build-print.mjs`），不另立第二套；
 * 这里只补 GA 日志特有的边界：时间戳前缀、`##[group]Run …` 的 step 边界、门禁 `[红]` 结论。
 */
import { extractFailureWindow } from "./ci-github-verdict-logs.mjs";
import { stageLogExcerpt } from "./ci-build-print.mjs";
import { stripAnsi } from "./ci-ansi.mjs";

/** 单行显示上限：超长行截短并标出（行号不变）。 */
export const MAX_LINE_CHARS = 4000;

/** 关键行最多贴几条：只给定位线索，不把窗口再抄一遍。 */
export const MAX_KEY_LINES = 12;

/** 关键行总字节上限，避免超长堆栈把正文预算挤爆。 */
export const KEY_LINES_BUDGET = 2 * 1024;

/** GA 日志每行前的 Actions 时间戳前缀（显示时剥掉，行号不变）。 */
const GA_TIMESTAMP_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/;

/**
 * 把 GA 日志正文归一成可直接读的显示文本：去 ANSI、去时间戳前缀、统一换行。
 * **保持行数不变** —— 关键行与失败窗口的行号都要能对回原日志。
 *
 * @param {string} text 日志正文
 * @returns {string} 归一后的正文
 */
export function normalizeGaDisplayText(text) {
  return stripAnsi(text)
    .split("\n")
    .map((line) => line.replace(GA_TIMESTAMP_PREFIX, ""))
    .join("\n");
}

/**
 * 找出失败 step 的 `##[group]Run …` 头（命令 + 原日志行号）。
 *
 * GA 的 verbose 日志把每个 step 的命令写在 `##[group]Run <命令>` 里；失败注解
 * `##[error]`（或门禁自己的 `[红]`）落在它之后。取**最后一条失败证据之前最近的 Run 头**
 * 才对准真正失败的那一步 —— 日志里更早的 step 也可能带 `##[group]Run`。
 *
 * @param {string} text 日志正文
 * @returns {{line: number, index: number, command: string} | null} 找不到时 null
 */
export function failedStepFromLog(text) {
  const lines = normalizeGaDisplayText(text).split("\n");
  /** @type {Array<{line: number, index: number, command: string}>} */
  const runs = [];
  lines.forEach((line, index) => {
    const m = /^\s*##\[group\]Run\s+(?<command>.+)$/.exec(line);
    if (m) {
      runs.push({ command: String(m.groups?.command ?? "").trim(), index, line: index + 1 });
    }
  });
  if (runs.length === 0) {
    return null;
  }
  let target = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if ((lines[i] ?? "").includes("##[error]")) {
      target = i;
      break;
    }
  }
  if (target === -1) {
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (/^\s*\[红\]/.test(lines[i] ?? "")) {
        target = i;
        break;
      }
    }
  }
  if (target === -1) {
    target = lines.length - 1;
  }
  let picked = runs[0] ?? null;
  for (const run of runs) {
    if (run.index <= target) {
      picked = run;
    }
  }
  return picked;
}

/**
 * 失败窗口对准「失败 step 的真实输出段」。
 *
 * `extractFailureWindow` 把 `##[group]` 到 `##[endgroup]` 整块当窗口；GA verbose 日志里
 * 这个 group 往往只是 step 的 `shell:` / `env:` 头（紧接着 `##[endgroup]`，随后才是输出），
 * 于是窗口会带上一屏环境变量与下一步的 `##[group]Run …`。这里在它的读数上做**边界收口**：
 * 起点取该 step 头之后的真实输出（头部 `##[endgroup]` 之后、或传统整块 group 的组头），
 * 终点取失败证据之后的下一 `##[group]`（或末尾）。没有 group 形状时沿用原窗口。
 *
 * @param {string} text 日志正文
 * @returns {{errors: string[], lines: string[], startLine: number}} 收口后的窗口
 */
export function gaFailureWindow(text) {
  const normalized = normalizeGaDisplayText(text);
  const lines = normalized.split("\n");
  const fallback = extractFailureWindow(normalized);
  /** @type {number[]} */
  const groupStarts = [];
  /** @type {number[]} */
  const runStarts = [];
  lines.forEach((line, index) => {
    if (/^\s*##\[group\]/.test(line)) {
      groupStarts.push(index);
    }
    if (/^\s*##\[group\]Run\s+/.test(line)) {
      runStarts.push(index);
    }
  });
  if (runStarts.length === 0) {
    return fallback;
  }
  let target = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if ((lines[i] ?? "").includes("##[error]")) {
      target = i;
      break;
    }
  }
  if (target === -1) {
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (/^\s*\[红\]/.test(lines[i] ?? "")) {
        target = i;
        break;
      }
    }
  }
  if (target === -1) {
    target = lines.length - 1;
  }
  let stepStart = runStarts[0] ?? 0;
  for (const index of runStarts) {
    if (index <= target) {
      stepStart = index;
    }
  }
  const endBoundary = groupStarts.find((index) => index > target) ?? lines.length;
  const headerEnd = lines.findIndex(
    (line, index) => index > stepStart && index < target && line.includes("##[endgroup]"),
  );
  let start = stepStart;
  let end = endBoundary;
  if (headerEnd === -1) {
    const close = lines.findIndex(
      (line, index) => index > target && index < endBoundary && line.includes("##[endgroup]"),
    );
    if (close !== -1) {
      end = close + 1;
    }
  } else {
    start = headerEnd + 1;
  }
  if (start >= end) {
    return fallback;
  }
  while (start < end && !(lines[start] ?? "").trim()) {
    start += 1;
  }
  while (end > start && !(lines[end - 1] ?? "").trim()) {
    end -= 1;
  }
  return { errors: fallback.errors, lines: lines.slice(start, end), startLine: start + 1 };
}

/**
 * 关键行的原文形态：超长行截短并标出（行号仍对原日志）。
 *
 * @param {string} line 一行原文
 * @returns {string} 可贴的文本
 */
function keyLineText(line) {
  const text = line.trimEnd();
  return text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)}…（本行已截短）` : text;
}

/**
 * 抽关键行并保留原日志行号。判据**复用 PR 档的 `stageLogExcerpt`**（锚点优先、
 * 噪声降级），并开启断言族强形态（`Error:` / `Expected:` / `Received:` /
 * `expect(received)` / Playwright `1) …` 块头 / `at file:line`）。GA 自己的 `[红]`
 * 结论与 `##[error]` 注解会补进清单，通用注解不把其他真实错误行挤掉；git 分支输出、
 * 源码里的 `error` 字样不再命中。
 *
 * **从日志尾向前取**：失败块与最终断言通常在日志尾部，尾部优先能保证名额先给真正
 * 红的那一块；文本去重后保留最靠后的同一行（重试块里的重复断言只留一份），最后按
 * 行号升序排回阅读顺序。
 *
 * @param {string} text 已脱敏/已归一的日志正文
 * @param {number} [limit] 最多几条
 * @returns {{lines: Array<{line: number, text: string}>, demoted: number, anchored: boolean}} 读数
 */
export function keyLineReadout(text, limit = MAX_KEY_LINES) {
  const normalized = normalizeGaDisplayText(text);
  const lines = normalized.split("\n");
  const excerpt = stageLogExcerpt(normalized, {
    includeAssertionAnchors: true,
    maxFailureLines: Number.MAX_SAFE_INTEGER,
  });
  /** @type {Map<number, {line: number, text: string}>} */
  const byLine = new Map();
  for (const item of excerpt.failure) {
    byLine.set(item.line, { line: item.line, text: keyLineText(item.text) });
  }
  lines.forEach((raw, index) => {
    const line = raw.trimEnd();
    if (line.includes("##[error]")) {
      byLine.set(index + 1, { line: index + 1, text: keyLineText(line) });
    }
    if (/^\s*\[红\]/.test(line)) {
      byLine.set(index + 1, { line: index + 1, text: keyLineText(line) });
      const next = lines[index + 1] ?? "";
      if (next.trim() !== "" && !/^\s*##\[/.test(next)) {
        byLine.set(index + 2, { line: index + 2, text: keyLineText(next) });
      }
    }
  });
  /** @type {Set<string>} */
  const seen = new Set();
  const candidates = [...byLine.values()]
    .sort((a, b) => b.line - a.line)
    .filter((item) => {
      const signature = item.text.trim();
      if (signature === "" || seen.has(signature)) {
        return false;
      }
      seen.add(signature);
      return true;
    });
  /** @type {Array<{line: number, text: string}>} */
  const selected = [];
  let bytes = 0;
  for (const item of candidates) {
    if (selected.length >= limit) {
      break;
    }
    const formatted = `L${String(item.line)} ${item.text}`;
    const cost = Buffer.byteLength(formatted, "utf8") + 1;
    if (bytes + cost > KEY_LINES_BUDGET) {
      continue;
    }
    selected.push(item);
    bytes += cost;
  }
  const kept = selected.sort((a, b) => a.line - b.line);
  return { anchored: excerpt.anchored, demoted: excerpt.demoted, lines: kept };
}

/**
 * 从日志里抽出“疑似关键行”（带原日志行号，去重、限条数/字节）。
 *
 * @param {string} text 已脱敏/已归一的日志正文
 * @param {number} [limit] 最多几条
 * @returns {string[]} 形如 `L88 [红] …`
 */
export function extractKeyLines(text, limit = MAX_KEY_LINES) {
  return keyLineReadout(text, limit).lines.map((item) => `L${String(item.line)} ${item.text}`);
}

/**
 * 从日志里取正文首格要用的 30 秒简报：失败 step 命令 + 尾部块的关键行前几条。
 * 先按全局上限拿到尾部去重后的完整清单（按行号升序），再取前 `limit` 条 ——
 * 这样 Playwright 尾部断言块会同时给出 `Error:` / `Expected:` / `Received:`，而不是只看
 * 最后三行（`at …` 与 `Process completed`）。
 *
 * @param {string} text 已脱敏/已归一的日志正文
 * @param {number} [limit] 关键行最多几条
 * @returns {{step: string | null, keyLines: string[], unavailable?: boolean}} 简报读数
 */
export function failureBrief(text, limit = 5) {
  const step = failedStepFromLog(text);
  const keyLines = keyLineReadout(text)
    .lines.slice(0, limit)
    .map((item) => `L${String(item.line)} ${item.text}`);
  return { keyLines, step: step ? `Run ${step.command}` : null };
}

/**
 * 用足够的反引号包住日志行：行内本身带反引号（如 `nextConfig.cacheComponents`）也不会破版。
 *
 * @param {string} text 单行文本
 * @returns {string} Markdown 行内代码
 */
function markdownInlineCode(text) {
  const longestRun = Array.from(text.matchAll(/`+/g), (m) => m[0].length).reduce(
    (max, length) => Math.max(max, length),
    0,
  );
  const fence = "`".repeat(longestRun + 1);
  const pad = longestRun > 0 ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/**
 * 把简报读数排成正文首格的几条 bullet（step + 关键行；取不到 / 未命中各有明示）。
 *
 * @param {{step: string | null, keyLines: string[], unavailable?: boolean}} brief 简报读数
 * @returns {string[]} Markdown 行
 */
export function formatBriefLines(brief) {
  /** @type {string[]} */
  const lines = [];
  if (brief.step) {
    lines.push(`- 失败 step：\`${brief.step}\``);
  }
  if (brief.unavailable) {
    lines.push("- 关键行：日志未取到，见下方「失败日志」读数与手工出口。");
  } else if (brief.keyLines.length > 0) {
    lines.push(`- 关键行（从日志尾部取前 ${String(brief.keyLines.length)} 条）：`);
    for (const line of brief.keyLines) {
      lines.push(`  - ${markdownInlineCode(line)}`);
    }
  } else {
    lines.push("- 关键行：未自动识别到明显错误行，见下方失败窗口尾部 / 完整日志。");
  }
  return lines;
}
