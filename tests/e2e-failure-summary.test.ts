// E2E 失败摘要脚本（ISSUE #6381）：它把 Playwright JSON 里的失败 spec 转成
// GitHub `::error` 注解，让无 GitHub token 的本地读者也能从 check-run annotations
// 看到「哪个 spec 红了」。这里用临时 JSON 夹具真跑一次脚本，钉输出形态。
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "e2e", "summarize-playwright-failures.mjs");

const dirs: Array<string> = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempResultsFile(data: unknown): string {
  const dir = mkdtempSync(path.join(tmpdir(), "e2e-summary-"));
  dirs.push(dir);
  const file = path.join(dir, "results.json");
  writeFileSync(file, JSON.stringify(data), "utf8");
  return file;
}

function runSummary(resultsPath: string) {
  return spawnSync(process.execPath, [SCRIPT], {
    encoding: "utf8",
    env: { ...process.env, COMFY_E2E_RESULTS_JSON: resultsPath },
  });
}

describe("summarize-playwright-failures.mjs（ISSUE #6381）", () => {
  it("把失败 spec 转成 ::error 注解，并打印失败标题", () => {
    const file = tempResultsFile({
      suites: [
        {
          specs: [],
          suites: [
            {
              specs: [
                {
                  file: "e2e/runtime-budget.spec.ts",
                  ok: false,
                  title: "首页首屏读数",
                  tests: [
                    {
                      results: [
                        {
                          status: "failed",
                          error: { message: "loadEventEnd 超出预算\nexpected 700" },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const res = runSummary(file);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("::error file=e2e/runtime-budget.spec.ts");
    expect(res.stdout).toContain("首页首屏读数");
    expect(res.stdout).toContain("loadEventEnd 超出预算");
    expect(res.stdout).toContain("失败 spec：1 个");
  });

  it("没有结果文件也退 0（诊断步骤不改变 E2E 判决）", () => {
    const missing = path.join(tmpdir(), `e2e-summary-missing-${String(Date.now())}.json`);
    const res = runSummary(missing);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("没有");
  });
});
