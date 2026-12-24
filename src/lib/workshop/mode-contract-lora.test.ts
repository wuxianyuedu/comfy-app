// 带序号的 LoRA 契约口：id 校验、控件形态与模式契约往返保留。
import { describe, expect, it } from "vitest";

import {
  contractControlFor,
  isModeContractInputId,
  parseModeContracts,
} from "./model-mode-contract";

describe("LoRA 多槽契约口", () => {
  it("带序号的 lora-name-2 / lora-strength-3 是合法契约口", () => {
    expect(isModeContractInputId("lora-name-2")).toBe(true);
    expect(isModeContractInputId("lora-strength-3")).toBe(true);
    expect(isModeContractInputId("lora-name-x")).toBe(false);
  });

  it("控件形态：名字是文本、强度是数字", () => {
    expect(contractControlFor("lora-name-2")).toBe("text");
    expect(contractControlFor("lora-strength-2")).toBe("number");
  });

  it("契约往返保留带序号的 LoRA 口", () => {
    const round = parseModeContracts([
      {
        mode: "T2I",
        inputs: ["prompt", "lora-name", "lora-strength", "lora-name-2", "lora-strength-2"],
      },
    ]);
    expect(round[0]?.inputs).toEqual([
      "prompt",
      "lora-name",
      "lora-strength",
      "lora-name-2",
      "lora-strength-2",
    ]);
  });
});
