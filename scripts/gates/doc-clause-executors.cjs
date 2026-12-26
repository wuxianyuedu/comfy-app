#!/usr/bin/env node
/**
 * doc-clause-executors.cjs —— 「规范里的数字条款必须有执行者」（规范 19 章 §19.2 第 5 条）。
 *
 * 判据对象（**文本形态确定**，不是启发式）：
 *   · 被 `doc:check` 纳管的文档里，以 `**判据一句话**：` 或 `**拆分阈值**：` 起头的那一段
 *     （从该行到下一个空行或下一个标题为止）；
 *   · 每段必须二选一：
 *       ① 点名一个**在盘**的执行者脚本（段内的 `scripts/…` 或 `tests/…` 路径真在）；
 *       ② 段内带「仅评审」标记，且在 `scripts/gates/.review-only-clauses.json` 里登记过。
 *     没有第三种状态。
 *   · **双向**：清单里登记的每一条都必须对得上一段仍带「仅评审」、且没点名执行者的条款 ——
 *     接上执行者之后还留在清单里就红（「只减不增」的另一半）。
 *   · **条数棘轮**：「仅评审」清单的条数相对合并基线不许变多（没有基线可比的干净检出跳过，
 *     与 R5 文件棘轮同一条口径：无基线不误伤）。
 *
 * 边界（刻意窄）：只认上面两种起头形态。别的散文条款（比如「10+ 个可选 prop」）不在射程内 ——
 * 要收它，同批把它改写成这两种形态之一再登记。判据自己不许静默降级：清单读不到 / 解析不了
 * 一律报红，不当作「没有条款要判」。
 */
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { ROOT, SCOPED_DOCS, readText, exists } = require("../docs/doc-facts.cjs");
const { resolveBaseRef } = require("./file-size-ratchet.cjs");

/** 「仅评审」清单的落点（与判据同目录）。 */
const LEDGER_REL = "scripts/gates/.review-only-clauses.json";

/** 条款起头的两种固定形态（ISSUE 那句「以判据一句话 / 拆分阈值 起头的行」）。 */
const CLAUSE_HEAD_RE = /^\*\*(?<kind>判据一句话|拆分阈值)\*\*\s*[：:]/;

/** 段内可被认作「执行者」的路径形态（在盘才算数）。 */
const EXECUTOR_PATH_RE = /(?:scripts|tests)\/[A-Za-z0-9_./-]+\.(?:cjs|mjs|ts|tsx)/g;

/** 固定标记：条款没有执行者时显式写下的那两个字。 */
const REVIEW_MARKER = "仅评审";

/** 标题行（标题决定这段条款挂在哪个「节」上，清单按 文档 + 节 对位）。 */
const HEADING_RE = /^#{1,6}\s+(?<text>.+)$/;

/** 标题 → 节键：编号标题取编号（`### 12.18 …` → `12.18`），无编号取标题全文。 */
function sectionKey(/** @type {string} */ headingText) {
  const m = /^§?(?<num>\d+(?:\.\d+)*)/.exec(headingText.trim());
  return m?.groups?.num ?? headingText.trim();
}

/**
 * 把一份文档里的条款段抽出来：`{ doc, section, line, kind, text }`。
 * @param {string} doc 文档相对路径 @param {string} text 文档全文
 */
function extractClauses(doc, text) {
  const lines = text.split("\n");
  const out = [];
  let section = "";
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const head = HEADING_RE.exec(line);
    if (head) {
      section = sectionKey(head.groups?.text ?? "");
      continue;
    }
    const m = CLAUSE_HEAD_RE.exec(line);
    if (!m) {
      continue;
    }
    const para = [];
    let j = i;
    while (j < lines.length && (lines[j] ?? "").trim() !== "" && !HEADING_RE.test(lines[j] ?? "")) {
      para.push(lines[j] ?? "");
      j += 1;
    }
    out.push({ doc, section, line: i + 1, kind: m?.groups?.kind ?? "", text: para.join("\n") });
    i = j - 1;
  }
  return out;
}

/**
 * 纯判据：喂文档文本 + 清单 + 「文件在不在」的读数，回问题清单。
 * @param {{ sources: Array<{doc: string, text: string}>, ledger: unknown, existsFn: (rel: string) => boolean }} input
 * @returns {string[]} 问题清单（空 = 通过）
 */
