/**
 * bundle 预算跨平台测量容差（同源码在 Windows/CI Linux 构建产物字节级漂移）。
 * 主体用例在 tests/check-bundle-budget.test.ts；本文件只覆盖容差分支，避免把主文件推过 R5 行数棘轮。
 */
import { afterAll, defineGateRepo, describe, expectGateRan } from "./helpers/gate-repo";
import { sharedGateRepoTemplate } from "./helpers/shared-gate-repo-template";

const template = sharedGateRepoTemplate(
  { script: "gates/check-bundle-budget.cjs", dirs: [".next/static/chunks"] },
  "bundle-budget-cross-platform",
);
afterAll(() => {
  template.dispose();
});
const { test, expect } = defineGateRepo({ ...template.options, setup: template.copyTo });

function chunk(repo: { write: (r: string, c: string) => void }, name: string, body: string) {
  repo.write(`.next/static/chunks/${name}`, body);
}
function seedChunks(repo: { write: (r: string, c: string) => void }, extra = 0): void {
  for (let i = 0; i < 20 + extra; i++) {
    chunk(repo, `08${String(i).padStart(2, "0")}.js`, `/* chunk ${i} */\n`);
  }
}
function rebuildAllChunks(repo: { write: (r: string, c: string) => void }): void {
  // 同名同数、内容全变（哈希全换）= 跨 OS 重建形态；长度接近，gzip 总量只微漂
  for (let i = 0; i < 20; i++) {
    chunk(repo, `08${String(i).padStart(2, "0")}.js`, `/* block ${i} */\n`);
  }
}

function isBaselineObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function readMetric(
  repo: { read: (r: string) => string },
  p: string,
): { metric: { gzip: number } } {
  const v: unknown = JSON.parse(repo.read(p));
  if (!isBaselineObject(v)) {
    throw new Error("baseline 不是对象");
  }
  const metric: unknown = v["metric"];
  if (!isBaselineObject(metric) || typeof metric["gzip"] !== "number") {
    throw new Error("baseline.metric.gzip 不可读");
  }
  return { metric: { gzip: metric["gzip"] } };
}

describe("check-bundle-budget.cjs（跨平台 gzip 容差）", () => {
  test("全量哈希换名 + 小幅 gzip 漂移：只提示不阻断", ({ repo }) => {
    seedChunks(repo);
    expect(repo.run(["--update"]).code).toBe(0);
    const baselinePath = "scripts/gates/.bundle-budget-baseline.json";
    const base = readMetric(repo, baselinePath);
    rebuildAllChunks(repo);
    // 基线 gzip 略低于重建后实际值，制造 +98B 级小幅超出（在容差内）
    base.metric.gzip -= 98;
    repo.write(baselinePath, `${JSON.stringify(base, null, 2)}\n`);
    const r = repo.run();
    expectGateRan(r);
    expect(r.code, r.output).toBe(0);
    expect(r.output).toContain("跨平台测量容差");
    expect(r.output).toContain("内容哈希大规模换名");
    expect(r.output).not.toContain("违规（阻断）");
  });

  test("全量哈希换名但超出容差：仍阻断", ({ repo }) => {
    seedChunks(repo);
    expect(repo.run(["--update"]).code).toBe(0);
    const baselinePath = "scripts/gates/.bundle-budget-baseline.json";
    const base = readMetric(repo, baselinePath);
    rebuildAllChunks(repo);
    base.metric.gzip -= 300;
    repo.write(baselinePath, `${JSON.stringify(base, null, 2)}\n`);
    const r = repo.run();
    expectGateRan(r);
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("gzip 总量上升");
    expect(r.output).toContain("超出跨平台测量容差");
  });

  test("小幅 gzip 上涨但无大规模换名：仍按真实增长阻断", ({ repo }) => {
    seedChunks(repo);
    expect(repo.run(["--update"]).code).toBe(0);
    const baselinePath = "scripts/gates/.bundle-budget-baseline.json";
    const base = readMetric(repo, baselinePath);
    // 只改 1 个 chunk（不是跨 OS 全量重建），即使涨幅很小也不吞
    chunk(repo, "0800.js", `/* chunk 0 grew a bit */\n`);
    base.metric.gzip -= 29;
    repo.write(baselinePath, `${JSON.stringify(base, null, 2)}\n`);
    const r = repo.run();
    expectGateRan(r);
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("gzip 总量上升");
    expect(r.output).not.toContain("内容哈希大规模换名");
  });
});
