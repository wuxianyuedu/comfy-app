/**
 * doc-product-status-consistency.cjs —— 产品需求的**状态单一事实源**判据
 *
 * ## 它治的是哪一类漂移
 *
 * 需求状态在 `docs/product/**` 里有四处手写副本：`feature-catalog.md` §2 状态列、
 * 同一文件的 §3「已知缺口与问题索引」归组、`feature-specs.md` 每条 `- 状态：` 行、
 * `team-architecture-roadmap.md` §4 的 FR-TM 登记表。四处各写一遍 ⇒ 抄错一次没人发现，
 * 现场出现过同一批 FR-TM 在四份文档里互相矛盾，还冒出词表外的写法。
 *
 * ## 判什么（三条，都是纯文本形态，没有启发式）
 *
 *   ① **词表封闭**：状态词表只在 `feature-catalog.md` §1 那张表定义一次
 *      （`已上线` / `灰度` / `部分实现` / `计划中` / `已退役`，判据从文档现读，不写死）；
 *      §2 状态列与 specs 的 `- 状态：` 首词都必须是这五个词之一（词表外的写法即红）。
 *   ② **同编号同状态**：每条 FR 编号在 ④ 处的状态词必须一致 ——
 *      catalog §2 状态列 ⇄ specs `- 状态：` 行；roadmap 登记表 ⇄ catalog §2。
 *   ③ **§3 归组与 §2 同源**：§3 的「灰度 / 部分实现 / 计划中」三组里点到的 FR 编号，
 *      其 §2 状态必须就是那个组；反过来 §2 里状态为这三类的编号必须都在 §3 出现
 *      （`已上线` / `已退役` 不进缺口索引，不参与反向那条）。
 *
 * ## 边界（刻意窄）
 *
 *   · 只认 `FR-<域>-<序号>` 编号；不判散文里的措辞。
 *   · 只认表格行与固定起头（`- 状态：` / `- **灰度**：` 这类），别处的状态字样不管。
 *   · 读不到文档一律报红（fail-closed），不当成「没有不一致」。
 *
 * 调用约定：`checkProductStatusConsistency(problems)` 往传入的数组里 push，
 * 入口在 `scripts/gates/check-doc-references.cjs` 的 `main()`。
 */
const fs = require("node:fs");
const path = require("node:path");
const { FEATURE_SPECS_FILES } = require("../docs/doc-facts.cjs");

/** 三份文档的落点（与 docs/product/README.md 的索引一致）。
 *  specs 主篇 `feature-specs.md` 是导航，逐条 `- 状态：` 行在 `FEATURE_SPECS_FILES`
 *  这 26 篇分域详述里 —— 与 `SCOPED_DOCS` / 编号对账用例同源，不另抄名单。 */
const CATALOG = "docs/product/feature-catalog.md";
const SPECS = "docs/product/feature-specs.md";
const SPECS_FILES = FEATURE_SPECS_FILES;
const ROADMAP = "docs/product/team-architecture-roadmap.md";

/** §3 的三组（`已上线` / `已退役` 不进缺口索引）。 */
const GAP_GROUPS = ["灰度", "部分实现", "计划中"];

/** FR 编号形态。 */
const FR_ID_RE = /FR-[A-Z]+-\d+/g;

/** 从 `feature-catalog.md` §1 的状态词表读词（单一事实：词表只定义一次）。 */
/** @param {string} catalogText @returns {string[] | null} */
function readVocab(catalogText) {
  const start = catalogText.indexOf("**状态词表**");
  if (start === -1) {
    return null;
  }
  const out = [];
  let started = false;
  for (const line of catalogText.slice(start).split(/\r?\n/).slice(1)) {
    const isRow = line.trim().startsWith("|");
    if (!isRow) {
      if (started) {
        break;
      }
      continue;
    }
    started = true;
    const word = /^\|\s*(?<word>[^|\s]+)\s*\|/.exec(line)?.groups?.["word"] ?? "";
    if (word === "" || /^[-:]+$/.test(word) || word === "状态") {
      continue;
    }
    out.push(word);
  }
  return out.length > 0 ? out : null;
}

/** 一段状态原文的首词（剥掉加粗与首尾空白；不是词表里的词就返回 null）。 */
/** @param {string} raw @param {string[]} vocab @returns {string | null} */
function statusWord(raw, vocab) {
  const text = raw.replaceAll("**", "").trim();
  return vocab.find((word) => text.startsWith(word)) ?? null;
}

