/**
 * 「交回代码库」出口的行为判据（ISSUE #5879）：开发检出里改完契约之后，
 * 界面上那份可复制的全文必须就是入库 `mode-contract-defaults.json` 该有的样子 ——
 * 完整基线、2 空格缩进、`required` 未配过时不写那一格。
 */
import { describe, expect, it } from "vitest";

import {
  changedAgainstDefaults,
  defaultsDiffAgainst,
  projectDefaultsJsonFile,
} from "./mode-contract-export";
import {
  configuredModeContracts,
  parseModeContracts,
  type ModeContract,
} from "./model-mode-contract";

describe("模式契约的「交回代码库」出口（#5879）", () => {
  it("输出是完整基线：全部生成类模式都在，不只是改过的那几条", () => {
    const baseline = configuredModeContracts();
    const changed: Array<ModeContract> = baseline.map((contract) =>
      contract.mode === "T2I" ? { ...contract, inputs: ["prompt", "seed"] } : contract,
    );

    const parsed: unknown = JSON.parse(projectDefaultsJsonFile(changed));
    const entries = parseModeContracts(parsed);

    expect(Array.isArray(parsed)).toBe(true);
    expect(entries).toHaveLength(baseline.length);
    expect(entries.map((entry) => entry.mode)).toEqual(baseline.map((entry) => entry.mode));
  });

  it("全文能被入库那份的解析器原样读回（写完即是同一份形状）", () => {
    const changed = configuredModeContracts();

    const text = projectDefaultsJsonFile(changed);
    const reread = parseModeContracts(JSON.parse(text) as unknown);

    expect(text.endsWith("\n")).toBe(true);
    expect(text).toContain('\n  {\n    "mode"');
    expect(reread).toHaveLength(changed.length);
  });

  it("与基线不同的模式只在返回清单里出现（界面据此说「要带几条回去」）", () => {
    const baseline = configuredModeContracts();
    const tweaked: Array<ModeContract> = baseline.map((contract) =>
      contract.mode === "T2I" ? { ...contract, inputs: [...contract.inputs, "seed"] } : contract,
    );

    expect(changedAgainstDefaults(baseline)).toEqual([]);
    expect(changedAgainstDefaults(tweaked).map((c) => c.mode)).toEqual(["T2I"]);
  });

  it("全文按生效清单原样落盘：新增、改名与删除都不被静态表补齐或复活", () => {
    const baseline = configuredModeContracts();
    const renamed = baseline.map((c) => (c.mode === "T2I" ? { ...c, label: "自定义文生图" } : c));
    const next = [
      ...renamed.filter((c) => c.mode !== "I2I"),
      { mode: "X2I", inputs: ["prompt" as const], label: "新模式", category: "video" as const },
    ];
    const reread = parseModeContracts(JSON.parse(projectDefaultsJsonFile(next)) as unknown);
    expect(reread).toEqual(next);
  });

  it("defaultsDiffAgainst 同时数出改名 / 新增与删除", () => {
    const baseline = configuredModeContracts();
    const next = [
      ...baseline
        .filter((c) => c.mode !== "I2I")
        .map((c) => (c.mode === "T2I" ? { ...c, label: "新名字" } : c)),
      { mode: "X2I", inputs: ["prompt" as const] },
    ];
    const diff = defaultsDiffAgainst(next, baseline);
    expect(diff.changed.map((c) => c.mode)).toEqual(["T2I", "X2I"]);
    expect(diff.deleted).toEqual(["I2I"]);
  });
});
