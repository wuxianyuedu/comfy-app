/**
 * 测试分层（＃7913）：unit / integration / gate 的归属、默认命令与配置接线。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { isRecord } from "~/lib/is-record";

import {
  classifyAll,
  classifyTestFile,
  collectE2eSpecs,
  collectTestFiles,
  isE2eSpec,
} from "../scripts/affected-tests/test-layers.mjs";
import { layerProjects } from "../scripts/affected-tests/vitest-layer-config.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("测试分层分类（＃7913）", () => {
  it("按路径与脚本引用识别 gate 用例", () => {
    expect(classifyTestFile("tests/check-file-structure.test.ts", "")).toBe("gate");
    expect(classifyTestFile("tests/ship/foo.test.ts", "")).toBe("gate");
    expect(
      classifyTestFile("tests/foo.test.ts", 'import x from "../scripts/gates/check-x.cjs"'),
    ).toBe("gate");
  });

  it("integration 接住真实 tRPC / SQLite / API 用例，其余落 unit", () => {
    expect(classifyTestFile("tests/integration/render.test.tsx", "")).toBe("integration");
    expect(classifyTestFile("src/server/api/trpc.test.ts", "")).toBe("integration");
    expect(classifyTestFile("src/app/api/logs/route.test.ts", "")).toBe("integration");
    expect(
      classifyTestFile("src/components/studio/models/ModelLibrary.integration.test.tsx", ""),
    ).toBe("integration");
    expect(classifyTestFile("src/lib/format.test.ts", "")).toBe("unit");
    expect(classifyTestFile("tests/ConsistencyPanel.test.tsx", "")).toBe("unit");
  });

  it("磁盘上的每个用例恰好落在一层，且三层都非空", () => {
    const all = classifyAll(ROOT);
    const disk = collectTestFiles(ROOT);
    const merged = [...all.unit, ...all.integration, ...all.gate].sort();
    expect(merged).toEqual([...disk].sort());
    expect(new Set(merged).size).toBe(merged.length);
    expect(all.unit.length).toBeGreaterThan(0);
    expect(all.integration.length).toBeGreaterThan(0);
    expect(all.gate.length).toBeGreaterThan(0);
  });

  it("e2e 的 Playwright spec 不进 vitest 三层（两层枚举互不重叠，盘上确有 spec）", () => {
    const vitestFiles = new Set(collectTestFiles(ROOT));
    const specs = collectE2eSpecs(ROOT);
    expect(specs.length).toBeGreaterThan(0);
    expect(specs.every((rel) => rel.startsWith("e2e/") && rel.endsWith(".spec.ts"))).toBe(true);
    expect(specs.some((rel) => vitestFiles.has(rel))).toBe(false);
    expect(specs).toContain("e2e/critical-flows.spec.ts");
    expect(isE2eSpec("e2e/a.spec.ts")).toBe(true);
    expect(isE2eSpec("tests/a.test.ts")).toBe(false);
  });

  it("默认快速配置只含 unit + integration，不含任何 gate 用例", () => {
    const all = classifyAll(ROOT);
    const projects = layerProjects(["unit", "integration"], { root: ROOT, domGlobs: [] });
    const included = projects.flatMap((project) => project.test.include);
    const gateSet = new Set(all.gate);
    expect(included.some((rel) => gateSet.has(rel))).toBe(false);
    expect(included).toEqual(
      expect.arrayContaining(
        all.unit.map((rel) => rel.replaceAll(/(?<char>[\\[\]{}()*?])/g, String.raw`\$<char>`)),
      ),
    );
  });

  it("package.json 暴露分层命令，默认 test 走快速配置", () => {
    const parsed: unknown = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const scripts = isRecord(parsed) && isRecord(parsed["scripts"]) ? parsed["scripts"] : {};
    expect(scripts["test"]).toContain("vitest.fast.config.ts");
    expect(scripts["test:unit"]).toContain("vitest.unit.config.ts");
    expect(scripts["test:integration"]).toContain("vitest.integration.config.ts");
    expect(scripts["test:gates"]).toContain("vitest.gates.config.ts");
    expect(scripts["test:e2e"]).toBeTruthy();
  });
});
