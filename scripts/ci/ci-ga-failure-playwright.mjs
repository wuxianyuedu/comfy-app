/**
 * `ci-ga-failure-playwright.mjs` —— GA 失败日志里的 Playwright 失败用例结果解析与汇总。
 *
 * 从 `ci-ga-failure-log-shape.mjs` 按职责拆出（守住 `max-lines` 400 行的硬口径）：
 * 只吃归一后的日志行数组，零 IO、零其他依赖，供形状层聚合失败用例摘要与关键行样例。
 */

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
export function parsePlaywrightFailure(text, lineNo) {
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
export function playwrightFailureReadoutFromLines(lines, start, end, maxSamples = 3) {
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
