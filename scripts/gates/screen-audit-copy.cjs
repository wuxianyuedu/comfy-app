/**
 * 逐界面设计审计 —— **文案一致性（UX writing）候选层**（ISSUE #6169）。
 *
 * ## 它治的是哪一类红
 *
 * 同一个概念在界面里有多种叫法：首页空态叫「新建画布项目」、作品库按钮叫「新建创作」、
 * 侧栏与新建对话框叫「新建项目」—— 三个入口落到同一处流程（`handleNewProject`），
 * 文案却各说各话。而 `pnpm design:audit`（静态）与 `pnpm design:audit:render`（渲染态）
 * 的规则清单里都没有文案类规则；axe 的 Label in Name 只管「可访问名与可见文字一致」，
 * 管不到「同一件事是不是第二种写法」。
 *
 * ## 做的是第一步（小）
 *
 * 从 `docs/PRODUCT.md` 的「界面文案词表」读出「概念 → 推荐词 → 禁用变体」，
 * 静态扫 `src` 下所有 `.tsx`（**不含** `.test.tsx` / `.stories.tsx`）的每一行：
 *
 * - 命中禁用变体 ⇒ 一条候选（`文件:行 + 证据 + 修法`）；
 * - 推荐词只计入「出现率」，不产生候选（它是基线，不是问题）。
 *
 * 词表是唯一登记面：缺失 / 表格形态不对 / 变体互相包含 ⇒ **退 2**（读数没跑成），
 * 不静默返回「0 个候选」。
 *
 * ## 候选不是判决（与其余探针同口径）
 *
 * 命中只说明「这一处值得人看一眼」。这一处算不算同一个概念、要不要改、判几级（P0–P3），
 * 仍归人 / agent。本层一次也不改界面文案，也不进硬闸 —— 做成闸只会把误报变成噪音。
 *
 * ## 边界（第一步刻意收窄）
 *
 * - 只扫 `.tsx` 生产文件；`.ts` 里的文案（toast / store / 错误建议）留给第二步。
 * - 行级扫描：跨行模板量里的文案不在第一步的量程里（证据要能指到原文那一行）。
 * - 句式类规则（「加载失败，请刷新重试」与实际出口不符这类）是第二步，本层不判。
 */
const fs = require("node:fs");
const path = require("node:path");

const { stripCommentsKeepLines } = require("./screen-audit-probes.cjs");

const ROOT = path.resolve(__dirname, "../..");
const TAG = "[screen-audit:copy]";
const VOCAB_SECTION = "界面文案词表";
const MAX_HITS_PER_CONCEPT = 12;
const BASIS = "PRODUCT.md「界面文案词表」/ 03 §3.16.2 第 12 条";

/* ── 词表解析 ─────────────────────────────────────────────────────── */

/**
 * 一行 Markdown 表格 → 单元格数组（去掉首尾竖线与空白）。
 * @param {string} line
 * @returns {string[]}
 */
function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/**
 * 禁用变体列 → 词条数组（支持 `、` / 中英文逗号 / 分号 / 两侧空格的斜杠）。
 * @param {string} raw
 * @returns {string[]}
 */