function judgeClauses(
  /** @type {{ sources: Array<{doc: string, text: string}>, ledger: any, existsFn: (rel: string) => boolean }} */ {
    sources,
    ledger,
    existsFn,
  },
) {
  const problems = [];
  const clauses = Array.isArray(ledger?.clauses) ? ledger.clauses : [];
  const key = (/** @type {string} */ doc, /** @type {string} */ section) => `${doc}::${section}`;
  const ledgerByKey = new Map(
    clauses.map((/** @type {any} */ e) => [key(String(e?.doc ?? ""), String(e?.section ?? "")), e]),
  );
  const matched = new Set();
  const srcs = /** @type {Array<{doc: string, text: string}>} */ (sources);
  for (const src of srcs) {
    for (const clause of extractClauses(src.doc, src.text)) {
      const paths = [...new Set([...clause.text.matchAll(EXECUTOR_PATH_RE)].map((m) => m[0]))];
      const live = paths.filter((p) => existsFn(p));
      const k = key(clause.doc, clause.section);
      const entry = ledgerByKey.get(k);
      const marked = clause.text.includes(REVIEW_MARKER);
      if (live.length > 0) {
        if (entry) {
          problems.push(
            `[${clause.doc}:${clause.line}] 这条「${clause.kind}」已点名执行者（${live[0]}），` +
              `却还留在「仅评审」清单里 —— 接上执行者就从 ${LEDGER_REL} 摘掉那一条。`,
          );
        }
        matched.add(k);
        continue;
      }
      if (!marked) {
        problems.push(
          `[${clause.doc}:${clause.line}] 这条「${clause.kind}」既没点名在盘执行者脚本` +
            `（段内的 \`scripts/…\` / \`tests/…\` 路径），也没标「仅评审」—— 没有第三种状态。` +
            `有判据就点名它（脚本要在盘），没有就写「仅评审」并登记 ${LEDGER_REL}。`,
        );
        continue;
      }
      if (!entry) {
        problems.push(
          `[${clause.doc}:${clause.line}] 标了「仅评审」却没进 ${LEDGER_REL} —— ` +
            `清单是这张账的唯一出处（条数只减不增），把这条按 文档 + 节 登记进去。`,
        );
        continue;
      }
      matched.add(k);
    }
  }
  for (const [k, entry] of /** @type {Map<string, any>} */ (ledgerByKey)) {
    if (matched.has(k)) {
      continue;
    }
    problems.push(
      `[${LEDGER_REL}] 登记的条款（${String(entry?.doc)} §${String(entry?.section)}）在文档里` +
        `对不上一条仍带「仅评审」、且没点名执行者的「判据一句话 / 拆分阈值」条款 —— ` +
        `条款已接上执行者或已删除时，把这一条从清单里摘掉（清单是只减不增的账，不留过期条目）。`,
    );
  }
  return problems;
}

/**
 * 纯判据：清单条数只减不增（`baseCount === null` ⇒ 没有可比基线，跳过）。
 * @param {{ baseCount: number | null, currentCount: number }} input
 * @returns {string[]} 问题清单
 */
function judgeLedgerGrowth({ baseCount, currentCount }) {
  if (baseCount === null) {
    return [];
  }
  if (currentCount <= baseCount) {
    return [];
  }
  return [
    `[${LEDGER_REL}] 「仅评审」清单从 ${baseCount} 条涨到 ${currentCount} 条 —— 这张清单只减不增：` +
      `新增带数字的条款同批写判据；已经接上执行者就把那一条摘掉，别把清单当收容所。`,
  ];
}

/** 合并基线上那本清单的条数；取不到 / 没这份文件（本仓还没立账）⇒ null（不误伤）。 */
function baseLedgerCount(/** @type {string} */ root, /** @type {string} */ baseRef) {
  const res = spawnSync("git", ["show", `${baseRef}:${LEDGER_REL}`], {
    cwd: root,
    encoding: "utf8",
    timeout: 15_000,
  });
  if (res.status !== 0) {
    return null;
  }
  try {
    const parsed = JSON.parse(res.stdout);
    return Array.isArray(parsed?.clauses) ? parsed.clauses.length : null;
  } catch {
    /* 基线那份不是合法 JSON：当作「没有可比基线」（本检出这份由读盘那一半单独报红） */
    return null;
  }
}

/**
 * `doc:check` 的入口：把问题 push 进它传进来的 `problems`（与另两颗同一条约定）。
 * @param {string[]} problems
 */
function checkClauseExecutors(problems) {
  const ledgerAbs = path.join(ROOT, LEDGER_REL);
  if (!fs.existsSync(ledgerAbs)) {
    problems.push(
      `缺少「仅评审」清单 ${LEDGER_REL} —— 条款要么有执行者、要么显式标「仅评审」并进这张清单，` +
        `没有第三种状态；清单读不到不是「没有条款要判」。`,
    );
    return;
  }
  /** @type {any} */
  let ledger;
  try {
    ledger = JSON.parse(fs.readFileSync(ledgerAbs, "utf8"));
  } catch (error) {
    problems.push(
      `[${LEDGER_REL}] 解析失败：${error instanceof Error ? error.message : String(error)}`,
    );
    return;
  }
  const sources = SCOPED_DOCS.filter((doc) => exists(doc)).map((doc) => ({
    doc,
    text: readText(doc),
  }));
  problems.push(...judgeClauses({ sources, ledger, existsFn: exists }));
  const baseRef = resolveBaseRef(ROOT);
  const baseCount = baseRef ? baseLedgerCount(ROOT, baseRef) : null;
  const currentCount = Array.isArray(ledger?.clauses) ? ledger.clauses.length : 0;
  problems.push(...judgeLedgerGrowth({ baseCount, currentCount }));
}

module.exports = {
  LEDGER_REL,
  checkClauseExecutors,
  extractClauses,
  judgeClauses,
  judgeLedgerGrowth,
};
