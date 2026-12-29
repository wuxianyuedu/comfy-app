/**
 * 模式契约的 `sizeSource`（尺寸来源声明）与契约 → 适配器的派生。
 *
 * 口径：契约 `sizeSource` 是**模式级默认**（工作流级 `paramMap.sizeSource` 优先）；
 * 来源口必须在本契约 `inputs` 里且是图片口；解析 / 签名 / 校验 / 条目派生 / 适配器
 * 默认映射各一条判据。工作流级覆盖与生效来源优先级见
 * `~/lib/workflow/workflow-size-source.test` 与 `workshop-encapsulation-status.test`。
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

describe("契约 sizeSource 的解析与归一化", () => {
  it("parseModeContracts 保留合法的 sizeSource", () => {
    const parsed = parseModeContracts([
      {
        mode: "FLF2VA",
        inputs: FLF2VA_INPUTS,
        required: ["prompt"],
        sizeSource: "first-frame",
      },
    ]);
    expect(parsed[0]?.sizeSource).toBe("first-frame");
  });

  it("来源口不在 inputs 里 / 不是图片口 / 词表外 → 丢弃该字段", () => {
    const missing = parseModeContracts([
      { mode: "T2I", inputs: ["prompt", "size"], sizeSource: "first-frame" },
    ]);
    expect(missing[0]?.sizeSource).toBeUndefined();
    const notImage = parseModeContracts([
      { mode: "T2I", inputs: ["prompt", "size"], sizeSource: "prompt" },
    ]);
    expect(notImage[0]?.sizeSource).toBeUndefined();
    const bogus = parseModeContracts([
      { mode: "T2I", inputs: ["prompt", "size"], sizeSource: "something-else" },
    ]);
    expect(bogus[0]?.sizeSource).toBeUndefined();
  });

  it("参考图系来源认带序号的槽（reference-image-2 也算）", () => {
    const parsed = parseModeContracts([
      {
        mode: "I2I",
        inputs: ["prompt", "reference-image-2", "size"],
        sizeSource: "reference-image",
      },
    ]);
    expect(parsed[0]?.sizeSource).toBe("reference-image");
  });

  it("modeContractSignature 纳入 sizeSource（改它 = 改过）", () => {
    const base: ModeContract = { mode: "FLF2VA", inputs: FLF2VA_INPUTS };
    const withSource: ModeContract = { ...base, sizeSource: "first-frame" };
    expect(modeContractSignature(base)).not.toBe(modeContractSignature(withSource));
    expect(modeContractSignature(withSource)).toBe(
      modeContractSignature({ ...withSource, inputs: [...withSource.inputs] }),
    );
  });
});

describe("sizeSource 在契约 → 派生条目 / 适配器上的投影", () => {
  it("contractToStatusEntries 只在 size 口上带出 sizeSource", () => {
    const entries = contractToStatusEntries({
      inputs: FLF2VA_INPUTS,
      mode: "FLF2VA",
      sizeSource: "first-frame",
    });
    expect(entries.find((e) => e.id === "size")?.sizeSource).toBe("first-frame");
    expect(entries.find((e) => e.id === "prompt")?.sizeSource).toBeUndefined();
  });

  it("声明了 sizeSource：适配器不再为 size 产出三行默认映射", () => {
    const rows = adapterInputsFromContract({
      mode: "FLF2VA",
      inputs: ["prompt", "first-frame", "size"],
      sizeSource: "first-frame",
    });
    expect(rows).toEqual([
      { type: "prompt", field: "prompt" },
      { type: "first-frame", field: "first_frame" },
    ]);
  });

  it("没声明 sizeSource：size 照旧展开成「比例 + 百万像素 + 倍数」三行", () => {
    const rows = adapterInputsFromContract({ mode: "T2I", inputs: ["prompt", "size"] });
    expect(rows.map((r) => r.type)).toEqual(["prompt", "aspect-ratio", "megapixels", "multiple"]);
  });

  it("声明了 sizeSource：expandContractInputs 的 size 口没有可映射类型（派生口）", () => {
    const rows = expandContractInputs({ inputs: ["prompt", "size"], sizeSource: "first-frame" });
    expect(rows.find((r) => r.id === "size")?.types).toEqual([]);
  });
});
