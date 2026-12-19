/**
 * 「全规则档」35 条有存量规则的挂账契约（ISSUE #6455）。
 *
 * 挂账机制本身是「规则开在 `rules:`、存量按逐字路径在 `overrides[]` 关掉」。它有两个
 * **静默失效**的方向，任何一条都不会让 `pnpm lint` 变红：
 *
 *   ① **规则名写错前缀**：`eslint/no-console` 这种拼法 oxlint 不报错，只是**不判** ——
 *      判决面于是多了一条空转的规则，而挂账名单再好也是白挂（本单实现时真踩到过）；
 *   ② **名单指向不存在的文件 / 规则值与名单对不上**：那是一行永远匹配不到东西的豁免
 *      （死豁免，同 #3438 那一族），删文件、改规则名之后没人会回头发现。
 *
 * 这份用例把这两格判死：规则名必须在 oxlint 自己的规则表里、名单里的路径必须在盘上、
 * 名单与规则表一一对应。判决面「真的在判」由 `pnpm lint` + 台账 §4.2 的读数交叉核对，
 * 不在这里重复跑一遍全仓。
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  fullRulesetStock,
  fullRulesetStockOverrides,
  fullRulesetStockRules,
  toGlobPattern,
} from "../scripts/lib/oxlint-full-ruleset-stock.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

/** oxlint 自报的规则表（`plugin/rule` 形态）；spawn 一次，整份用例共用。
 *
 * 带上判决配置：`--rules` 只列**当前注册的插件**下的规则，不带配置时 react / unicorn
 * 之外那几族会缺；顺带也证明这份配置本身加载得起来。 */
function oxlintRuleNames(): Set<string> {
  const bin = path.join(ROOT, "node_modules", "oxlint", "bin", "oxlint");
  const res = spawnSync(
    process.execPath,
    [bin, "--config", "oxlint.parity.config.mjs", "--rules", "--format", "json"],
    {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      timeout: 60_000,
    },
  );
  expect(res.status, `oxlint --rules 没跑起来：${res.stderr}`).toBe(0);
  const parsed: unknown = JSON.parse(res.stdout);
  const entries = Array.isArray(parsed) ? parsed.filter(isRuleEntry) : [];
  expect(entries.length, "oxlint --rules 读不到规则表").toBeGreaterThan(500);
  return new Set(entries.map(({ scope, value }) => `${scope}/${value}`));
}

/** 规则表条目（`{ scope, value }`）：不用 `as` 断言，靠 `in` + `typeof` 收窄。 */
function isRuleEntry(entry: unknown): entry is { scope: string; value: string } {
  return (
    typeof entry === "object" &&
    entry !== null &&
    "scope" in entry &&
    "value" in entry &&
    typeof entry.scope === "string" &&
    typeof entry.value === "string"
  );
}

/** 判决配置里的键 → oxlint 规则表里的拼法：eslint 核心规则在配置里是**裸名**，
 *  规则表里却带 `eslint/` 前缀（写反了不会报错，只是不判 —— 本用例存在的理由）。 */
function tableName(rule: string): string {
  return rule.includes("/") ? rule : `eslint/${rule}`;
}

const RULE_NAMES = oxlintRuleNames();

/* 本批规则**总数**（规则本体一直开着，不随清账减少）与**还挂着存量**的条数。
 * 每清完一条规则：删掉它的名单模块与 `fullRulesetStock` 那一行，把 `LEDGERED_RULES` 减一。
 * 这两个数是台账 §4.2 的镜像 —— 对不上说明名单与规则表漂了。 */
const BATCH_RULES = 35;
const LEDGERED_RULES = 10;

describe("「全规则档」存量挂账（#6455）", () => {
  it("规则表与挂账名单一一对应，且每条都真的挂在 oxlint 规则表里", () => {
    expect(Object.keys(fullRulesetStockRules)).toHaveLength(BATCH_RULES);
    expect(fullRulesetStock).toHaveLength(LEDGERED_RULES);
    expect(fullRulesetStockOverrides).toHaveLength(LEDGERED_RULES);

    const ledgerRules = fullRulesetStock.map(({ rule }) => rule);
    expect(new Set(ledgerRules).size, "挂账名单里有重复规则").toBe(LEDGERED_RULES);
    /* 名单是规则表的**子集**：清完的规则从名单里摘掉，但规则本身仍留在 `rules:` 上判新代码。 */
    for (const rule of ledgerRules) {
      expect(Object.keys(fullRulesetStockRules), `${rule} 不在规则表里`).toContain(rule);
    }

    const unknown = ledgerRules.filter((rule) => !RULE_NAMES.has(tableName(rule)));
    expect(unknown, "这些规则名 oxlint 不认（写错前缀会静默不判）").toEqual([]);
  });

  it("严重度一律 error（挂账靠 overrides 关，不靠把规则降成 warn）", () => {
    for (const [rule, value] of Object.entries(fullRulesetStockRules)) {
      const severity = Array.isArray(value) ? value[0] : value;
      expect(severity, rule).toBe("error");
    }
  });

  it("名单里的每个路径都在盘上，处数是正整数（死豁免 = 负债）", () => {
    const missing: Array<string> = [];
    const badCounts: Array<string> = [];
    for (const { rule, files } of fullRulesetStock) {
      for (const [file, count] of Object.entries(files)) {
        if (!existsSync(path.join(ROOT, file))) {
          missing.push(`${rule} → ${file}`);
        }
        if (!Number.isInteger(count) || count < 1) {
          badCounts.push(`${rule} → ${file}：${String(count)}`);
        }
      }
    }
    expect(missing, "这些挂账行指向的文件已经不在了").toEqual([]);
    expect(badCounts, "处数必须是正整数（探针读数是逐文件处数）").toEqual([]);
  });

  it("一条规则一档 override，路径与名单逐条等长（不多挂也不少挂）", () => {
    for (const [index, { rule, files }] of fullRulesetStock.entries()) {
      const override = fullRulesetStockOverrides[index];
      expect(override?.rules, rule).toEqual({ [rule]: "off" });
      expect(override?.files, `${rule} 的挂账行数`).toHaveLength(Object.keys(files).length);
      expect(new Set(override?.files).size, `${rule} 的挂账里有重复模式`).toBe(
        override?.files.length,
      );
    }
  });

  it("`[` / `]` 的路径要转成 glob 里的字面量（否则那份文件漏出判决面）", () => {
    // 现场：`src/app/api/generated/[...path]/route.ts` 原样写进 overrides 会被读成字符类，
    // 那份文件照旧报错。globset 的写法是 `[[]` / `[]]`。
    const bracketed: Array<string> = [];
    for (const { files } of fullRulesetStockOverrides) {
      for (const pattern of files) {
        if (pattern.includes("[[]") || pattern.includes("[]]")) {
          bracketed.push(pattern);
        }
      }
    }
    expect(toGlobPattern("src/app/api/generated/[...path]/route.ts")).toBe(
      "src/app/api/generated/[[]...path[]]/route.ts",
    );
    for (const pattern of bracketed) {
      const residue = pattern.split("[[]").join("").split("[]]").join("");
      expect(residue.includes("[") || residue.includes("]"), `${pattern} 还留着裸露的方括号`).toBe(
        false,
      );
    }
  });

  it("台账指着这份名单（逐文件明细只存一处，文档不抄第二份）", () => {
    const doc = readFileSync(
      path.join(ROOT, "docs/audits/2026-11-04-oxlint-t1-burndown.md"),
      "utf8",
    );
    expect(doc).toContain("scripts/lib/oxlint-full-ruleset-stock.mjs");
    expect(doc).toContain("### 4.2");
  });
});
