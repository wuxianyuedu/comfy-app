import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "gates", "lint-suppression-readout.mjs");

type Report = {
  config: {
    byRule: Array<{ count: number; rule: string }>;
    distinctRules: number;
    offEntries: number;
    overrides: number;
  };
  src: {
    byKind: Record<string, number>;
    directiveLines: number;
    filesWithDirective: number;
    ruleMentions: Array<{ count: number; rule: string }>;
    scannedFiles: number;
  };
};

describe("lint-suppression-readout", () => {
  it("reports src directive totals and config off decomposition", () => {
    const r = spawnSync(process.execPath, [SCRIPT, "--json"], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 120_000,
    });
    expect(r.status, r.stderr || r.stdout).toBe(0);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 测试只校验 JSON 读数形状
    const report = JSON.parse(r.stdout) as Report;

    expect(report.src.scannedFiles).toBeGreaterThan(0);
    expect(report.src.directiveLines).toBeGreaterThanOrEqual(report.src.filesWithDirective);
    expect(report.src.filesWithDirective).toBeGreaterThan(0);
    const kindSum = Object.values(report.src.byKind).reduce((a, b) => a + b, 0);
    expect(kindSum).toBe(report.src.directiveLines);

    const mentionSum = report.src.ruleMentions.reduce((a, x) => a + x.count, 0);
    expect(mentionSum).toBeGreaterThan(0);
    for (const m of report.src.ruleMentions) {
      expect(m.rule.length).toBeGreaterThan(0);
      expect(m.count).toBeGreaterThan(0);
    }

    expect(report.config.overrides).toBeGreaterThan(0);
    expect(report.config.offEntries).toBeGreaterThanOrEqual(report.config.distinctRules);
    const offSum = report.config.byRule.reduce((a, x) => a + x.count, 0);
    expect(offSum).toBe(report.config.offEntries);
    expect(new Set(report.config.byRule.map((x) => x.rule)).size).toBe(report.config.distinctRules);
  });
});
