/**
 * `ci-ga-failure-log-shape.mjs` —— GA 失败日志的「形状」层：失败 step 定位、失败窗口收口、
 * 关键行摘录。纯函数、零 IO，供 `ci-ga-failure-logs.mjs` 的正文渲染调用。
 *
 * 关键行判据复用 PR 档 `stageLogExcerpt()`（`ci-build-print.mjs`），不另立第二套；
 * 这里只补 GA 日志特有的边界：时间戳前缀、`##[group]Run …` 的 step 边界、门禁 `[红]` 结论。
 */
import { stageLogExcerpt } from "./ci-build-print.mjs";
import {
  failedStepFromLog,
  normalizeGaDisplayText,
  stepWindowBounds,
} from "./ci-ga-failure-step.mjs";
import {
  parsePlaywrightFailure,
  playwrightFailureReadoutFromLines,
} from "./ci-ga-failure-playwright.mjs";

export {
  failedStepFromLog,
  failedStepRange,
  gaFailureWindow,
  normalizeGaDisplayText,
} from "./ci-ga-failure-step.mjs";

/** 单行显示上限：超长行截短并标出（行号不变）。 */
export const MAX_LINE_CHARS = 4000;

/** 关键行最多贴几条：只给定位线索，不把窗口再抄一遍。 */
export const MAX_KEY_LINES = 12;

/** 关键行总字节上限，避免超长堆栈把正文预算挤爆。 */
export const KEY_LINES_BUDGET = 2 * 1024;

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

/** 通用 `##[error]Process completed with exit code N.` 之前可认作脚本失败诊断的文本。 */
const FAILURE_MESSAGE_HINT =
  /找不到|未找到|不存在|缺失|缺少|失败|错误|无法|不写|非法|不合法|拒绝|超时|未通过|不一致|不允许|读不到|回读不到|failed|failure|error|missing|invalid|not found|timeout/iu;

/** 运行器收尾噪声：这些行不是脚本打印的失败诊断。 */
const RUNNER_TAIL_NOISE =
  /^(?:Post job cleanup\.?|Cache up-to-date\.?|Pruning is unnecessary\.?|Cleaning up orphan processes\.?|Adding repository directory|Temporarily overriding HOME=|Removing .*|\[command\])/iu;

/**
 * 一行像不像脚本打印的失败原因（只在只有通用 exit code 注解时兜底）。
 *
 * @param {string} line 一行日志
 * @returns {boolean} true ⇒ 可当作诊断原话
 */
function looksLikeFailureMessage(line) {
  const text = line.trim();
  if (text === "" || text.startsWith("##[") || RUNNER_TAIL_NOISE.test(text)) {
    return false;
  }
  return FAILURE_MESSAGE_HINT.test(text);
}

/**
 * 取「红的原因」的直接日志原话（不代判根因）：优先非通用的 `##[error]`（如 step 超时），
 * 其次门禁 `[红]` 结论，再次断言 `Error:` 行，再失败用例计数 / 通用退出码前最近的
 * 脚本诊断行兜底。
 *
 * @param {string} text 已脱敏/已归一的日志正文
 * @returns {{kind: "timeout"|"error"|"gate"|"assertion"|"tests"|"diagnostic", text: string,
 *   line: number | null, synthesized?: boolean} | null} 找不到可读证据时 null
 */
export function failureReasonReadout(text) {
  const lines = normalizeGaDisplayText(text).split("\n");
  const bounds = stepWindowBounds(lines);
  const start = bounds?.start ?? 0;
  const end = bounds?.end ?? lines.length;
  /** @type {ReturnType<typeof failureReasonReadout>} */
  let found = null;
  let genericErrorLine = -1;
  for (let i = start; i < end; i += 1) {
    const raw = lines[i] ?? "";
    if (!raw.includes("##[error]")) {
      continue;
    }
    const body = raw.split("##[error]").slice(1).join("##[error]").trim();
    if (body === "") {
      continue;
    }
    if (/^Process completed with exit code\b/i.test(body)) {
      genericErrorLine = i;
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
  if (genericErrorLine !== -1) {
    let checked = 0;
    for (let i = genericErrorLine - 1; i >= start && checked < 15; i -= 1) {
      const line = (lines[i] ?? "").trim();
      if (line === "" || line.startsWith("##[") || RUNNER_TAIL_NOISE.test(line)) {
        continue;
      }
      checked += 1;
      if (looksLikeFailureMessage(line)) {
        return { kind: "diagnostic", line: i + 1, text: line };
      }
    }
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
  const reasonReadout = failureReasonReadout(normalized);
  if (
    reasonReadout?.line !== null &&
    reasonReadout?.line !== undefined &&
    reasonReadout.line >= startLine &&
    reasonReadout.line <= endLine
  ) {
    priorityLines.add(reasonReadout.line);
    byLine.set(reasonReadout.line, {
      line: reasonReadout.line,
      text: keyLineText(lines[reasonReadout.line - 1] ?? reasonReadout.text),
    });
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
