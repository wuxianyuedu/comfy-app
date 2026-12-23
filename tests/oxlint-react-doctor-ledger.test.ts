/**
 * react-doctor 55 条有存量规则的「本体 + 逐字路径挂账」契约（本体补开）。
 *
 * 原挂账落地时把 55 条按逐字路径挂账时，漏了「规则本体开在 `src/**` 档」这一步：
 * `files + rules: off` 的 override 不会自己把规则开起来，于是 55 条挂账成了**永远
 * 匹配不到诊断的死豁免**（判决面 820 / 875，这 55 条从未启用）。这份用例把那一格
 * 判死，口径与 `tests/oxlint-full-ruleset-stock.test.ts`（守 35 条非插件面）同族：
 *
 *   ① **挂账每条在判决面上至少有一处非 off** —— 否则这条挂账是死的，拆文件、改路径
 *      都没人发现（本单的症状本体）；
 *   ② **本体与挂账逐条对齐** —— 55 条不多不少、severity 照抄预设、`src/**` 文件面、
 *      本体块排在挂账块之前（顺序是契约：后写的 `off` 才盖得住存量）；
 *   ③ **挂账路径都在盘上、无重复** —— 死路径等于负债。
 *
 * 判决面「真的在判」由 `pnpm lint` + 台账 §4.3 / §4.4 的读数交叉核对，不在这里
 * 重复跑全仓。
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import oxlintConfig from "../oxlint.parity.config.mjs";
import {
  reactDoctorLedgerBody,
  reactDoctorLedgerOverrides,
  reactDoctorLedgerRules,
} from "../scripts/lib/oxlint-react-doctor-ledger.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC_GLOB = "src/**/*.{ts,tsx,js,jsx,mjs,cjs}";
const BATCH_RULES = 55;

/** 判决面 `oxlint.parity.config.mjs` 里所有**非 off** 的规则名（`rules` + 每档
 * `overrides[].rules` 的并集）。正是复算 820 / 875 的口径：补开后 55 条
 * 全部落进这个集合 —— 只要有一条不在，那条挂账就是死的。 */
function nonOffRules(): Set<string> {
  const names = new Set<string>();
  const cfg = oxlintConfig as {
    overrides?: Array<{ rules?: Record<string, unknown> }>;
    rules?: Record<string, unknown>;
  };
  const collect = (rules?: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(rules ?? {})) {
      if (value !== "off") {
        names.add(name);
      }
    }
  };
  collect(cfg.rules);
  for (const override of cfg.overrides ?? []) {
    collect(override.rules);
  }
  return names;
}

describe("react-doctor 55 条本体补开 + 逐字挂账", () => {
  it("挂账每条在判决面上至少有一处非 off（否则这条挂账是死的）", () => {
    const enabled = nonOffRules();
    expect(enabled.size, "判决面非 off 规则数应在 875 附近").toBeGreaterThanOrEqual(875);
    const dead = Object.keys(reactDoctorLedgerRules).filter((rule) => !enabled.has(rule));
    expect(dead, "这些 ledger 规则在判决面上从未启用，挂账是死豁免").toEqual([]);
  });

  it("55 条本体与挂账名单逐条对齐，severity 照抄预设", () => {
    const bodyNames = Object.keys(reactDoctorLedgerRules);
    /* 一条规则在多份里各有自己的逐字路径块（p3 增补的 25 条规则与 p1/p2 并存），
     * 所以块数 > 规则数；对齐的是**去重后的规则名集合**。 */
    const ledgerNames = reactDoctorLedgerOverrides.map((o) => Object.keys(o.rules)[0]);
    expect(bodyNames).toHaveLength(BATCH_RULES);
    expect([...new Set(ledgerNames)].sort()).toEqual([...bodyNames].sort());
    /* 48 warn + 7 error（`pnpm lint` 带 --deny-warnings，两档在判决口同效）。 */
    const warns = bodyNames.filter((n) => reactDoctorLedgerRules[n] === "warn");
    const errors = bodyNames.filter((n) => reactDoctorLedgerRules[n] === "error");
    expect(warns).toHaveLength(48);
    expect(errors).toHaveLength(7);
  });

  it("本体块排在挂账块之前，且文件面是 src/**（顺序是契约）", () => {
    expect(reactDoctorLedgerBody[0]).toEqual({
      files: [SRC_GLOB],
      rules: reactDoctorLedgerRules,
    });
    expect(reactDoctorLedgerBody.slice(1)).toEqual(reactDoctorLedgerOverrides);
    /* 每一档挂账都对应本体里的一条规则，且取值是 off。 */
    for (const override of reactDoctorLedgerOverrides) {
      const names = Object.keys(override.rules);
      expect(names).toHaveLength(1);
      expect(override.rules[names[0]!]).toBe("off");
      expect(Object.keys(reactDoctorLedgerRules)).toContain(names[0]);
    }
  });

  it("挂账每条路径都在盘上、同一规则内无重复（死路径 = 负债）", () => {
    const missing: Array<string> = [];
    for (const override of reactDoctorLedgerOverrides) {
      const rule = Object.keys(override.rules)[0];
      const patterns = override.files;
      expect(new Set(patterns).size, `${rule} 的挂账里有重复路径`).toBe(patterns.length);
      for (const pattern of patterns) {
        /* 路径里的 `(` `)` 用 [(] [)] 字符类转义，`[` `]` 用 [[] []]，还原成字面路径。 */
        const file = pattern
          .replaceAll("[(]", "(")
          .replaceAll("[)]", ")")
          .replaceAll("[[]", "[")
          .replaceAll("[]]", "]");
        if (!existsSync(path.join(ROOT, file))) {
          missing.push(`${rule} → ${file}`);
        }
      }
    }
    expect(missing, "这些挂账行指向的文件已经不在了").toEqual([]);
  });

  it("台账 §4.4 指着这份名单（逐条读数只存一处，文档不抄第二份）", () => {
    const doc = readFileSync(
      path.join(ROOT, "docs/audits/2026-11-04-oxlint-t1-burndown.md"),
      "utf8",
    );
    expect(doc).toContain("scripts/lib/oxlint-react-doctor-ledger.mjs");
    expect(doc).toContain("### 4.4");
  });
});
