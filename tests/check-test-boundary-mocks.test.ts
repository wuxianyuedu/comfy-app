import { defineGateRepo, expectGateRan } from "./helpers/gate-repo";

/** 拼出临时仓库夹具里的 `vi.mock(...)` 调用行，避免被本仓的死 mock 扫描当成真实站点。 */
function mockLine(target: string, factory = "() => ({})"): string {
  return ["vi", ".mock(", JSON.stringify(target), ", ", factory, ");"].join("");
}

const { test, expect } = defineGateRepo({
  script: "gates/check-test-boundary-mocks.cjs",
  dirs: ["src/lib"],
  setup: (repo) => {
    repo.write("src/lib/business.ts", "export const business = 1;\n");
    repo.write("src/lib/legacy.ts", "export const legacy = 1;\n");
    repo.write(
      "src/lib/business.test.ts",
      ['import { it } from "vitest";', mockLine("~/lib/legacy"), 'it("seed", () => {});', ""].join(
        "\n",
      ),
    );
    repo.git("init", "-q");
    repo.git("add", "-A");
    repo.commit("seed");
  },
});

test("新增允许的边界 mock（数据库 / 外部模块）与注释、夹具字符串中的 mock 文本放行", ({ repo }) => {
  repo.write(
    "src/lib/business.test.ts",
    [
      'import { it } from "vitest";',
      mockLine("~/lib/legacy"),
      mockLine("~/server/db", "() => ({ db: {} })"),
      mockLine("node:fs"),
      `// ${mockLine("~/lib/commented")}`,
      `const fixture = ${JSON.stringify(mockLine("~/lib/in-string"))};`,
      'it("ok", () => { void fixture; });',
      "",
    ].join("\n"),
  );
  repo.git("add", "src/lib/business.test.ts");
  const r = repo.run(["--staged"]);
  expectGateRan(r);
  expect(r.code, r.output).toBe(0);
});

test("已有测试文件新增业务模块 vi.mock 被阻断并点名目标", ({ repo }) => {
  repo.write(
    "src/lib/business.test.ts",
    [
      'import { it } from "vitest";',
      mockLine("~/lib/legacy"),
      mockLine("~/lib/business"),
      'it("bad", () => {});',
      "",
    ].join("\n"),
  );
  repo.git("add", "src/lib/business.test.ts");
  const r = repo.run(["--staged"]);
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("src/lib/business.test.ts");
  expect(r.output).toContain("src/lib/business");
});

test("新增测试文件里的业务模块 vi.mock 被阻断", ({ repo }) => {
  repo.write(
    "src/lib/new.test.tsx",
    [mockLine("~/lib/business"), mockLine("./legacy"), ""].join("\n"),
  );
  repo.git("add", "src/lib/new.test.tsx");
  const r = repo.run(["--staged"]);
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("src/lib/new.test.tsx");
});

test("挪动已有业务 mock 行或删除存量不误报", ({ repo }) => {
  repo.write(
    "src/lib/business.test.ts",
    ["const moved = 1;", "", mockLine("~/lib/legacy"), ""].join("\n"),
  );
  repo.git("add", "src/lib/business.test.ts");
  const moved = repo.run(["--staged"]);
  expectGateRan(moved);
  expect(moved.code, moved.output).toBe(0);

  repo.write("src/lib/business.test.ts", "const clean = 1;\n");
  repo.git("add", "src/lib/business.test.ts");
  const removed = repo.run(["--staged"]);
  expectGateRan(removed);
  expect(removed.code, removed.output).toBe(0);
});

test("同一业务目标重复新增计数也算增长", ({ repo }) => {
  repo.write(
    "src/lib/business.test.ts",
    [mockLine("~/lib/legacy"), mockLine("~/lib/legacy", "async () => ({})"), ""].join("\n"),
  );
  repo.git("add", "src/lib/business.test.ts");
  const r = repo.run(["--staged"]);
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("原 1 处 → 现 2 处");
});

test("--report 输出例行读数且恒绿", ({ repo }) => {
  const r = repo.run(["--report"]);
  expectGateRan(r);
  expect(r.code, r.output).toBe(0);
  expect(r.output).toContain("存量读数");
});

test("--report 读工作树当前内容，不逐文件回放索引里的旧版本", ({ repo }) => {
  repo.write(
    "src/lib/business.test.ts",
    ['import { it } from "vitest";', mockLine("~/lib/business"), 'it("now", () => {});', ""].join(
      "\n",
    ),
  );
  // 故意不暂存：索引里仍是 seed 的 legacy mock，工作树已是 business mock。
  const r = repo.run(["--report"]);
  expectGateRan(r);
  expect(r.code, r.output).toBe(0);
  expect(r.output).toContain("business");
  expect(r.output).not.toContain("legacy");
});