/** `feature-catalog.md` §2 总表：编号 → 状态列原文。 */
/** @param {string} catalogText @returns {Map<string, string>} */
function readCatalogStatuses(catalogText) {
  const out = new Map();
  for (const line of catalogText.split(/\r?\n/)) {
    const m = /^\|\s*(?<id>FR-[A-Z]+-\d+)\s*\|(?<req>[^|]*)\|\s*(?<status>[^|]*?)\s*\|\s*$/.exec(
      line,
    );
    if (!m) {
      continue;
    }
    out.set(m.groups?.["id"] ?? "", m.groups?.["status"] ?? "");
  }
  return out;
}

/**
 * 分域详述篇里每条 `#### FR-…` 小节的 `- 状态：` 原文（带出处文件名）。
 * @param {Array<{rel: string, text: string}> | string} specs 26 篇分域篇，或单篇正文（用例夹具）
 * @returns {Map<string, { status: string, rel: string }>}
 */
function readSpecStatuses(specs) {
  /** @type {Array<{rel: string, text: string}>} */
  const docs = typeof specs === "string" ? [{ rel: SPECS, text: specs }] : specs;
  /** @type {Map<string, { status: string, rel: string }>} */
  const out = new Map();
  for (const doc of docs) {
    for (const section of doc.text.split(/^#### /m).slice(1)) {
      const id = /^(?<id>FR-[A-Z]+-\d+)/.exec(section)?.groups?.["id"] ?? "";
      if (id === "") {
        continue;
      }
      const status = /^- 状态：(?<raw>.*)$/m.exec(section)?.groups?.["raw"] ?? "";
      out.set(id, { status, rel: doc.rel });
    }
  }
  return out;
}

/** `team-architecture-roadmap.md` §4 登记表：编号 → 状态列原文（没有这张表就返回空表）。 */
/** @param {string} roadmapText @returns {Map<string, string>} */
function readRoadmapStatuses(roadmapText) {
  const out = new Map();
  let inSection = false;
  for (const line of roadmapText.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      inSection = /^##\s+4\./.test(line);
      continue;
    }
    if (!inSection) {
      continue;
    }
    const m = /^\|\s*(?<id>FR-[A-Z]+-\d+)\s*\|[^|]*\|\s*(?<status>[^|]*?)\s*\|\s*$/.exec(line);
    if (m) {
      out.set(m.groups?.["id"] ?? "", m.groups?.["status"] ?? "");
    }
  }
  return out;
}

