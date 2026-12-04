/**
 * 自定义口配置的行为判据（ISSUE #5752）：合法配置随契约往返保留，
 * 非法字段丢弃，旧契约（只有 id/kind/label）继续可读。
 */
import { describe, expect, it } from "vitest";

import {
  contractToStatusEntries,
  modeContractSignature,
  parseModeContracts,
  type ModeContract,
} from "./model-mode-contract";

describe("自定义口配置（#5752）", () => {
  it("合法配置随 parseModeContracts 往返保留", () => {
    const result = parseModeContracts([
      {
        mode: "T2I",
        inputs: ["custom-number-1"],
        customInputs: [
          {
            config: { defaultValue: "5", max: 10, min: 1, step: 1 },
            id: "custom-number-1",
            kind: "number",
            label: "步数",
          },
        ],
      },
    ]);
    expect(result[0]?.customInputs?.[0]?.config).toEqual({
      defaultValue: "5",
      max: 10,
      min: 1,
      step: 1,
    });
  });

  it("枚举选项去重保留，非法字段与颠倒范围丢弃", () => {
    const result = parseModeContracts([
      {
        mode: "T2I",
        inputs: ["custom-text-1", "custom-number-2"],
        customInputs: [
          {
            config: { help: "选风格", options: ["写实", "水彩", "写实", ""] },
            id: "custom-text-1",
            kind: "text",
            label: "风格",
          },
          {
            config: { max: 1, min: 10 },
            id: "custom-number-2",
            kind: "number",
            label: "长度",
          },
        ],
      },
    ]);
    expect(result[0]?.customInputs?.[0]?.config?.options).toEqual(["写实", "水彩"]);
    expect(result[0]?.customInputs?.[1]?.config).toBeUndefined();
  });

  it("旧契约没有 config 仍可读，且 signature 把配置变化算成改动", () => {
    const oldContract: ModeContract = {
      mode: "T2I",
      inputs: ["custom-text-1"],
      customInputs: [{ id: "custom-text-1", kind: "text", label: "风格" }],
    };
    const parsed = parseModeContracts([oldContract]);
    expect(parsed[0]?.customInputs?.[0]?.config).toBeUndefined();
    const configured = {
      ...parsed[0]!,
      customInputs: [{ ...oldContract.customInputs![0]!, config: { help: "提示" } }],
    };
    expect(modeContractSignature(configured)).not.toBe(modeContractSignature(oldContract));
    expect(contractToStatusEntries(configured)[0]?.config?.help).toBe("提示");
  });
});
