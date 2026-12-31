/**
 * 分层覆盖率策略的清单 / 生成器口径：
 * 三层清单不重复、覆盖所有 lib 子域、关键文件保持少量；生成器只按实测向上收紧。
 */
// @affected-source src/
import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  normalizeSummaryFiles,
  proposeThreshold,
  renderLayerFile,
} from "../scripts/gates/coverage/sync-thresholds.mjs";
import { COVERAGE_LAYER_GROUPS } from "../scripts/gates/coverage/layer-inventory.mjs";
import { COVERAGE_THRESHOLDS } from "../scripts/gates/coverage/thresholds-layered.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("分层覆盖率门槛清单", () => {
  it("清单键与聚合门槛一一对应，三层不重叠", () => {
    const inventoryKeys = Object.values(COVERAGE_LAYER_GROUPS).flatMap((group) => group.globs);
    expect(new Set(inventoryKeys).size).toBe(inventoryKeys.length);
    expect(Object.keys(COVERAGE_THRESHOLDS).sort()).toEqual(inventoryKeys.sort());
    expect(COVERAGE_LAYER_GROUPS.global.globs).toEqual(["src/**"]);
  });

  it("lib 层覆盖当前所有 src/lib 子域目录", () => {
    const subdomains = readdirSync(path.join(ROOT, "src", "lib"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => `src/lib/${entry.name}/**`)
      .sort();
    expect([...COVERAGE_LAYER_GROUPS.lib.globs].sort()).toEqual(subdomains);
  });

  it("UI 与脚本编排不进入逐文件关键文件层，关键文件保持少量", () => {
    const keyFiles = COVERAGE_LAYER_GROUPS.keyFiles.globs;
    expect(keyFiles.length).toBeGreaterThan(0);
    expect(keyFiles.length).toBeLessThanOrEqual(10);
    expect(
      keyFiles.some((key) => key.startsWith("src/components/") || key.startsWith("scripts/")),
    ).toBe(false);
    expect(keyFiles.every((key) => key.endsWith(".ts") || key.endsWith(".tsx"))).toBe(true);
  });
});

describe("覆盖率门槛同步器纯函数", () => {
  it("按实测值保留余量并向下取整到 5 的倍数", () => {
    expect(proposeThreshold(100)).toBe(95);
    expect(proposeThreshold(95.23)).toBe(90);
    expect(proposeThreshold(82.94)).toBe(75);
    expect(proposeThreshold(74.26)).toBe(70);
    expect(proposeThreshold(0)).toBe(0);
    expect(proposeThreshold(Number.NaN)).toBe(0);
  });

  it("CI 报告的 runner 绝对路径统一归一成仓库相对路径", () => {
    const files = normalizeSummaryFiles({
      total: { lines: { pct: 80 } },
      "/home/runner/work/comfy-app/comfy-app/src/lib/a.ts": { lines: { pct: 90 } },
      "C:\\work\\comfy-app\\src\\server\\b.ts": { lines: { pct: 70 } },
      "src/lib/c.ts": { lines: { pct: 60 } },
    });
    expect(Object.keys(files).sort()).toEqual(["src/lib/a.ts", "src/lib/c.ts", "src/server/b.ts"]);
  });

  it("渲染出的分片保持 COVERAGE_THRESHOLDS 对象字面量供棘轮解析", () => {
    const text = renderLayerFile("global", [
      ["src/**", { lines: 75, functions: 75, statements: 75, branches: 65 }],
    ]);
    expect(text).toContain("export const COVERAGE_THRESHOLDS = {");
    expect(text).toContain('"src/**": {');
    expect(text).toContain("branches: 65,");
  });
});
