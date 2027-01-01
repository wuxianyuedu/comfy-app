import { defineGateRepo, expectGateRan } from "./helpers/gate-repo";

/** 拼出临时仓库夹具里的 import 行，避免被本仓的旧入口扫描当成真实站点。 */
function importLine(spec: string): string {
  return ["import { x } from ", JSON.stringify(spec), ";"].join("");
}

const { test, expect } = defineGateRepo({
  script: "gates/check-legacy-test-helpers.cjs",
  dirs: ["tests"],
  setup: (repo) => {
    repo.write("tests/helpers/test-db.ts", ["export", "const x = 1;", ""].join("\n"));
    repo.write(
      "tests/sample.test.ts",
      [importLine("./helpers/test-db"), 'it("seed", () => {});', ""].join("\n"),
    );
    repo.write(
      "tests/harness-adopter.test.ts",
      [importLine("./harness"), 'it("harness", () => {});', ""].join("\n"),
    );
    repo.git("init", "-q");
    repo.git("add", "-A");
    repo.commit("seed");
  },
});

test("新增文件引用旧测试基建被阻断并点名文件", ({ repo }) => {
  repo.write(
    "tests/fresh.test.ts",
    [importLine("./helpers/test-db"), 'it("x", () => {});', ""].join("\n"),
  );
  repo.git("add", "tests/fresh.test.ts");
  const r = repo.run(["--staged"]);
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("tests/fresh.test.ts");
  expect(r.output).toContain("tests/helpers/test-db");
});

test("已有文件把旧入口引用改少或挪行不误报", ({ repo }) => {
  repo.write(
    "tests/sample.test.ts",
    ["const moved = 1;", "", importLine("./helpers/test-db"), 'it("x", () => {});', ""].join("\n"),
  );
  repo.git("add", "tests/sample.test.ts");
  const moved = repo.run(["--staged"]);
  expectGateRan(moved);
  expect(moved.code, moved.output).toBe(0);

  repo.write(
    "tests/sample.test.ts",
    ['import { x } from "./harness";', 'it("x", () => { void x; });', ""].join("\n"),
  );
  repo.git("add", "tests/sample.test.ts");
  const less = repo.run(["--staged"]);
  expectGateRan(less);
  expect(less.code, less.output).toBe(0);
});

test("同一文件重复新增旧入口引用按计数增长判红", ({ repo }) => {
  repo.write(
    "tests/sample.test.ts",
    [
      importLine("./helpers/test-db"),
      importLine("./helpers/trpc-msw"),
      'it("x", () => {});',
      "",
    ].join("\n"),
  );
  repo.git("add", "tests/sample.test.ts");
  const r = repo.run(["--staged"]);
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("原 1 处 → 现 2 处");
});

test("注释与字符串里的旧入口文本不计数", ({ repo }) => {
  repo.write(
    "tests/sample.test.ts",
    [
      importLine("./helpers/test-db"),
      `// ${importLine("./helpers/trpc-msw")}`,
      `const fixture = ${JSON.stringify(importLine("./helpers/test-trpc"))};`,
      'it("x", () => { void fixture; });',
      "",
    ].join("\n"),
  );
  repo.git("add", "tests/sample.test.ts");
  const r = repo.run(["--staged"]);
  expectGateRan(r);
  expect(r.code, r.output).toBe(0);
});

test("tests/helpers 下的测试文件不享受整目录豁免", ({ repo }) => {
  repo.write(
    "tests/helpers/fresh.test.ts",
    [importLine("./test-db"), 'it("x", () => {});', ""].join("\n"),
  );
  repo.git("add", "tests/helpers/fresh.test.ts");
  const r = repo.run(["--staged"]);
  expectGateRan(r);
  expect(r.code).toBe(1);
  expect(r.output).toContain("tests/helpers/fresh.test.ts");
});

test("--report 输出存量与 harness 采用量读数且恒绿", ({ repo }) => {
  const r = repo.run(["--report"]);
  expectGateRan(r);
  expect(r.code, r.output).toBe(0);
  expect(r.output).toContain("存量读数");
  expect(r.output).toContain("旧测试基建引用 1 处 / 1 份文件");
  expect(r.output).toContain("harness 采用量 1 处 / 1 份文件");
});
