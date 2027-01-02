/**
 * doc-volume.mjs — 文档体量的口径与增量判定（行数 + 字节 + 单行宽度）。
 *
 * 行数软预算：单篇 800 提醒 / 1000 上限（docs/standards/README.md「超大章拆分分篇」）。
 * 体量预算（19 章 §19.3）：单篇 ≤ 200 KB（204800 字节）、单行 ≤ 300 字符；存量超限文件
 * 按「改动前实测值」挂账、只降不升（judgeVolume；执行入口 `doc-lines.mjs --check`）。
 * 遍历面 = `SCOPED_DOCS`（与 doc:check / doc:render / doc:toc 同一份清单），不另立名单。
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { ROOT: FACT_ROOT, SCOPED_DOCS } = require("./doc-facts.cjs");
export { SCOPED_DOCS };

/** 夹具注入（用例）：只换「读哪棵树」，认文档仍用同一份 `SCOPED_DOCS`。 */
export const ROOT = process.env["DOC_LINES_ROOT"] || FACT_ROOT;

/** 行数软预算（与 `docs/standards/README.md`「超大章拆分分篇」同一口径）。 */
export const SOFT_BUDGET = { remind: 800, limit: 1000 };

/** 字节与单行宽度预算（19 章 §19.3）；超限存量的挂账值 = 改动前实测值（只降不升）。 */
export const VOLUME_BUDGET = Object.freeze({ bytes: 200 * 1024, maxLine: 300 });

/** 预算适用目录：规范正文 + 产品规格；`docs/guides/**` 台账不在此档。 */
export const BUDGET_SCOPE_DIRS = Object.freeze(["docs/standards", "docs/product"]);

/**
 * @param {string} rel 仓库相对路径
 * @returns {boolean} true ⇒ 这条预算适用于它
 */
export function inBudgetScope(rel) {
  return BUDGET_SCOPE_DIRS.some((dir) => rel.startsWith(`${dir}/`));
}

/**
 * 一条行数读数：文档路径 + 行数 + 相对软预算的判定。
 * @param {string} rel @param {number} lines
 * @returns {{rel: string, lines: number, state: "ok"|"remind"|"over"}}
 */
export function classify(rel, lines) {
  const state = lines > SOFT_BUDGET.limit ? "over" : lines > SOFT_BUDGET.remind ? "remind" : "ok";
  return { rel, lines, state };
}

/**
 * 一段文本的行数：`\n` 切分后去掉末尾那个空串（`wc -l` 同口径）。
 * @param {string} text @returns {number}
 */
export function linesFromText(text) {
  const parts = text.split("\n");
  if (parts.length > 0 && parts.at(-1) === "") {
    parts.pop();
  }
  return parts.length;
}

/**
 * 一段文本的体量读数：行数 / UTF-8 字节数 / 最长一行的字符数（JS 长度，含 `\r` 不计）。
 * @param {string} text
 * @returns {{lines: number, bytes: number, maxLine: number}}
 */
export function metricsFromText(text) {
  const parts = text.split("\n");
  if (parts.length > 0 && parts.at(-1) === "") {
    parts.pop();
  }
  let maxLine = 0;
  for (const raw of parts) {
    const len = raw.endsWith("\r") ? raw.length - 1 : raw.length;
    if (len > maxLine) {
      maxLine = len;
    }
  }
  return { lines: parts.length, bytes: Buffer.byteLength(text, "utf8"), maxLine };
}

/**
 * 体量的读数状态：任一维度超阈值即 `over`（存量挂账也照实标，只作读数）。
 * @param {{bytes: number, maxLine: number}} metrics
 * @returns {"ok"|"over"}
 */
export function volumeState(metrics) {
  return metrics.bytes > VOLUME_BUDGET.bytes || metrics.maxLine > VOLUME_BUDGET.maxLine
    ? "over"
    : "ok";
}

/**
 * 判一篇规范文档的行数是否越过软预算（规则同 8047）。
 *   · 新增文档（before = null）：不得超过 `limit`（1000 行）；
 *   · 存量文档：基线已过提醒线（`before > remind`）⇒ 不得增长；未过线 ⇒ 以 `limit` 为上限。
 * 删除（after = null）永远不算违规。
 * @param {string} rel 文档相对路径 @param {number | null} before 基线读数（空 = 新增） @param {number | null} after 当前读数（空 = 删除）
 * @returns {{rel: string, before: number | null, after: number | null, ok: boolean, reason: string}}
 */
export function judgeBudget(rel, before, after) {
  const ceiling =
    before === null ? SOFT_BUDGET.limit : before > SOFT_BUDGET.remind ? before : SOFT_BUDGET.limit;
  if (after === null || after <= ceiling) {
    return { rel, before, after, ok: true, reason: "" };
  }
  let reason = `${before} → ${after} 行，超过上限 ${SOFT_BUDGET.limit} 行`;
  if (before === null) {
    reason = `新增文档 ${after} 行 > 上限 ${SOFT_BUDGET.limit} 行`;
  } else if (before > SOFT_BUDGET.remind) {
    reason = `${before} 行已过提醒线 ${SOFT_BUDGET.remind}，不得增长（现 ${after} 行）`;
  }
  return { rel, before, after, ok: false, reason };
}

