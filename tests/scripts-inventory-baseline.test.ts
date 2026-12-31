/**
 * scripts 入口盘点基线的收紧 / 放宽契约：规模数只作趋势读数（超出快照不判红，
 * 新增脚本不必上调基线）；硬判据仍拦「无引用/仅自身用例候选」与「独立工具登记残缺」。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  checkInventory,
  readBaseline,
  registryProblems,
} from "../scripts/devtools/scripts-inventory.mjs";

type ProblemRow = {
  callers: Array<string>;
  docs: Array<string>;
  entrySources: Array<string>;
  lines: number;
  mtime: string;
  path: string;
  stage: string;
  status: string;
  tests: Array<string>;
  why: string;
};

function baseInventory(overrides: {
  measured?: Record<string, number>;
  problems?: Array<ProblemRow>;
  registryProblems?: Array<string>;
}) {
  return {
    measured: overrides.measured ?? {
      scriptFiles: 10,
      scriptLines: 100,
      gateFiles: 2,
      packageScripts: 5,
    },
    trend: { scriptFiles: 8, scriptLines: 80, gateFiles: 2, packageScripts: 5 },
    problems: overrides.problems ?? [],
    registryProblems: overrides.registryProblems ?? [],
    rows: [],
  };
}

describe("scripts 入口盘点 —— 基线收紧 / 放宽行为", () => {
  it("规模超过快照不判红（趋势读数，新增脚本不用上调基线）", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const inv = baseInventory({
        measured: { scriptFiles: 999, scriptLines: 999_999, gateFiles: 999, packageScripts: 999 },
      });
      expect(checkInventory(inv)).toBe(0);
      expect(log.mock.calls.flat().join("\n")).toContain("仅读数");
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });

  it("无引用/仅自身用例候选仍在 → 硬判据判红", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const row: ProblemRow = {
        path: "scripts/gates/dead.mjs",
        stage: "本地 / 平台门禁",
        status: "unreferenced",
        why: "无真实调用者，也未登记为独立工具",
        lines: 3,
        mtime: "2027-01-01",
        entrySources: [],
        callers: [],
        tests: [],
        docs: [],
      };
      expect(checkInventory(baseInventory({ problems: [row] }))).toBe(1);
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });

  it("独立工具登记指向缺文件或理由过短 → registryProblems 报出并判红", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scripts-inv-regcheck-"));
    try {
      fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
      fs.writeFileSync(path.join(dir, "scripts/ok.mjs"), "export const ok = 1;\n");
      const baseline = {
        trend: { scriptFiles: 1, scriptLines: 1, gateFiles: 0, packageScripts: 0 },
        independent: [
          { path: "scripts/ok.mjs", kind: "独立工具", why: "按需手跑的一次性运维入口" },
          { path: "scripts/missing.mjs", kind: "独立工具", why: "按需手跑的一次性运维入口" },
          { path: "scripts/ok.mjs", kind: "独立工具", why: "短" },
        ],
      };
      const bad = registryProblems(dir, baseline);
      expect(bad.some((line) => line.includes("missing.mjs"))).toBe(true);
      expect(bad.some((line) => line.includes("缺少理由"))).toBe(true);

      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        expect(checkInventory(baseInventory({ registryProblems: bad }))).toBe(1);
      } finally {
        log.mockRestore();
        error.mockRestore();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("旧版 max 基线格式不再接受（防止退回规模上限硬闸）", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scripts-inv-oldbase-"));
    try {
      fs.mkdirSync(path.join(dir, "scripts/devtools"), { recursive: true });
      fs.writeFileSync(
        path.join(dir, "scripts/devtools/.scripts-inventory-baseline.json"),
        JSON.stringify({ schemaVersion: 1, max: { scriptFiles: 1 }, independent: [] }),
      );
      expect(() => readBaseline(dir)).toThrow(/trend/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
