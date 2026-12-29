/**
 * `ci-ga-failure-step.mjs` —— GA 失败日志的步骤 / 窗口形状层：时间戳与 ANSI 归一、失败 step 定位、
 * 多行 shell 命令取实际命令、失败窗口收口。纯函数、零 IO，由 `ci-ga-failure-log-shape.mjs`
 * import 并 re-export；step / 关键行剥离前序 step 噪声都靠这一份边界。
 */
import { extractFailureWindow } from "./ci-github-verdict-logs.mjs";
import { stripAnsi } from "./ci-ansi.mjs";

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

/** 多行 shell 脚本的首行若是控制流（if/for/...），`##[group]Run` 只能给出半截命令。 */
const SHELL_CONTROL_HEADER = /^(?:if|for|while|until|case|switch|function|try)\b/u;

/** 多行脚本里代表实际动作的命令行（取第一条）：把 `Run if (...) {` 还原成可读命令。 */
const SHELL_COMMAND_LINE =
  /^\s*(?:pnpm|npm|npx|node|yarn|bun|cargo|gh|git|make|python3?|bash|pwsh|powershell|mkdir|rm|cp|mv|tar)\b/u;

/** 多行脚本自身的控制流词：命中了不算「代表命令」。 */
const SHELL_CONTROL_LINE =
  /^(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|function|try|\{|\})\b/u;

/**
 * 从 `##[group]Run` 头及其后的脚本片段里取一条可读命令。
 * 单行命令原样返回；多行脚本且首行是控制流时，向后找第一条实际命令（如 `pnpm tauri build`），
 * 找不到则回落首行 —— 不猜命令，只换掉 `Run if (...) {` 这种半截头。
 *
 * @param {string[]} lines 归一后的日志行
 * @param {number} index `##[group]Run` 所在行下标
 * @param {string} firstLine 头行里的命令首行
 * @returns {string} 展示用命令
 */
function stepCommandAt(lines, index, firstLine) {
  if (!SHELL_CONTROL_HEADER.test(firstLine)) {
    return firstLine;
  }
  const block = lines.slice(index + 1).map((line) => line.trim());
  const stop = block.findIndex((line) => /^(?:shell:|env:|##\[)/.test(line));
  const scope = stop === -1 ? block : block.slice(0, stop);
  return (
    scope.find(
      (line) =>
        line !== "" &&
        line !== firstLine &&
        !SHELL_CONTROL_LINE.test(line) &&
        SHELL_COMMAND_LINE.test(line),
    ) ?? firstLine
  );
}

/**
 * 收集日志里的 `##[group]Run` 头（命令 + 原日志行号）。
 *
 * @param {string[]} lines 归一后的日志行
 * @returns {Array<{command: string, index: number, line: number}>}
 */
function collectRuns(lines) {
  /** @type {Array<{command: string, index: number, line: number}>} */
  const runs = [];
  lines.forEach((line, index) => {
    const m = /^\s*##\[group\]Run\s+(?<command>.+)$/.exec(line);
    if (m) {
      const header = String(m.groups?.["command"] ?? "").trim();
      runs.push({ command: stepCommandAt(lines, index, header), index, line: index + 1 });
    }
  });
  return runs;
}

/**
 * 取最后一条失败证据之前最近的一条 Run 头，并带回证据行下标。
 *
 * @param {string[]} lines 归一后的日志行
 * @returns {{picked: {command: string, index: number, line: number}, target: number} | null}
 */
function pickFailedRun(lines) {
  const runs = collectRuns(lines);
  const target = lastFailureEvidenceIndex(lines);
  if (runs.length === 0 || target === -1) {
    return null;
  }
  const picked = runs.filter((run) => run.index <= target).at(-1) ?? runs.at(0);
  return picked ? { picked, target } : null;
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
  return pickFailedRun(lines)?.picked ?? null;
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
export function stepWindowBounds(lines) {
  /** @type {number[]} */
  const groupStarts = [];
  lines.forEach((line, index) => {
    if (/^\s*##\[group\]/.test(line)) {
      groupStarts.push(index);
    }
  });
  const result = pickFailedRun(lines);
  if (!result) {
    return null;
  }
  const { picked, target } = result;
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