/**
 * 判一篇规范文档的字节与单行宽度是否越界（19 章 §19.3）。
 *   · 新增文档（基线为空）：单篇 ≤ 200 KB（204_800 字节）且单行 ≤ 300 字符；
 *   · 存量文档：按改动前实测值逐维挂账 —— 基线已超限的维度不得增长（只降不升），
 *     未超限的维度仍以阈值为上限；
 *   · 删除（after = null）永远不算违规。
 * @param {string} rel
 * @param {{bytes: number, maxLine: number} | null} before 基线体量（空 = 新增）
 * @param {{bytes: number, maxLine: number} | null} after 当前体量（空 = 删除）
 * @returns {{rel: string, ok: boolean, reason: string}}
 */
export function judgeVolume(rel, before, after) {
  if (after === null) {
    return { rel, ok: true, reason: "" };
  }
  const bytesCap =
    before === null ? VOLUME_BUDGET.bytes : Math.max(before.bytes, VOLUME_BUDGET.bytes);
  const widthCap =
    before === null ? VOLUME_BUDGET.maxLine : Math.max(before.maxLine, VOLUME_BUDGET.maxLine);
  const reasons = [];
  if (after.bytes > bytesCap) {
    reasons.push(
      before === null
        ? `新增文档 ${after.bytes} 字节 > 单篇上限 ${VOLUME_BUDGET.bytes} 字节（200 KB）`
        : before.bytes > VOLUME_BUDGET.bytes
          ? `单篇 ${before.bytes} → ${after.bytes} 字节，存量挂账不得增长（上限 ${before.bytes} 字节）`
          : `单篇 ${before.bytes} → ${after.bytes} 字节，超过单篇上限 ${VOLUME_BUDGET.bytes} 字节（200 KB）`,
    );
  }
  if (after.maxLine > widthCap) {
    reasons.push(
      before === null
        ? `新增文档单行最长 ${after.maxLine} 字符 > 单行上限 ${VOLUME_BUDGET.maxLine} 字符`
        : before.maxLine > VOLUME_BUDGET.maxLine
          ? `单行最长 ${before.maxLine} → ${after.maxLine} 字符，存量挂账不得增长（上限 ${before.maxLine} 字符）`
          : `单行最长 ${before.maxLine} → ${after.maxLine} 字符，超过单行上限 ${VOLUME_BUDGET.maxLine} 字符`,
    );
  }
  return { rel, ok: reasons.length === 0, reason: reasons.join("；") };
}

/**
 * 读一份文档的体量读数；读不到 ⇒ null（不折成 0）。
 * @param {string} rel @param {string} [root]
 * @returns {{lines: number, bytes: number, maxLine: number} | null}
 */
export function metricsOf(rel, root = ROOT) {
  let text;
  try {
    text = fs.readFileSync(path.join(root, rel), "utf8");
  } catch {
    return null;
  }
  return metricsFromText(text);
}

/**
 * 读一份文档的行数；读不到 ⇒ null。
 * @param {string} rel @param {string} [root] @returns {number | null}
 */
export function linesOf(rel, root = ROOT) {
  const metrics = metricsOf(rel, root);
  return metrics === null ? null : metrics.lines;
}

/**
 * 把名字解析成 `SCOPED_DOCS` 里的一条（前缀 / basename，与 `doc:toc` 同口径）。
 * @param {string} name
 * @returns {{ok: true, rel: string} | {ok: false, reason: string, candidates?: Array<string>}}
 */
export function resolveDoc(name) {
  const raw = String(name).trim().replace(/\.md$/i, "");
  if (raw === "") {
    return { ok: false, reason: "缺少文档名" };
  }
  const docs = SCOPED_DOCS.map((src) => ({ src, key: path.basename(src, ".md") }));
  const exact = docs.find((d) => d.src.replace(/\.md$/i, "") === raw || d.key === raw);
  if (exact) {
    return { ok: true, rel: exact.src };
  }
  const prefixed = docs.filter((d) => d.key.startsWith(raw));
  if (prefixed.length === 1 && prefixed[0]) {
    return { ok: true, rel: prefixed[0].src };
  }
  if (prefixed.length > 1) {
    return {
      ok: false,
      reason: `「${name}」命中 ${prefixed.length} 份文档，不替你挑一份`,
      candidates: prefixed.map((d) => d.key),
    };
  }
  return { ok: false, reason: `「${name}」不在 SCOPED_DOCS 里（本入口只认登记过的文档）` };
}

/**
 * 全量读数（按行数降序），每行附 bytes / maxLine / volumeState。
 * @param {Array<string>} docs 默认 = 预算适用面（规范正文 + 产品规格）
 * @param {string} root 读哪棵树（用例注入一次性目录）
 * @returns {{rows: Array<{rel: string, lines: number, state: string, bytes: number, maxLine: number, volumeState: string}>, missing: Array<string>}}
 */
export function collect(docs = SCOPED_DOCS.filter(inBudgetScope), root = ROOT) {
  /** @type {Array<{rel: string, lines: number, state: string, bytes: number, maxLine: number, volumeState: string}>} */
  const rows = [];
  /** @type {Array<string>} */
  const missing = [];
  for (const rel of docs) {
    const metrics = metricsOf(rel, root);
    if (metrics === null) {
      missing.push(rel);
      continue;
    }
    rows.push({
      ...classify(rel, metrics.lines),
      bytes: metrics.bytes,
      maxLine: metrics.maxLine,
      volumeState: volumeState(metrics),
    });
  }
  rows.sort((a, b) => b.lines - a.lines || a.rel.localeCompare(b.rel));
  return { rows, missing };
}
