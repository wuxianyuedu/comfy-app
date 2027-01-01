/**
 * tests/harness/dependency-direction.test.ts — harness 不得反向依赖那四份已迁走的旧基建设施。
 *
 * `tests/harness` 是统一测试脚手架的公开入口：渲染 / MSW / 测试 router 与数据面的实现都已住在
 * harness 自己这里，`tests/helpers` 下那四份同名模块只剩 `@deprecated` 转发层。一旦 harness 再去
 * import 它们，实现就重新落回 `tests/helpers`、目录双轨会悄悄长回来 —— 这条用例把它钉成结构不变量。
 *
 * 其余 `tests/helpers/**` 是共享专项夹具（`trpc` 的 ctx 构造、`git-sandbox-env` 的 git 隔离），
 * harness 可以用，但**只能**用登记在册的那几份；多出一条依赖就点名（fail-closed）。
 */
// 本用例运行期用 readdir 遍历 `tests/harness` 做全目录断言（不是 import）——显式登记给
// 「受影响用例」增量面：
// @affected-source tests/
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const HARNESS_DIR = path.join(ROOT, "tests", "harness");

/** 已迁入 harness 的四份旧入口：`tests/helpers` 侧只许留下转发层，不许被 harness 引回来。 */
const MIGRATED_LEGACY = [
  "tests/helpers/test-db",
  "tests/helpers/render-with-providers",
  "tests/helpers/trpc-msw",
  "tests/helpers/test-trpc",
];

/** harness 允许依赖的 `tests/helpers/**` 专项夹具（共享基础设施，不属于上面那四份）。 */
const ALLOWED_HELPER_DEPS = ["tests/helpers/git-sandbox-env", "tests/helpers/trpc"];

/** harness 下的实现文件（非用例）：判据只看实现层的依赖方向。 */
function harnessImplementationFiles(): Array<string> {
  return readdirSync(HARNESS_DIR)
    .filter((entry) => /\.(?:ts|tsx)$/.test(entry) && !entry.includes(".test."))
    .map((entry) => `tests/harness/${entry}`)
    .sort();
}

/** 一份源码里的相对依赖（静态 import / export-from），解析成仓库相对模块路径（去扩展名）。 */
function relativeDepsOf(rel: string): Array<string> {
  const text = readFileSync(path.join(ROOT, rel), "utf8");
  const source = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const specs: Array<string> = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specs.push(node.moduleSpecifier.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specs
    .filter((spec) => spec.startsWith("."))
    .map((spec) =>
      path.posix
        .normalize(path.posix.join(path.posix.dirname(rel), spec))
        .replace(/\.(?:ts|tsx|mts|js|mjs)$/, ""),
    );
}

describe("harness 依赖方向（实现只许住在 harness 里）", () => {
  it("harness 实现不 import 已迁入的那四份旧入口", () => {
    const hits = harnessImplementationFiles().flatMap((rel) =>
      relativeDepsOf(rel)
        .filter((dep) => MIGRATED_LEGACY.includes(dep))
        .map((dep) => `${rel} → ${dep}`),
    );
    expect(
      hits,
      "这四份实现已迁进 `tests/harness`：再从这里 import 它们，`tests/helpers` 就又变回实现层 —— 直接引 harness 内那份模块。",
    ).toEqual([]);
  });

  it("harness 对 tests/helpers/** 的依赖只有登记在册的专项夹具", () => {
    const deps = new Set(
      harnessImplementationFiles().flatMap((rel) =>
        relativeDepsOf(rel).filter((dep) => dep.startsWith("tests/helpers")),
      ),
    );
    expect(
      [...deps].sort(),
      "harness 新依赖了一份 `tests/helpers/**`：要么把实现搬进 harness，要么确认它确属共享专项夹具后再登记到 ALLOWED_HELPER_DEPS。",
    ).toEqual([...ALLOWED_HELPER_DEPS].sort());
  });

  it("tests/helpers 下那四份只剩转发层（实现不在旧路径）", () => {
    const files = [
      "tests/helpers/test-db.ts",
      "tests/helpers/render-with-providers.tsx",
      "tests/helpers/test-trpc.ts",
      "tests/helpers/trpc-msw.ts",
    ];
    const stillImplements = files.filter((rel) => {
      const text = readFileSync(path.join(ROOT, rel), "utf8");
      return !/export\s*(?:\*|\{[\s\S]*?\})\s*from\s*"\.\.\/harness\//.test(text);
    });
    expect(
      stillImplements,
      "旧入口应只是 `@deprecated` 转发层（唯一实现在 `tests/harness`）—— 转发层缺失说明实现又回填了旧路径。",
    ).toEqual([]);
  });
});
