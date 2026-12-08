/**
 * 工具台「下一步命令」解析与白名单（ISSUE #6325）。
 *
 * 解析面：`doctor:env` 那种 `→ pnpm db:migrate  # 说明` 行；
 * 安全面：只有「真实存在的 package.json 脚本 / pnpm install / scripts 下的 .mjs」
 * 才能变成可执行选项，未知脚本、注入字符、路径穿越一律被过滤。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  collectSuggestions,
  isAllowedSuggestedCommand,
  parseCommandSuggestions,
} from "../tools/toolbox/suggestions";

let root = "";
let scripts: Set<string>;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "comfy-toolbox-suggest-"));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ scripts: { "db:migrate": "node x", "deps:guard": "node y" } }),
  );
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "scripts", "install-git-hooks.mjs"), "// fixture\n");
  scripts = new Set(["db:migrate", "deps:guard"]);
});

afterAll(() => {
  rmSync(root, { force: true, recursive: true });
});

describe("parseCommandSuggestions：从输出里抽 → 命令", () => {
  it("取命令与 # 后的说明，按命令去重", () => {
    const output = [
      "[doctor] [缺] 迁移账本",
      "[doctor]        → pnpm db:migrate    # 按 drizzle/ 的版本化迁移建库",
      "[doctor] [缺] 检索 MCP",
      "[doctor]        → pnpm db:migrate    # 重复的不会进",
      "[doctor]        → pnpm agent:index --init   # 就地建缺失的索引",
      "[doctor] 这一行没有箭头",
    ].join("\n");
    expect(parseCommandSuggestions(output)).toEqual([
      { command: "pnpm db:migrate", label: "按 drizzle/ 的版本化迁移建库" },
      { command: "pnpm agent:index --init", label: "就地建缺失的索引" },
    ]);
  });
});

describe("collectSuggestions：白名单过滤", () => {
  it("保留已知脚本 / pnpm install / scripts 下的 node 脚本", () => {
    const output = [
      "→ pnpm db:migrate # 迁移",
      "→ pnpm install --frozen-lockfile # 冷装",
      "→ node scripts/install-git-hooks.mjs # 接回钩子",
    ].join("\n");
    expect(collectSuggestions(output, { root, scripts }).map((item) => item.command)).toEqual([
      "pnpm db:migrate",
      "pnpm install --frozen-lockfile",
      "node scripts/install-git-hooks.mjs",
    ]);
  });

  it("未知脚本 / 注入字符 / 路径穿越 / 任意命令 / && 组合一律过滤", () => {
    const output = [
      "→ pnpm unknown:cmd # 不在 package.json",
      "→ pnpm db:migrate; rm -rf / # 分号注入",
      "→ pnpm deps:guard && pnpm install --frozen-lockfile # 执行器不走 shell，组合命令放进来只会当参数",
      "→ node scripts/../secret.mjs # 路径穿越",
      "→ rm -rf / # 任意命令",
      "→ pnpm db:migrate --flag=$(whoami) # 变量注入",
    ].join("\n");
    expect(collectSuggestions(output, { root, scripts })).toEqual([]);
  });

  it("空文本 / 无箭头返回空数组", () => {
    expect(parseCommandSuggestions("")).toEqual([]);
    expect(collectSuggestions("没有下一步", { root, scripts })).toEqual([]);
  });
});

describe("isAllowedSuggestedCommand：单条判定", () => {
  it("接受 pnpm run 形态与带参数的 install", () => {
    expect(isAllowedSuggestedCommand("pnpm run db:migrate", { root, scripts })).toBe(true);
    expect(isAllowedSuggestedCommand("pnpm install --frozen-lockfile", { root, scripts })).toBe(
      true,
    );
  });

  it("拒绝引号 / 重定向 / 单个 & / && 组合（执行器不走 shell）", () => {
    expect(isAllowedSuggestedCommand("pnpm db:migrate > out.txt", { root, scripts })).toBe(false);
    expect(isAllowedSuggestedCommand("pnpm db:migrate 'x'", { root, scripts })).toBe(false);
    expect(isAllowedSuggestedCommand("pnpm db:migrate & pnpm install", { root, scripts })).toBe(
      false,
    );
    expect(
      isAllowedSuggestedCommand("pnpm deps:guard && pnpm install --frozen-lockfile", {
        root,
        scripts,
      }),
    ).toBe(false);
  });
});