/** `feature-catalog.md` §3：三组归组里点到的 FR 编号。 */
/** @param {string} catalogText @returns {Map<string, string[]>} */
function readCatalogGaps(catalogText) {
  /** @type {Map<string, string[]>} */
  const out = new Map(GAP_GROUPS.map((g) => [g, []]));
  const start = catalogText.indexOf("## 3.");
  if (start === -1) {
    return out;
  }
  const body = catalogText.slice(start + 3).split(/^## /m)[0] ?? "";
  /** @type {string | null} */
  let group = null;
  for (const line of body.split(/\r?\n/)) {
    const head = /^-\s+\*\*(?<label>[^*]+)\*\*\s*[：:]/.exec(line);
    if (head) {
      const label = (head.groups?.["label"] ?? "").trim();
      group = GAP_GROUPS.includes(label) ? label : null;
      if (group === null) {
        continue;
      }
    }
    if (group === null) {
      continue;
    }
    const bucket = out.get(group);
    if (bucket === undefined) {
      continue;
    }
    for (const m of line.matchAll(FR_ID_RE)) {
      bucket.push(m[0]);
    }
  }
  return out;
}

/**
 * 纯判定：喂三份文档全文，出问题清单。
 *
 * @param {{ catalog: string, specs: Array<{rel: string, text: string}> | string, roadmap: string }} docs
 * @returns {string[]}
 */
function judgeProductStatusConsistency(docs) {
  /** @type {string[]} */
  const problems = [];
  const vocab = readVocab(docs.catalog);
  if (vocab === null) {
    return [`[${CATALOG}] 读不到 §1 的「**状态词表**」表 —— 判据的权威词表没了，这一条判不成`];
  }
  const catalog = readCatalogStatuses(docs.catalog);
  if (catalog.size === 0) {
    return [`[${CATALOG}] §2 总表一条 FR 编号都没读到 —— 表结构变了？`];
  }
  const specs = readSpecStatuses(docs.specs);
  const roadmap = readRoadmapStatuses(docs.roadmap);
  /** @type {Map<string, string>} */
  const statusOf = new Map();

  for (const [id, raw] of catalog) {
    const word = statusWord(raw, vocab);
    if (word === null) {
      problems.push(
        `[${CATALOG}] §2 的 ${id} 状态列「${raw.trim()}」不以词表内状态词起头 —— ` +
          `词表只有 ${vocab.join(" / ")}（§1 那张表是唯一出处）。`,
      );
      continue;
    }
    statusOf.set(id, word);
  }

  for (const [id, { status: raw, rel }] of specs) {
    const word = statusWord(raw, vocab);
    const fromCatalog = statusOf.get(id);
    if (word === null) {
      problems.push(
        `[${rel}] ${id} 的「- 状态：」行「${raw.trim().slice(0, 40)}」不以词表内状态词起头 —— ` +
          `词表只有 ${vocab.join(" / ")}。`,
      );
      continue;
    }
    if (fromCatalog !== undefined && fromCatalog !== word) {
      problems.push(
        `[${rel}] ${id} 的状态是「${word}」，而 [${CATALOG}] §2 写的是「${fromCatalog}」—— ` +
          `状态只有一处出处（catalog §2 状态列），同编号不允许两种状态。`,
      );
    }
  }

  for (const [id, raw] of roadmap) {
    const word = statusWord(raw, vocab);
    const fromCatalog = statusOf.get(id);
    if (fromCatalog === undefined) {
      problems.push(
        `[${ROADMAP}] §4 登记表的 ${id} 在 [${CATALOG}] §2 查不到 —— 编号对不上（或该编号已回收）。`,
      );
      continue;
    }
    if (word !== fromCatalog) {
      problems.push(
        `[${ROADMAP}] §4 登记表 ${id} 的状态是「${raw.trim()}」，而 [${CATALOG}] §2 写的是` +
          `「${fromCatalog}」—— 本篇只抄录状态词，同编号不允许两种状态。`,
      );
    }
  }

  const gaps = readCatalogGaps(docs.catalog);
  for (const [group, ids] of gaps) {
    for (const id of ids) {
      const word = statusOf.get(id);
      if (word === undefined) {
        problems.push(`[${CATALOG}] §3「${group}」组里的 ${id} 在 §2 总表里查不到。`);
        continue;
      }
      if (word !== group) {
        problems.push(
          `[${CATALOG}] §3 把 ${id} 归在「${group}」组，而同一文件 §2 的状态列写的是「${word}」` +
            `—— §3 与 §2 同源，一处改两处一起改。`,
        );
      }
    }
  }
  for (const [id, word] of statusOf) {
    if (!GAP_GROUPS.includes(word)) {
      continue;
    }
    if (!(gaps.get(word) ?? []).includes(id)) {
      problems.push(
        `[${CATALOG}] §2 的 ${id} 状态是「${word}」，却不在 §3「${word}」组里 —— ` +
          `§3 与 §2 同源，非「已上线」的需求都要在 §3 指得到。`,
      );
    }
  }
  return problems;
}

/**
 * 入口：读 catalog / roadmap 与 26 篇分域详述再判，把问题 push 进调用方的 `problems`。
 *
 * @param {string[]} problems @param {string} [root] 仓库根
 */
function checkProductStatusConsistency(problems, root = process.cwd()) {
  /** @param {string} rel @returns {string | null} */
  const readOrProblem = (rel) => {
    try {
      return fs.readFileSync(path.join(root, rel), "utf8");
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      problems.push(`[${rel}] 读不到这份产品文档，状态一致性判据判不成：${reason}`);
      return null;
    }
  };
  const catalog = readOrProblem(CATALOG);
  const roadmap = readOrProblem(ROADMAP);
  if (catalog === null || roadmap === null) {
    return;
  }
  /** @type {Array<{rel: string, text: string}>} */
  const specs = [];
  for (const rel of SPECS_FILES) {
    const text = readOrProblem(rel);
    if (text === null) {
      return;
    }
    specs.push({ rel, text });
  }
  problems.push(...judgeProductStatusConsistency({ catalog, specs, roadmap }));
}

module.exports = {
  CATALOG,
  SPECS,
  SPECS_FILES,
  ROADMAP,
  GAP_GROUPS,
  readVocab,
  statusWord,
  readCatalogStatuses,
  readSpecStatuses,
  readRoadmapStatuses,
  readCatalogGaps,
  judgeProductStatusConsistency,
  checkProductStatusConsistency,
};
