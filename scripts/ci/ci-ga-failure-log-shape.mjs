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
      runs.push({ command: String(m.groups?.["command"] ?? "").trim(), index, line: index + 1 });
    }
  });
  if (runs.length === 0) {
    return null;
  }
  const first = runs.at(0);
  if (!first) {
    return null;
  }
  const target = lastFailureEvidenceIndex(lines);
  let picked = first;
  for (const run of runs) {
    if (run.index <= target) {
      picked = run;
    }
  }
  return picked;
}

/**
 * 找最后一条失败证据所在行（0-based）：优先 `##[error]`，其次门禁 `[红]`，都没有则末行。
 *
 * @param {string[]} lines 归一后的日志行
 * @returns {number} 行下标（永不越界：空日志返回 -1）
 */
function lastFailureEvidenceIndex(lines) {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if ((lines[i] ?? "").includes("##[error]")) {
      return i;
    }
  }
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (/^\s*\[红\]/.test(lines[i] ?? "")) {
      return i;
    }
  }
  return lines.length > 0 ? lines.length - 1 : -1;
}

/**
 * 失败 step 输出段的 0-based 半开区间 `[start, end)` 与命令。
 *
 * 边界与 `gaFailureWindow` 共用这一份：step 头 `##[group]Run` 取最后一条失败证据之前最近
 * 的一条；起点跳过 `shell:` / `env:` 头（头部 `##[endgroup]` 之后），终点取证据之后的下一个
 * `##[group]`；无 `##[group]Run` 形状时返回 null（由调用方走各自的整份回退）。
 *
 * @param {string[]} lines 归一后的日志行
 * @returns {{start: number, end: number, command: string, runLine: number} | null}
 */
function stepWindowBounds(lines) {
  /** @type {number[]} */
  const groupStarts = [];
  /** @type {Array<{command: string, index: number, line: number}>} */
  const runs = [];
  lines.forEach((line, index) => {
    if (/^\s*##\[group\]/.test(line)) {
      groupStarts.push(index);
    }
    const m = /^\s*##\[group\]Run\s+(?<command>.+)$/.exec(line);
    if (m) {
      runs.push({ command: String(m.groups?.["command"] ?? "").trim(), index, line: index + 1 });
    }
  });
  if (runs.length === 0) {
    return null;
  }
  const target = lastFailureEvidenceIndex(lines);
  if (target === -1) {
    return null;
  }
  const first = runs.at(0);
  if (!first) {
    return null;
  }
  let picked = first;
  for (const run of runs) {
    if (run.index <= target) {
      picked = run;
    }
  }
  const stepStart = picked.index;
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
    return null;
  }
  while (start < end && !(lines[start] ?? "").trim()) {
    start += 1;
  }
  while (end > start && !(lines[end - 1] ?? "").trim()) {
    end -= 1;
  }
  if (start >= end) {
    return null;
  }
  return { command: picked.command, end, runLine: picked.line, start };
}

/**
 * 失败 step 在日志里的行区间（1-based 闭区间）。关键行提取只在这个区间里找证据，
 * 避免把前序构建 step（chunk 清单 / 文件树）里的噪声当成失败行。
 *
 * @param {string} text 日志正文
 * @returns {{startLine: number, endLine: number, command: string, runLine: number} | null}
 */
export function failedStepRange(text) {
  const lines = normalizeGaDisplayText(text).split("\n");
  const bounds = stepWindowBounds(lines);
  if (!bounds) {
    return null;
  }
  return {
    command: bounds.command,
    endLine: bounds.end,
    runLine: bounds.runLine,
    startLine: bounds.start + 1,
  };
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
  const bounds = stepWindowBounds(lines);
  if (!bounds) {
    return fallback;
  }
  return {
    errors: fallback.errors,
    lines: lines.slice(bounds.start, bounds.end),
    startLine: bounds.start + 1,
  };
}

/** Playwright list-reporter 的失败用例结果行（项目 / spec:line:col / 用例标题）。 */
const PLAYWRIGHT_RESULT_LINE =
  /^\s*[✘✗×]\s+(?:\d+\s+)?\[(?<project>[^\]]+)\]\s+›\s+(?<file>[\w./\\-]+\.(?:spec|test)\.[cm]?[jt]sx?):(?<line>\d+):(?<col>\d+)\s+›\s+(?<rest>.+?)\s*$/u;

