/**
 * ts-nocheck-ledger-policy.cjs —— `@ts-nocheck` 台账的纯读取/判决共享件（被
 * check-ts-nocheck-ledger.cjs 调用并重导出给用例；自己不判成败）。
 */
const MIN_REASON_CHARS = 12;

/** 占位词表：说的是「这件事还没有答案」，不是「凭什么不进类型面」。 */
const PLACEHOLDER_REASONS = new Set([
  "历史遗留",
  "暂不处理",
  "待补充",
  "以后再说",
  "暂时保留",
  "沿用之前",
  "照旧",
  "todo",
  "tbd",
  "n/a",
  "无",
  "略",
]);

/** `@ts-nocheck` 的识别：行首（允许缩进与块注释的 ` * ` 前缀）。 */
const NOCHECK_RE = /^\s*(?:\/\/|\/\*|\*)?\s*@ts-nocheck\b(?!-)/;
/** 新增台账条目的签字单号形态（`#` + 至少三位数字；与阈值账同尺）。 */
const SIGN_ISSUE_RE = /^#[1-9]\d{2,}$/;

/**
 * 解析 `@ts-nocheck`：理由必须写在同一行的 `-- <原因>` 旁边（不认另起一行）。
 * @param {string} text
 * @returns {{hit: boolean, reason: string}}
 */
function parseNocheck(text) {
  for (const line of text.split(/\r?\n/)) {
    if (!NOCHECK_RE.test(line)) {
      continue;
    }
    const rest = line.replace(NOCHECK_RE, "").replace(/\*\/\s*$/, "");
    const m = /--\s*(?<reason>.*)$/.exec(rest);
    return { hit: true, reason: (m?.groups?.["reason"] ?? "").trim() };
  }
  return { hit: false, reason: "" };
}

/**
 * 理由是否合格：光秃 / 过短 / 占位词均不合格。
 * @param {string} reason
 * @returns {string | null}
 */
function reasonDefect(reason) {
  if (reason === "") {
    return "光秃（同一行没有 `-- <理由>`）";
  }
  if ([...reason].length < MIN_REASON_CHARS) {
    return `过短（${[...reason].length} 字 < ${MIN_REASON_CHARS} 字）`;
  }
  const bare = reason.replace(/[\s。.．,，:：;；]+$/u, "");
  if (PLACEHOLDER_REASONS.has(bare.toLowerCase())) {
    return `是占位说法（「${bare}」不算理由）`;
  }
  return null;
}

/**
 * 纯判决：added 清单外新增 / stale 陈旧 / reasonless 缺理由 / srcHits src 零容忍 /
 * growth 相对主干新增未签字。
 * @param {{found: Map<string, string>, ledger: Map<string, {reason: string, kind?: string | undefined, movedFrom?: number, movedIssue?: string}>, baseline?: ReadonlyMap<string, unknown> | null}} input
 * @returns {{added: string[], stale: string[], reasonless: {path: string, why: string}[], srcHits: string[], growth: {path: string, why: string}[]}}
 */
function judge({ found, ledger, baseline = null }) {
  const added = [...found.keys()].filter((p) => !ledger.has(p)).sort();
  const stale = [...ledger.keys()].filter((p) => !found.has(p)).sort();
  const srcHits = [...new Set([...found.keys(), ...ledger.keys()])]
    .filter((p) => p.startsWith("src/"))
    .sort();
  /** @type {{path: string, why: string}[]} */
  const reasonless = [];
  for (const [p, reason] of found) {
    const why = reasonDefect(reason);
    if (why) {
      reasonless.push({ path: p, why });
    }
  }
  for (const [p, entry] of ledger) {
    const why = reasonDefect(entry.reason);
    if (why && found.has(p)) {
      reasonless.push({ path: p, why: `台账条目${why}` });
    }
  }
  reasonless.sort((a, b) => a.path.localeCompare(b.path));
  /** @type {{path: string, why: string}[]} */
  const growth = [];
  if (baseline) {
    const addedEntries = [...ledger.keys()].filter((p) => !baseline.has(p)).sort();
    const baseCount = baseline.size;
    for (const p of addedEntries) {
      const entry = ledger.get(p);
      const signed =
        entry !== undefined &&
        typeof entry.movedFrom === "number" &&
        entry.movedFrom === baseCount &&
        typeof entry.movedIssue === "string" &&
        SIGN_ISSUE_RE.test(entry.movedIssue);
      if (!signed) {
        growth.push({
          path: p,
          why: `台账条数相对主干只减不增：新增条目须签字（movedFrom: ${baseCount} + movedIssue: "#<单号>"）`,
        });
      }
    }
  }
  return { added, stale, reasonless, srcHits, growth };
}

/**
 * `--staged` 只收窄消息面（新增/理由/srcHits 按暂存面过滤）；stale 与 growth 仍全量判。
 * @param {{added: string[], stale: string[], reasonless: {path: string, why: string}[], srcHits: string[], growth: {path: string, why: string}[]}} verdict
 * @param {string[] | null} staged
 */
function narrowToStaged(verdict, staged) {
  if (staged === null) {
    return verdict;
  }
  const touched = new Set(staged);
  return {
    added: verdict.added.filter((p) => touched.has(p)),
    stale: verdict.stale,
    reasonless: verdict.reasonless.filter((r) => touched.has(r.path)),
    srcHits: verdict.srcHits.filter((p) => touched.has(p)),
    growth: verdict.growth,
  };
}

module.exports = {
  judge,
  narrowToStaged,
  parseNocheck,
  reasonDefect,
  SIGN_ISSUE_RE,
};
