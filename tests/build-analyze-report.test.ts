// 构建期 bundle 报告契约（ISSUE #6251）。
//
// 16.5 起 Turbopack 支持 `next build --analyze`：报告直接随生产构建产出，落
// `.next/diagnostics/analyze/`（`index.html` 是分析 UI，`data/` 是逐路由数据与快照）。
// 本仓此前只有手动 `pnpm analyze` 与总量预算（`check-bundle-budget`），没有逐路由报告；
// 这里钉住「构建链必须带 --analyze」与「文档写明报告落点」，防止下一轮改 build 脚本时
// 把它悄悄摘掉（摘掉不会红任何现有判据，只是报告消失）。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");

describe("构建链产出 bundle 报告（ISSUE #6251）", () => {
  it("package.json 的 build 对 next build 带 --analyze", () => {
    /* 读源码文本而不是 `JSON.parse` 后做类型断言：本仓的 `no-unsafe-*` 规则会把
     * 「从 any 断言成某个形状」判红（CI 实测这条正是这么红的），而这里要守的只是
     * 「build 那一行以 next build --analyze 开头」。 */
    const pkg = readFileSync(path.join(ROOT, "package.json"), "utf8");
    expect(pkg, "构建脚本里没有 next build --analyze").toContain('"build": "next build --analyze');
  });

  it("launch-and-build.md 写明报告落点 .next/diagnostics/analyze", () => {
    const doc = readFileSync(path.join(ROOT, "docs/standards/launch-and-build.md"), "utf8");
    expect(doc).toContain(".next/diagnostics/analyze");
  });
});
