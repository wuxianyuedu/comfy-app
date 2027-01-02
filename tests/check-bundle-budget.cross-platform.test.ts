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
  test("gzip 超基线但在容差内：只提示不阻断", ({ repo }) => {
    seedChunks(repo);
    expect(repo.run(["--update"]).code).toBe(0);
    const baselinePath = "scripts/gates/.bundle-budget-baseline.json";
    const base = readMetric(repo, baselinePath);
    // 模拟 CI Linux 构建比基线生成环境多出 98 B gzip（同源码跨 OS 字节级漂移现场）
    base.metric.gzip -= 98;
    repo.write(baselinePath, `${JSON.stringify(base, null, 2)}\n`);
    const r = repo.run();
    expectGateRan(r);
    expect(r.code, r.output).toBe(0);
    expect(r.output).toContain("跨平台测量容差");
    expect(r.output).not.toContain("违规（阻断）");
  });

  test("超出容差的 gzip 增长仍阻断", ({ repo }) => {
    seedChunks(repo);
    expect(repo.run(["--update"]).code).toBe(0);
    const baselinePath = "scripts/gates/.bundle-budget-baseline.json";
    const base = readMetric(repo, baselinePath);
    base.metric.gzip -= 300;
    repo.write(baselinePath, `${JSON.stringify(base, null, 2)}\n`);
    const r = repo.run();
    expectGateRan(r);
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("gzip 总量上升");
    expect(r.output).toContain("超出跨平台测量容差");
  });
});