/** Playwright 结果行尾部的重试标记与耗时（两者可连续出现）。 */
const PLAYWRIGHT_TRAILING = /\s*\((?:retry #\d+|\d+(?:\.\d+)?m?s)\)\s*$/u;

/**
 * 解析一行 Playwright 失败用例结果；不是这种行返回 null。
 *
 * @param {string} text 一行日志
 * @param {number} lineNo 原日志行号（1-based）
 * @returns {{lineNo: number, file: string, specLine: string, col: string, title: string,
 *   raw: string} | null}
 */
function parsePlaywrightFailure(text, lineNo) {
  const raw = text.trimEnd();
  const match = PLAYWRIGHT_RESULT_LINE.exec(raw);
  if (!match?.groups) {
    return null;
  }
  /* 显式按 `Record<string, string | undefined>` 读命名捕获组：tsconfig 的
   * `noUncheckedIndexedAccess` 下组值可能是 undefined，而正则本体已保证必填组命中。 */
  const groups = /** @type {Record<string, string | undefined>} */ (match.groups);
  let title = String(groups["rest"] ?? "").trim();
  let previous = "";
  while (title !== previous) {
    previous = title;
    title = title.replace(PLAYWRIGHT_TRAILING, "").trim();
  }
  return {
    col: String(groups["col"] ?? ""),
    file: String(groups["file"] ?? ""),
    lineNo,
    raw,
    specLine: String(groups["line"] ?? ""),
    title,
  };
}

/**
 * 从归一后的日志行里汇总 Playwright 失败用例：尝试次数（含重试）、去重用例数、
 * 逐 spec 计数与最先出现的几条样例。
 *
 * @param {string[]} lines 归一后的日志行
 * @param {number} start 0-based 起点（含）
 * @param {number} end 0-based 终点（不含）
 * @param {number} [maxSamples] 样例上限
 * @returns {{attempts: number, unique: number, specs: Array<{file: string, count: number}>,
 *   samples: Array<{lineNo: number, file: string, specLine: string, col: string,
 *   title: string, raw: string}>}}
 */
function playwrightFailureReadoutFromLines(lines, start, end, maxSamples = 3) {
  let attempts = 0;
  const seen = new Set();
  const unique = [];
  /** @type {Map<string, number>} */
  const specCounts = new Map();
  for (let i = start; i < end; i += 1) {
    const item = parsePlaywrightFailure(lines[i] ?? "", i + 1);
    if (!item) {
      continue;
    }
    attempts += 1;
    const key = `${item.file}:${item.specLine}:${item.col}|${item.title}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(item);
    specCounts.set(item.file, (specCounts.get(item.file) ?? 0) + 1);
  }
  const specs = [...specCounts.entries()]
    .map(([file, count]) => ({ count, file }))
    .sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
  return { attempts, samples: unique.slice(0, maxSamples), specs, unique: unique.length };
}

/**
 * 汇总日志里的 Playwright 失败用例（只在失败 step 的输出段里找）。
 *
 * @param {string} text 已脱敏/已归一的日志正文
 * @param {number} [maxSamples] 样例行数
 * @returns {ReturnType<typeof playwrightFailureReadoutFromLines>} 读数
 */
export function playwrightFailureReadout(text, maxSamples = 3) {
  const lines = normalizeGaDisplayText(text).split("\n");
  const bounds = stepWindowBounds(lines);
  return playwrightFailureReadoutFromLines(
    lines,
    bounds?.start ?? 0,
    bounds?.end ?? lines.length,
    maxSamples,
  );
}

/**
 * 取「红的原因」的直接日志原话（不代判根因）：优先非通用的 `##[error]`（如 step 超时），
 * 其次门禁 `[红]` 结论，再次断言 `Error:` 行，最后才用失败用例计数兜底。
 *
 * @param {string} text 已脱敏/已归一的日志正文
 * @returns {{kind: "timeout"|"error"|"gate"|"assertion"|"tests", text: string,
 *   line: number | null, synthesized?: boolean} | null} 找不到可读证据时 null
 */
export function failureReasonReadout(text) {
  const lines = normalizeGaDisplayText(text).split("\n");
  const bounds = stepWindowBounds(lines);
  const start = bounds?.start ?? 0;
  const end = bounds?.end ?? lines.length;
  /** @type {ReturnType<typeof failureReasonReadout>} */
  let found = null;
  for (let i = start; i < end; i += 1) {
    const raw = lines[i] ?? "";
    if (!raw.includes("##[error]")) {
      continue;
    }
    const body = raw.split("##[error]").slice(1).join("##[error]").trim();
    if (body === "" || /^Process completed with exit code\b/i.test(body)) {
      continue;
    }
    found = {
      kind: /timed out|timeout/i.test(body) ? "timeout" : "error",
      line: i + 1,
      text: body,
    };
  }
  if (found) {
    return found;
  }
  for (let i = start; i < end; i += 1) {
    const line = (lines[i] ?? "").trim();
    if (/^\s*\[红\]/.test(line)) {
      found = { kind: "gate", line: i + 1, text: line };
    }
  }
  if (found) {
    return found;
  }
  for (let i = start; i < end; i += 1) {
    const line = (lines[i] ?? "").trim();
    if (/^(?:[A-Za-z]+Error|Error):\s+\S/.test(line)) {
      found = { kind: "assertion", line: i + 1, text: line };
    }
  }
  if (found) {
    return found;
  }
  const tests = playwrightFailureReadoutFromLines(lines, start, end);
  if (tests.unique > 0) {
    return {
      kind: "tests",
      line: tests.samples[0]?.lineNo ?? null,
      synthesized: true,
      text: `Playwright 有 ${String(tests.unique)} 条用例失败（${String(tests.attempts)} 行含重试，涉及 ${String(tests.specs.length)} 个 spec）`,
    };
  }
  return null;
}

/**
 * 把失败用例读数排成一句摘要（供首格与失败日志节共用，不另写第二份措辞）。
 *
 * @param {{attempts: number, unique: number, specs: Array<{file: string, count: number}>} | null | undefined} testFailures 读数
 * @returns {string} 没有失败用例时返回空串
 */
export function formatTestFailureSummary(testFailures) {
  if (!testFailures || testFailures.unique <= 0) {
    return "";
  }
  const top = testFailures.specs.at(0);
  const topText = top ? ` · 最多 \`${top.file}\`（${String(top.count)} 条）` : "";
  return (
    `${String(testFailures.unique)} 条不重复（${String(testFailures.attempts)} 行含重试）` +
    ` · 涉及 ${String(testFailures.specs.length)} 个 spec${topText}`
  );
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
 * 关键行里的弱证据形状：构建日志的裸文件清单与 chunk 体积行（会被通用证据匹配器误认）。
 * 只影响每日档关键行摘录，不改共享摘要解析器（PR 侧那套仍要认门禁证据行）。
 *
 * @param {string} text 一行日志
 * @returns {boolean} true ⇒ 不作为关键行
 */
function isWeakKeyLine(text) {
  return (
    /^\s*(?:⇄\s+)?\.\/[\w./\\-]+\.(?:ts|tsx|mjs|cjs|js|jsx|json|rs|py|ps1|md|yml|yaml)\s*$/u.test(
      text,
    ) || /^\s*·\s*\S+\.js（gzip\s+[^）]+）\s*$/u.test(text)
  );
}

/**
 * 抽关键行并保留原日志行号。判据**复用 PR 档的 `stageLogExcerpt`**（锚点优先、
 * 噪声降级），并开启断言族强形态（`Error:` / `Expected:` / `Received:` /
 * `expect(received)` / Playwright `1) …` 块头 / `at file:line`）。GA 自己的 `[红]`
 * 结论与 `##[error]` 注解会补进清单，通用注解不把其他真实错误行挤掉；git 分支输出、
 * 源码里的 `error` 字样不再命中。
 *
 * **证据只从失败 step 的输出段里取**（`failedStepRange`），不再扫整份日志 —— 前序构建
 * step 的文件清单 / chunk 体积行不会被误认；Playwright 的 `✘` 失败结果按形状聚合，
 * 只取最先出现的不重复用例做样例（其余由失败用例摘要说明，避免重试行刷屏）。
 *
 * **从日志尾向前取**：失败块与最终断言通常在日志尾部，尾部优先能保证名额先给真正
 * 红的那一块；文本去重后保留最靠后的同一行（重试块里的重复断言只留一份），最后按
 * 行号升序排回阅读顺序。失败用例样例仍优先入选（不被尾部其他锚点挤出名额）。
 *
 * @param {string} text 已脱敏/已归一的日志正文
 * @param {number} [limit] 最多几条
 * @returns {{lines: Array<{line: number, text: string}>, demoted: number, anchored: boolean}} 读数
 */
export function keyLineReadout(text, limit = MAX_KEY_LINES) {
  const normalized = normalizeGaDisplayText(text);
  const lines = normalized.split("\n");
  const bounds = stepWindowBounds(lines);
  const startLine = bounds ? bounds.start + 1 : 1;
  const endLine = bounds ? bounds.end : lines.length;
  const excerpt = stageLogExcerpt(normalized, {
    includeAssertionAnchors: true,
    maxFailureLines: Number.MAX_SAFE_INTEGER,
  });
  /** @type {Map<number, {line: number, text: string}>} */
  const byLine = new Map();
  for (const item of excerpt.failure) {
    if (item.line < startLine || item.line > endLine) {
      continue;
    }
    if (isWeakKeyLine(item.text) || parsePlaywrightFailure(item.text, item.line)) {
      continue;
    }
    byLine.set(item.line, { line: item.line, text: keyLineText(item.text) });
  }
  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    if (lineNo < startLine || lineNo > endLine) {
      return;
    }
    const line = raw.trimEnd();
    if (line.includes("##[error]")) {
      byLine.set(lineNo, { line: lineNo, text: keyLineText(line) });
    }
    if (/^\s*\[红\]/.test(line)) {
      byLine.set(lineNo, { line: lineNo, text: keyLineText(line) });
      const next = lines[index + 1] ?? "";
      if (lineNo + 1 <= endLine && next.trim() !== "" && !/^\s*##\[/.test(next)) {
        byLine.set(lineNo + 1, { line: lineNo + 1, text: keyLineText(next) });
      }
    }
  });
  const playwright = playwrightFailureReadoutFromLines(lines, startLine - 1, endLine);
  /** @type {Set<number>} */
  const priorityLines = new Set();
  for (const sample of playwright.samples) {
    priorityLines.add(sample.lineNo);
    byLine.set(sample.lineNo, { line: sample.lineNo, text: keyLineText(sample.raw) });
  }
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
  const ordered = [
    ...candidates.filter((item) => priorityLines.has(item.line)),
    ...candidates.filter((item) => !priorityLines.has(item.line)),
  ];
  /** @type {Array<{line: number, text: string}>} */
  const selected = [];
  let bytes = 0;
  for (const item of ordered) {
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
 * 从日志里取正文首格要用的 30 秒简报：失败 step 命令 + 日志原话的失败原因 +
 * Playwright 失败用例摘要 + 尾部块的关键行前几条。
 * 先按全局上限拿到去重后的完整清单（按行号升序），再取前 `limit` 条 ——
 * 这样 Playwright 尾部断言块会同时给出 `Error:` / `Expected:` / `Received:`，而不是只看
 * 最后三行（`at …` 与 `Process completed`）。
 *
 * @param {string} text 已脱敏/已归一的日志正文
 * @param {number} [limit] 关键行最多几条
 * @returns {{step: string | null, reason: ReturnType<typeof failureReasonReadout>,
 *   testFailures: ReturnType<typeof playwrightFailureReadout> | null,
 *   keyLines: string[], unavailable?: boolean}} 简报读数
 */
export function failureBrief(text, limit = 5) {
  const step = failedStepFromLog(text);
  const keyLines = keyLineReadout(text)
    .lines.slice(0, limit)
    .map((item) => `L${String(item.line)} ${item.text}`);
  const reason = failureReasonReadout(text);
  const tests = playwrightFailureReadout(text);
  return {
    keyLines,
    reason,
    step: step ? `Run ${step.command}` : null,
    testFailures: tests.unique > 0 ? tests : null,
  };
}

/**
 * 用足够的反引号包住日志行：行内本身带反引号（如 `nextConfig.cacheComponents`）也不会破版。
 *
 * @param {string} text 单行文本
 * @returns {string} Markdown 行内代码
 */
export function markdownInlineCode(text) {
  const longestRun = Array.from(text.matchAll(/`+/g), (m) => m[0].length).reduce(
    (max, length) => Math.max(max, length),
    0,
  );
  const fence = "`".repeat(longestRun + 1);
  const pad = longestRun > 0 ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

/**
 * 把简报读数排成正文首格的几条 bullet（step / 失败原因 / 失败用例 / 关键行；取不到或
 * 未命中各有明示）。
 *
 * @param {{step: string | null, reason?: {text: string} | null,
 *   testFailures?: {attempts: number, unique: number,
 *   specs: Array<{file: string, count: number}>} | null,
 *   keyLines: string[], unavailable?: boolean}} brief 简报读数
 * @returns {string[]} Markdown 行
 */
export function formatBriefLines(brief) {
  /** @type {string[]} */
  const lines = [];
  if (brief.step) {
    lines.push(`- 失败 step：\`${brief.step}\``);
  }
  if (brief.reason?.text) {
    lines.push(`- 失败原因（日志原话）：${markdownInlineCode(brief.reason.text)}`);
  }
  const testSummary = formatTestFailureSummary(brief.testFailures);
  if (testSummary !== "") {
    lines.push(`- 失败用例：${testSummary}`);
  }
  if (brief.unavailable) {
    lines.push("- 关键行：日志未取到，见下方「失败日志」读数与手工出口。");
  } else if (brief.keyLines.length > 0) {
    lines.push(`- 关键行（按行号排列，共 ${String(brief.keyLines.length)} 条）：`);
    for (const line of brief.keyLines) {
      lines.push(`  - ${markdownInlineCode(line)}`);
    }
  } else {
    lines.push("- 关键行：未自动识别到明显错误行，见下方失败窗口尾部 / 完整日志。");
  }
  return lines;
}
