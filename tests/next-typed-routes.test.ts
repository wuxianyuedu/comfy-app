// `next.config.js` 的 typedRoutes 契约（ISSUE #6324）。
//
// Next 16 把 `typedRoutes` 从 experimental 提升为顶层稳定键：开启后 Link /
// router.push 的内部路由按生成的路由表做编译期校验。它依赖两件容易被静默打掉的事：
//   ① `next typegen` 必须在 `tsc` 之前生成 `.next/types`（干净检出的 CI 没有 dev
//      生成的 `.next/dev/types`）；
//   ② `.next/types/**/*.ts` 必须在 tsconfig 的 include 面里，否则生成的
//      `link.d.ts`（declare module 'next/link'）根本进不了程序，开关看起来开了、
//      实际零校验。
//
// 判据用源码文本（与 `next-config-turbopack-cache.test.ts` 同一套风格），不 import
// 配置模块——后者会连带执行 env 推导与 CI 槽分支。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");

describe("next.config.js typedRoutes 契约（ISSUE #6324）", () => {
  it("顶层开启 typedRoutes", () => {
    const source = readFileSync(path.join(ROOT, "next.config.js"), "utf8");
    expect(source).toMatch(/^\s{2}typedRoutes:\s*true,\s*$/mu);
  });

  it("typecheck 的顺序是「清陈旧 → next typegen → tsc」", () => {
    const pkg = readFileSync(path.join(ROOT, "package.json"), "utf8");
    const m = /"typecheck"\s*:\s*"(?<script>[^"]*)"/u.exec(pkg);
    expect(m?.groups?.["script"], "package.json 里找不到 typecheck 脚本").toBeTruthy();
    const script = m?.groups?.["script"] ?? "";
    const cleanAt = script.indexOf("next-types-clean.mjs");
    const typegenAt = script.indexOf("next typegen");
    const tscAt = script.indexOf("tsc --noEmit");
    expect(cleanAt, "typecheck 里没有 next-types-clean.mjs").toBeGreaterThanOrEqual(0);
    expect(typegenAt, "typecheck 里没有 next typegen").toBeGreaterThan(cleanAt);
    expect(tscAt, "typecheck 里没有 tsc --noEmit").toBeGreaterThan(typegenAt);
  });

  it("tsconfig 的 include 面覆盖 .next/types（生成的路由类型进得了 tsc）", () => {
    const tsconfig = readFileSync(path.join(ROOT, "tsconfig.json"), "utf8");
    expect(tsconfig).toContain('".next/types/**/*.ts"');
  });

  it("PR 档在 tsc 之前生成路由类型（#6327：执行者不许绕过 package 脚本）", () => {
    const workflow = readFileSync(path.join(ROOT, ".github/workflows/pr-gate.yml"), "utf8");
    const typegenAt = workflow.indexOf("next typegen");
    const tscAt = workflow.indexOf("ci-run-tool.mjs tsc --noEmit");
    expect(typegenAt, "pr-gate.yml 里没有 next typegen").toBeGreaterThanOrEqual(0);
    expect(tscAt, "pr-gate.yml 里没有 ci-run-tool.mjs tsc --noEmit").toBeGreaterThan(typegenAt);
  });
});
