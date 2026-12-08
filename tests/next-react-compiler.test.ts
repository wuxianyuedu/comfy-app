// `next.config.js` 的 React Compiler 契约（ISSUE #6333）。
//
// Next 16 起 `reactCompiler` 是顶层稳定键；开启后 Next 用 SWC 先筛相关文件、
// 再经 Babel 插件编译组件。两个容易静默打掉的条件：
//   ① `babel-plugin-react-compiler` 必须在 devDependencies 里（缺它构建期才报）；
//   ② 开关必须写在顶层，不是 `experimental.reactCompiler`（16 起已迁移）。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");

describe("next.config.js React Compiler 契约（ISSUE #6333）", () => {
  it("顶层开启 reactCompiler（不是 experimental.reactCompiler）", () => {
    const source = readFileSync(path.join(ROOT, "next.config.js"), "utf8");
    expect(source).toMatch(/^\s{2}reactCompiler:\s*true,\s*$/mu);
    expect(source).not.toMatch(/experimental\.reactCompiler/u);
  });

  it("devDependencies 里有 babel-plugin-react-compiler", () => {
    const pkg = readFileSync(path.join(ROOT, "package.json"), "utf8");
    const m = /"devDependencies"\s*:\s*\{(?<body>[^}]*)\}/u.exec(pkg);
    expect(m?.groups?.body, "package.json 里找不到 devDependencies").toBeTruthy();
    expect(m?.groups?.body ?? "").toContain('"babel-plugin-react-compiler"');
  });
});
