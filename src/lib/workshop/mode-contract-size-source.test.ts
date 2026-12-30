/**
 * 模式契约不再承载尺寸来源：尺寸来源只由工作流级 `paramMap.sizeSource` 指定。
 * 这里钉住「契约侧不配置、不投影尺寸来源」这条口径——历史数据里若残留
 * `sizeSource` 字段，归一化时剥掉，适配器与派生条目照常把 size 当普通口。
 */
import { describe, expect, it } from "vitest";

import {
  adapterInputsFromContract,
  contractToStatusEntries,
  expandContractInputs,
  modeContractSignature,
  parseModeContracts,
  type ModeContract,
} from "./model-mode-contract";

const FLF2VA_INPUTS: Array<ModeContract["inputs"][number]> = [
  "prompt",
  "first-frame",
  "last-frame",
  "size",
];

describe("模式契约不接受尺寸来源字段", () => {
  it("parseModeContracts 剥掉历史数据里的 sizeSource", () => {
    const parsed = parseModeContracts([
      {
        mode: "FLF2VA",
        inputs: FLF2VA_INPUTS,
        required: ["prompt"],
        sizeSource: "first-frame",
      },
    ]);
    expect("sizeSource" in (parsed[0] ?? {})).toBe(false);
  });

  it("modeContractSignature 不受输入里的 sizeSource 影响", () => {
    const base: ModeContract = { mode: "FLF2VA", inputs: FLF2VA_INPUTS };
    const withStaleSource = { ...base, sizeSource: "first-frame" };
    expect(modeContractSignature(base)).toBe(modeContractSignature(withStaleSource));
  });

  it("contractToStatusEntries 的 size 口不带 sizeSource", () => {
    const entries = contractToStatusEntries({ inputs: FLF2VA_INPUTS, mode: "FLF2VA" });
    expect("sizeSource" in (entries.find((e) => e.id === "size") ?? {})).toBe(false);
  });

  it("适配器照常为 size 产出三行默认映射", () => {
    const rows = adapterInputsFromContract({ mode: "T2I", inputs: ["prompt", "size"] });
    expect(rows.map((r) => r.type)).toEqual(["prompt", "aspect-ratio", "megapixels", "multiple"]);
  });

  it("expandContractInputs 的 size 口保留可映射类型", () => {
    const rows = expandContractInputs({ inputs: ["prompt", "size"] });
    expect(rows.find((r) => r.id === "size")?.types).toEqual([
      "aspect-ratio",
      "megapixels",
      "multiple",
    ]);
  });
});
