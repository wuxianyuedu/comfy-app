import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");

/** CI 不自动重试 E2E：重试会把第一次失败的 flaky 用例洗成绿色，且 trace 必须在首次失败时保留。 */
describe("Playwright 重试与追踪策略", () => {
  const config = readFileSync(path.join(ROOT, "playwright.config.ts"), "utf8");

  it("本地与 CI 的 retries 都固定为 0", () => {
    expect(config).toContain("retries: 0,");
    expect(config).not.toMatch(/retries:\s*process\.env/);
  });

  it("trace 在第一次失败就保留（不再依赖 on-first-retry）", () => {
    expect(config).toContain('trace: "retain-on-failure"');
    expect(config).not.toContain('trace: "on-first-retry"');
  });
});
