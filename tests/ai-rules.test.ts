/**
 * AI 硬规则注册表契约用例：注册表自身、执行者、文档锚点与用例必须一致。
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import { RULES, globToRegExp, selectRules, validateRules } from "../scripts/devtools/ai-rules.mjs";
import { isRecord } from "~/lib/is-record";

const CLI = join(process.cwd(), "scripts", "devtools", "ai-rules.mjs");

describe("ai-rules —— 规则注册表与一致性校验", () => {
  test("36 条规则全部可解析，id 唯一且执行者/文档锚点/用例都在盘上", () => {
    expect(RULES.length).toBe(36);
    const ids = RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    const checked = validateRules(process.cwd());
    expect(checked.problems).toEqual([]);
    expect(checked.ok).toBe(true);
    expect(checked.checked).toBe(36);
  });

  test("触发 glob 按改动面筛选：lib 改动命中 lib 规则，视图改动命中视图规则", () => {
    expect(globToRegExp("src/lib/**").test("src/lib/a.ts")).toBe(true);
    expect(globToRegExp("**/*.md").test("README.md")).toBe(true);
    expect(globToRegExp("src/lib/**").test("src/components/a.tsx")).toBe(false);
    const libRules = selectRules(["src/lib/foo.ts"]).map((rule) => rule.id);
    expect(libRules).toContain("lib-boundaries-and-size");
    expect(libRules).not.toContain("view-layer-no-io");
    const viewRules = selectRules(["src/components/foo.tsx"]).map((rule) => rule.id);
    expect(viewRules).toContain("view-layer-no-io");
    expect(viewRules).toContain("passive-view-no-io");
  });

  test("CLI --check --json 输出单个 JSON 文档并表示一致", () => {
    const child = spawnSync(process.execPath, [CLI, "--check", "--json"], {
      cwd: process.cwd(),
      encoding: "utf8",
    });
    expect(child.status).toBe(0);
    const parsed: unknown = JSON.parse(child.stdout.trim());
    expect(isRecord(parsed)).toBe(true);
    const result = isRecord(parsed) ? parsed : {};
    expect(result["ok"]).toBe(true);
    expect(result["checked"]).toBe(36);
  });

  test("AGENTS.md 是 ≤80 行的路由层，规范阅读表仍在", () => {
    const agents = readFileSync(join(process.cwd(), "AGENTS.md"), "utf8");
    expect(agents.split(/\r?\n/).length).toBeLessThanOrEqual(80);
    expect(agents).toContain("<!-- BEGIN:doc-reading-table -->");
    expect(agents).toContain("pnpm ai:rules");
    expect(agents).toContain("pnpm ai:submit");
    expect(agents).toContain("pnpm ai:finish");
  });
});
