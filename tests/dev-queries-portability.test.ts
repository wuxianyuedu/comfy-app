/**
 * `docs/guides/DEV-QUERIES.md` 的可移植性守门：
 * 示例必须能从仓库根的 `pnpm` 脚本或跨平台 Node 入口直接照抄，不能再退回 POSIX-only shell 构造。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const doc = readFileSync(join(process.cwd(), "docs", "guides", "DEV-QUERIES.md"), "utf8");

describe("DEV-QUERIES —— 跨平台示例", () => {
  test("不再出现未加跨平台说明的 POSIX-only 构造（管道过滤 / rm -rf / while read / grep 递归）", () => {
    expect(doc).not.toMatch(/\|\s*grep\b/);
    expect(doc).not.toMatch(/\brm -rf\b/);
    expect(doc).not.toMatch(/\bwhile IFS=\b/);
    expect(doc).not.toMatch(/\bgrep -[rEn]/);
  });

  test("给出并点名跨平台入口 `pnpm dev:query` 的子命令", () => {
    expect(doc).toContain("pnpm dev:query type-errors");
    expect(doc).toContain("pnpm dev:query find");
    expect(doc).toContain("pnpm dev:query scripts");
    expect(doc).toContain("pnpm dev:query clean-next-types");
  });

  test("涵盖第一阶段收口的 AI 入口，且保留 PowerShell / sh 两栏环境变量写法", () => {
    expect(doc).toContain("pnpm ai:brief --json");
    expect(doc).toContain("pnpm ai:verify --json");
    expect(doc).toContain("pnpm gates:which --json");
    expect(doc).toContain("$env:NODE_OPTIONS");
    expect(doc).toContain('NODE_OPTIONS="--require');
  });
});