function splitBannedVariants(raw) {
  return [
    ...new Set(
      raw
        .split(/\s*(?:[、,，;；]|\s\/\s)\s*/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

/**
 * 从 `docs/PRODUCT.md` 的「界面文案词表」小节解析词表。
 *
 * 表格必须带「推荐词」「禁用变体」两列表头；「概念」列可选（缺省取第一列），
 * 「说明」列可选。任何形态问题都抛错 —— 调用方据此落「读数没跑成」，不静默。
 *
 * @param {string} markdown
 * @returns {Array<{ concept: string, preferred: string, banned: string[], note: string }>}
 */
function parseVocabulary(markdown) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => /^##\s+/.test(line) && line.includes(VOCAB_SECTION));
  if (start === -1) {
    throw new Error(`PRODUCT.md 里没有「## ${VOCAB_SECTION}」小节`);
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i] ?? "")) {
      end = i;
      break;
    }
  }
  const body = lines.slice(start + 1, end);

  /** @type {string[]} */
  const tableLines = [];
  for (const line of body) {
    if (/^\s*\|.*\|\s*$/.test(line)) {
      tableLines.push(line);
    } else if (tableLines.length > 0) {
      break;
    }
  }
  if (tableLines.length < 3) {
    throw new Error(`PRODUCT.md「${VOCAB_SECTION}」小节里没有完整的表格（表头 + 分隔行 + 数据行）`);
  }

  const cells = tableLines.map(splitTableRow);
  const headerIndex = cells.findIndex((row) => row.includes("推荐词") && row.includes("禁用变体"));
  if (headerIndex === -1) {
    throw new Error(`PRODUCT.md「${VOCAB_SECTION}」表格缺少「推荐词」/「禁用变体」表头`);
  }
  const header = cells[headerIndex] ?? [];
  const conceptIndex = header.indexOf("概念") === -1 ? 0 : header.indexOf("概念");
  const preferredIndex = header.indexOf("推荐词");
  const bannedIndex = header.indexOf("禁用变体");
  const noteIndex = header.indexOf("说明");

  const separator = cells[headerIndex + 1] ?? [];
  if (separator.length < header.length || !separator.every((cell) => /^:?-{2,}:?$/.test(cell))) {
    throw new Error(`PRODUCT.md「${VOCAB_SECTION}」表格的表头下面缺分隔行`);
  }

  const rows = [];
  for (let i = headerIndex + 2; i < cells.length; i += 1) {
    const row = cells[i] ?? [];
    const concept = (row[conceptIndex] ?? "").trim();
    const preferred = (row[preferredIndex] ?? "").trim();
    const banned = splitBannedVariants(row[bannedIndex] ?? "");
    const note = noteIndex === -1 ? "" : (row[noteIndex] ?? "").trim();
    if (!concept && !preferred && banned.length === 0) {
      continue;
    }
    if (!concept) {
      throw new Error(`PRODUCT.md「${VOCAB_SECTION}」第 ${i + 1} 行缺「概念」`);
    }
    if (!preferred) {
      throw new Error(`PRODUCT.md「${VOCAB_SECTION}」的「${concept}」缺「推荐词」`);
    }
    if (banned.length === 0) {
      throw new Error(`PRODUCT.md「${VOCAB_SECTION}」的「${concept}」缺「禁用变体」`);
    }
    for (const variant of banned) {
      if (variant === preferred) {
        throw new Error(`「${concept}」的禁用变体与推荐词相同：「${variant}」`);
      }
      const nested = banned.find((other) => other !== variant && other.includes(variant));
      if (nested) {
        throw new Error(
          `「${concept}」的禁用变体互相包含（「${variant}」被「${nested}」包含）—— 命中会重复计数，先合并成一条`,
        );
      }
    }
    rows.push({ concept, preferred, banned, note });
  }
  if (rows.length === 0) {
    throw new Error(`PRODUCT.md「${VOCAB_SECTION}」表格里没有数据行`);
  }

  const concepts = new Set();
  const preferredTerms = new Set();
  const bannedToConcept = new Map();
  for (const row of rows) {
    if (concepts.has(row.concept)) {
      throw new Error(`「${row.concept}」在词表里出现了两行（一个概念只留一行）`);
    }
    concepts.add(row.concept);
    if (preferredTerms.has(row.preferred)) {
      throw new Error(`推荐词「${row.preferred}」被两个概念共用（一个词只能指一件事）`);
    }
    preferredTerms.add(row.preferred);
    for (const variant of row.banned) {
      const owner = bannedToConcept.get(variant);
      if (owner && owner !== row.concept) {
        throw new Error(`禁用变体「${variant}」同时挂在「${owner}」与「${row.concept}」下`);
      }
      bannedToConcept.set(variant, row.concept);
    }
  }
  return rows;
}

/* ── 扫描 ─────────────────────────────────────────────────────────── */

/**
 * `src/` 下的生产 `.tsx` 文件（测试与 Storybook 不是用户可见界面，排除）。
 * @param {string} root
 * @returns {string[]} 相对路径（`/` 分隔、已排序）
 */
function collectTsxFiles(root) {
  const base = path.join(root, "src");
  /** @type {string[]} */
  const out = [];
  /** @type {string[]} */
  const stack = [base];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (!dir || !fs.existsSync(dir)) {
      continue;
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(abs);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith(".tsx")) {
        continue;
      }
      if (entry.name.endsWith(".test.tsx") || entry.name.endsWith(".stories.tsx")) {
        continue;
      }
      out.push(path.relative(root, abs).split(path.sep).join("/"));
    }
  }
  out.sort();
  return out;
}

/**
 * 词表的一行：一个概念、它的推荐词与禁用变体。
 * @typedef {object} VocabularyRow
 * @property {string} concept
 * @property {string} preferred
 * @property {string[]} banned
 * @property {string} note
 */

/**
 * 一条候选 —— 与其余探针同形（`rule` / `level` / `basis` / 证据 / 修法）。
 * @typedef {object} CopyCandidate
 * @property {string} rule
 * @property {"P2"} level
 * @property {string} basis
 * @property {string} file
 * @property {number} line
 * @property {string} evidence
 * @property {string} fix
 * @property {string} concept
 * @property {string} variant
 */

/**
 * 一个概念在本次扫描里的出现率：推荐词基线 + 禁用变体候选。
 * @typedef {object} ConceptReading
 * @property {string} concept
 * @property {string} preferred
 * @property {string[]} banned
 * @property {string} note
 * @property {Array<{ file: string, line: number, evidence: string }>} preferredHits
 * @property {Array<{ file: string, line: number, variant: string, evidence: string }>} variantHits
 */

/**
 * 一次文案读数：词表、扫描面、候选与逐概念的出现率。
 * @typedef {object} CopyReading
 * @property {VocabularyRow[]} vocabulary
 * @property {number} scannedFiles
 * @property {CopyCandidate[]} candidates
 * @property {ConceptReading[]} concepts
 */

