/**
 * 规范文档里不许有「同一段落连续重复两份」：粘贴 / 合并冲突留下的整段重复
 * 会让条款看起来写了两遍，现有 doc:check 只核占位符与权威源值，抓不到这类形态。
 */
// @affected-source docs/standards/
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const STANDARDS_DIR = path.join(ROOT, "docs/standards");

function paragraphs(text: string): Array<string> {
  return text
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .filter((block) => block !== "");
}

describe("规范文档：连续重复段落", () => {
  it("docs/standards/** 没有连续重复两份的段落（≥ 20 字）", () => {
    const files = readdirSync(STANDARDS_DIR)
      .filter((name) => name.endsWith(".md"))
      .sort();
    const hits: Array<string> = [];
    for (const file of files) {
      const blocks = paragraphs(readFileSync(path.join(STANDARDS_DIR, file), "utf8"));
      for (let i = 1; i < blocks.length; i += 1) {
        const prev = blocks[i - 1];
        const cur = blocks[i];
        if (prev !== undefined && cur !== undefined && prev === cur && cur.length >= 20) {
          hits.push(`${file}: ${cur.slice(0, 60)}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it("夹具：连续重复两份会被抓出，单份与不同段落不误报", () => {
    const block = "以 `**判据一句话**：` 起头的条款由 `pnpm doc:check` 的条款执行者判据判。";
    const dup = `${block}\n\n${block}\n`;
    expect(paragraphs(dup)).toHaveLength(2);
    expect(paragraphs(dup)[0]).toBe(paragraphs(dup)[1]);
    const unique = `${block}\n\n另一段不同的正文。\n`;
    expect(paragraphs(unique)).toHaveLength(2);
  });
});
