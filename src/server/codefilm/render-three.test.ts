/**
 * dev Turbopack 模块图形态（ISSUE #5366）：esbuild 原生包不能进静态 import 图，
 * 否则 Turbopack 会把 @esbuild/win32-x64 的 README.md / esbuild.exe 当模块 ⇒ dev 全路由 500。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SOURCE = path.join(process.cwd(), "src", "server", "codefilm", "render-three.ts");

describe("render-three 的 esbuild 加载形态", () => {
  it("esbuild 走运行时 createRequire，不在顶层静态 import（Turbopack 兼容）", () => {
    const source = readFileSync(SOURCE, "utf8");
    expect(source).toContain("createRequire(import.meta.url)");
    expect(source).toContain('nodeRequire("esbuild")');
    expect(source).not.toMatch(/import\s+\*\s+as\s+esbuild\s+from\s+["']esbuild["']/);
  });

  it("加载后经形状守卫才调用 build，类型导入不产生运行时依赖", () => {
    const source = readFileSync(SOURCE, "utf8");
    expect(source).toContain('import type { BuildOptions, BuildResult } from "esbuild"');
    expect(source).toContain("isEsbuildModule(loaded)");
  });
});
