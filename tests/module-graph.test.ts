/**
 * `scripts/gates/scan/module-graph.mjs` 的识别面：静态 import / 裸副作用 / 再导出（值 vs type）/
 * 字面量动态 import() 与 require() / 模板串说明符（含 `${}` 时标 unresolved）。
 */
import { describe, expect, it } from "vitest";

import { parseImports } from "../scripts/gates/scan/module-graph.mjs";

describe("module-graph.parseImports 的识别面", () => {
  it("收静态 import、裸副作用 import、再导出；export type 归类型边", () => {
    const got = parseImports(`
import a, { b } from "./a";
import "./side-effect";
export { c } from "./c";
export * from "./d";
export type { T } from "./types";
const lazy = () => import("./lazy");
const mod = require("./cjs");
const tpl = import(\`./tpl\`);
const dyn = (name: string) => import(\`./dir/\${name}\`);
`);
    expect(got).toContainEqual({ clause: "a, { b }", spec: "./a" });
    expect(got).toContainEqual({ clause: "", spec: "./side-effect" });
    expect(got).toContainEqual({ clause: "export { c }", spec: "./c" });
    expect(got).toContainEqual({ clause: "export *", spec: "./d" });
    expect(got).toContainEqual({ clause: "type { T }", spec: "./types" });
    expect(got).toContainEqual({ clause: "dynamic", spec: "./lazy" });
    expect(got).toContainEqual({ clause: "dynamic", spec: "./cjs" });
    expect(got).toContainEqual({ clause: "dynamic", spec: "./tpl" });
    expect(got).toContainEqual({
      clause: "dynamic",
      spec: "./dir/${name}",
      unresolved: true,
    });
  });

  it("注释里的 import / export / require 不进图（stripComments 之后才解析）", async () => {
    const { stripComments } = await import("../scripts/gates/scan/module-graph.mjs");
    const stripped = stripComments(`
// import x from "./comment-only";
/* require("./commented") */
export const real = 1;
`);
    expect(parseImports(stripped)).toEqual([]);
  });
});