/**
 * 扫全仓生产 `.tsx`，按词表出候选与「推荐词出现率」。
 *
 * @param {{ root?: string, markdown?: string | null }} [options]
 * @returns {CopyReading}
 */
function collectCopyCandidates({ root = ROOT, markdown = null } = {}) {
  const productPath = path.join(root, "docs", "PRODUCT.md");
  /** @type {string} */
  let markdownText;
  if (typeof markdown === "string") {
    markdownText = markdown;
  } else {
    if (!fs.existsSync(productPath)) {
      throw new Error(`读不到词表源文件 ${productPath}`);
    }
    markdownText = fs.readFileSync(productPath, "utf8");
  }
  const vocabulary = parseVocabulary(markdownText);
  const files = collectTsxFiles(root);

  /** @type {Map<string, { preferredHits: Array<{ file: string, line: number, evidence: string }>, variantHits: Array<{ file: string, line: number, variant: string, evidence: string }> }>} */
  const byConcept = new Map(
    vocabulary.map((row) => [row.concept, { preferredHits: [], variantHits: [] }]),
  );
  /** @type {Set<string>} */
  const seen = new Set();

  for (const rel of files) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) {
      continue;
    }
    const code = stripCommentsKeepLines(fs.readFileSync(abs, "utf8"));
    const lines = code.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (line.length === 0) {
        return;
      }
      const evidence = line.trim().replaceAll(/\s+/g, " ").slice(0, 160);
      for (const row of vocabulary) {
        const bucket = byConcept.get(row.concept);
        if (!bucket) {
          continue;
        }
        if (line.includes(row.preferred)) {
          bucket.preferredHits.push({ file: rel, line: index + 1, evidence });
        }
        for (const variant of row.banned) {
          if (!line.includes(variant)) {
            continue;
          }
          const key = `${rel}\u0000${index + 1}\u0000${variant}`;
          if (seen.has(key)) {
            continue;
          }
          seen.add(key);
          bucket.variantHits.push({ file: rel, line: index + 1, variant, evidence });
        }
      }
    });
  }

  const concepts = vocabulary.map((row) => {
    const bucket = byConcept.get(row.concept) ?? { preferredHits: [], variantHits: [] };
    bucket.variantHits.sort(
      (a, b) =>
        a.file.localeCompare(b.file) || a.line - b.line || a.variant.localeCompare(b.variant),
    );
    bucket.preferredHits.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
    return { ...row, ...bucket };
  });

  const candidates = concepts.flatMap((row) =>
    row.variantHits.map((hit) => ({
      rule: "copy-term",
      level: /** @type {const} */ ("P2"),
      basis: BASIS,
      file: hit.file,
      line: hit.line,
      evidence: hit.evidence,
      fix: `统一为「${row.preferred}」；如果这一处确实是另一个概念，先在 PRODUCT.md「界面文案词表」里登记新概念，而不是另起叫法。`,
      concept: row.concept,
      variant: hit.variant,
    })),
  );

  return { vocabulary, scannedFiles: files.length, candidates, concepts };
}

/* ── 报告 ─────────────────────────────────────────────────────────── */

/**
 * 人读报告（由 `screen-audit.cjs` 追加在按屏读数之后）。
 * @param {ReturnType<typeof collectCopyCandidates>} result
 * @returns {string}
 */
function renderCopyReport(result) {
  const lines = [];
  lines.push(`${TAG} 文案一致性（全仓 src/**/*.tsx，词表 docs/PRODUCT.md「${VOCAB_SECTION}」）`);
  lines.push(
    `${TAG} 扫描 ${result.scannedFiles} 份 .tsx · ${result.vocabulary.length} 个概念 · ` +
      `禁用变体命中 ${result.candidates.length} 处 —— **候选不是判决**，改之前先确认是不是同一个概念`,
  );
  lines.push(`${TAG} 依据：${BASIS}`);
  if (result.candidates.length === 0) {
    lines.push("   候选：无（词表内没有禁用变体命中）");
    return lines.join("\n");
  }
  for (const concept of result.concepts) {
    lines.push(
      `   · ${concept.concept}：推荐词「${concept.preferred}」出现 ${concept.preferredHits.length} 处；` +
        `禁用变体命中 ${concept.variantHits.length} 处`,
    );
    for (const hit of concept.variantHits.slice(0, MAX_HITS_PER_CONCEPT)) {
      lines.push(`     - [P2] ${hit.file}:${hit.line} — 「${hit.variant}」`);
      lines.push(`       证据：${hit.evidence}`);
    }
    if (concept.variantHits.length > MAX_HITS_PER_CONCEPT) {
      lines.push(
        `       …另有 ${concept.variantHits.length - MAX_HITS_PER_CONCEPT} 处（--json 里是全量）`,
      );
    }
  }
  return lines.join("\n");
}

module.exports = {
  BASIS,
  collectCopyCandidates,
  collectTsxFiles,
  parseVocabulary,
  renderCopyReport,
  splitBannedVariants,
  VOCAB_SECTION,
};
