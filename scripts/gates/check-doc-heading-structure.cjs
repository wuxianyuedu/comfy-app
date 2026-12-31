#!/usr/bin/env node
/**
 * check-doc-heading-structure.cjs — 文档的 Markdown 标题结构判据（`pnpm doc:check` 的一族）
 *
 * 三条判据，形状都是「纯结构」、没有启发式：
 *
 *  1. **单篇最多一个 H1** —— 扫 `SCOPED_DOCS` 与治理索引类文档。同文本的 H1 重复时把两处
 *     行号都点出来：`docs/README.md` 首屏曾出现两行逐字相同的总标题（改写时保留了旧行又插入
 *     了新行），读者看到两个同级总标题，`doc:toc` 与大纲各指一处。
 *  2. **同文不得重复标题**（同级别 + 同文本）—— 一节写了两遍会把锚点撞车：渲染器给后一个
 *     自动加后缀，于是 `#xxx` 形态的引用从此指到的不是写它的那一节。
 *  3. **标题层级不跳级**（只判治理索引类文档）—— H1 之后直接进 H3 会让大纲缺一层。
 *     **刻意不判 `SCOPED_DOCS`**：规范的分篇承接母章的小节号（`### 13.10 …` 这类），
 *     从 H1 直接进 H3 是它们的既有形态，判它等于给一份正确的文档造假红。
 *
 * 调用约定：往传入的 `problems` 数组里 `push`，自己不退码（判决口是 `check-doc-references.cjs`）。
 * 标题解析复用 `scripts/docs/doc-toc.mjs` 的 `parseHeadings()` —— 围栏代码块里的 `# 注释`
 * 与缩进四格的代码块都不算标题，那套口径只该有一份。
 */
const { SCOPED_DOCS, readText, exists } = require("../docs/doc-facts.cjs");
const { parseHeadings } = require("../docs/doc-toc.mjs");

/** 治理索引类文档：根 README、代理导航文件与两份目录索引。 */
const GOVERNANCE_INDEX_DOCS = [
  "README.md",
  "AGENTS.md",
  "docs/README.md",
  "docs/standards/README.md",
  "docs/product/README.md",
];

/** 扫描面 = SCOPED_DOCS ∪ 治理索引类（去重）。 */
function scanDocs() {
  return [...new Set([...SCOPED_DOCS, ...GOVERNANCE_INDEX_DOCS])];
}

/**
 * 第 1 条：单篇最多一个 H1。
 * @param {string[]} problems
 * @param {string} doc
 * @param {Array<{level: number, title: string, line: number}>} headings
 */
function reportH1(problems, doc, headings) {
  const h1 = headings.filter((h) => h.level === 1);
  if (h1.length <= 1) {
    return;
  }
  const lines = h1.map((h) => `L${h.line}`).join(" / ");
  const repeated = h1.length !== new Set(h1.map((h) => h.title)).size;
  const note = repeated ? "，其中有逐字相同的重复标题。" : "。";
  problems.push(
    `[${doc}:${lines}] 单篇出现了 ${h1.length} 个 H1（${lines}）${note}` +
      "Markdown 大纲里 H1 是整篇的总标题，只留一个；多余的那一行删掉，或用 `##` / `###` 归位。",
  );
}

/**
 * 第 2 条：同文不得重复标题（同级别 + 同文本）。
 * @param {string[]} problems
 * @param {string} doc
 * @param {Array<{level: number, title: string, line: number}>} headings
 */
function reportDuplicates(problems, doc, headings) {
  /** @type {Map<string, number>} */
  const seen = new Map();
  for (const h of headings) {
    const key = `${"#".repeat(h.level)} ${h.title}`;
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, h.line);
      continue;
    }
    problems.push(
      `[${doc}:L${h.line}] 标题 \`${key}\` 与 L${first} 逐字相同（同级别同文本）—— ` +
        "两节同名会让锚点撞车，`#anchor` 形态的引用指不到后一处；把后一处改成它自己的名字。",
    );
  }
}

/**
 * 第 3 条：标题层级不跳级（只判治理索引类文档）。
 * @param {string[]} problems
 * @param {string} doc
 * @param {Array<{level: number, title: string, line: number}>} headings
 */
function reportLevelSkips(problems, doc, headings) {
  for (let i = 1; i < headings.length; i += 1) {
    const prev = headings[i - 1];
    const cur = headings[i];
    if (prev === undefined || cur === undefined || cur.level <= prev.level + 1) {
      continue;
    }
    problems.push(
      `[${doc}:L${cur.line}] 标题层级跳级：L${prev.line} 是 H${prev.level}，下一层直接到 H${cur.level} —— ` +
        "大纲会缺一层；中间那层补一个标题，或把这一行提到上一级的下一档。",
    );
  }
}

/**
 * 全部三条判据的入口（`check-doc-references.cjs` 的 `main()` 调它）。
 * @param {string[]} problems
 */
function checkDocHeadingStructure(problems) {
  for (const doc of scanDocs()) {
    if (!exists(doc)) {
      problems.push(
        `[${doc}] 标题结构判据的扫描面上这份文档不在盘上 —— 登记面与仓库已经漂了，先修登记面。`,
      );
      continue;
    }
    const headings = parseHeadings(readText(doc));
    reportH1(problems, doc, headings);
    reportDuplicates(problems, doc, headings);
    if (GOVERNANCE_INDEX_DOCS.includes(doc)) {
      reportLevelSkips(problems, doc, headings);
    }
  }
}

module.exports = { checkDocHeadingStructure, GOVERNANCE_INDEX_DOCS };
