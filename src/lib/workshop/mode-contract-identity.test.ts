/**
 * 模式契约的**模式级身份**判据（中文展示名 / 类别 / 模式码）。
 * 从 `model-mode-contract.test.ts` 拆出，守住文件长度棘轮。
 */
import { describe, expect, it } from "vitest";

import {
  isModeCode,
  modeContractSignature,
  newModeContract,
  parseModeContracts,
  type ModeContract,
} from "./model-mode-contract";

describe("模式契约的模式级身份", () => {
  it("模式码值域：字母开头，只允许大写字母 / 数字 / _ / -", () => {
    expect(isModeCode(" x2i ")).toBe(true);
    expect(isModeCode("MY_MODE-2")).toBe(true);
    expect(isModeCode("2X")).toBe(false);
    expect(isModeCode("中文")).toBe(false);
    expect(isModeCode("")).toBe(false);
  });

  it("新建模式按类别给基础输入口，并带上中文展示名与类别", () => {
    const image = newModeContract({ category: "image", label: " 自定义生图 ", mode: " x2i " });
    expect(image).toEqual({
      category: "image",
      inputs: ["prompt", "negative", "size", "seed"],
      label: "自定义生图",
      mode: "X2I",
      required: ["prompt"],
      seedMode: "random",
    });
    expect(newModeContract({ category: "video", label: "视频", mode: "X2V" }).inputs).toContain(
      "duration",
    );
    expect(newModeContract({ category: "audio", label: "音频", mode: "X2A" }).inputs).not.toContain(
      "size",
    );
  });

  it("归一化保留 label / category，丢弃非法模式码与非法类别", () => {
    const round = parseModeContracts([
      {
        category: "video",
        inputs: ["prompt"],
        label: " 我的视频模式 ",
        mode: "x2v",
      },
      { category: "bogus", inputs: ["prompt"], mode: "BAD CATEGORY" },
      { inputs: ["prompt"], mode: "2INVALID" },
    ]);
    expect(round).toEqual([
      {
        category: "video",
        inputs: ["prompt"],
        label: "我的视频模式",
        mode: "X2V",
      },
    ]);
  });

  it("改中文展示名进「已改」判据（模式码保持不变）", () => {
    const base: ModeContract = { mode: "T2I", inputs: ["prompt"] };
    const renamed: ModeContract = { ...base, label: "文字生图" };
    expect(modeContractSignature(base)).not.toBe(modeContractSignature(renamed));
    expect(parseModeContracts([renamed])[0]?.mode).toBe("T2I");
  });
});
