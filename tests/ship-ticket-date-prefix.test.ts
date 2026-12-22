/**
 * 日期前缀碎片（`YYYY-MM-DD-*.md`）与 `0-` 碎片都按无号读；只有 `<号>-` 才产生「单子：#N」。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { ticketReading } from "../scripts/ship/ship-ticket.mjs";

function makeRoot(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "ship-ticket-"));
  mkdirSync(path.join(root, "changelog.d"), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(root, "changelog.d", name), content, "utf8");
  }
  return root;
}

describe("ticketReading：日期前缀与 0- 前缀按无号读", () => {
  it("日期前缀碎片 ⇒ 无号且计入无号碎片数量，不念单子号", () => {
    const root = makeRoot({ "2026-12-21-code-quality-standard.md": "## Added\n\n- x\n" });
    try {
      const reading = ticketReading({
        root,
        fragments: ["changelog.d/2026-12-21-code-quality-standard.md"],
      });
      expect(reading.numbers).toEqual([]);
      expect(reading.anonymous).toEqual(["2026-12-21-code-quality-standard.md"]);
      const text = reading.lines.join("\n");
      expect(text).not.toContain("单子：#");
      expect(text).toContain("无号碎片 1 份");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("0- 前缀碎片 ⇒ 无号", () => {
    const root = makeRoot({ "0-chore.md": "## Added\n\n- x\n" });
    try {
      const reading = ticketReading({ root, fragments: ["changelog.d/0-chore.md"] });
      expect(reading.numbers).toEqual([]);
      expect(reading.anonymous).toEqual(["0-chore.md"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("号前缀碎片 ⇒ 照旧读出单号", () => {
    const root = makeRoot({ "1234-feat.md": "## Added\n\n- x\n" });
    try {
      const reading = ticketReading({ root, fragments: ["changelog.d/1234-feat.md"] });
      expect(reading.numbers).toEqual([1234]);
      expect(reading.anonymous).toEqual([]);
      expect(reading.lines.join("\n")).toContain("单子：#" + "1234");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
