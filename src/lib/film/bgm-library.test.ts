// BGM 曲库纯函数：预设 / 曲目引用解析、显示名、参数归一与曲目信息。
import { describe, expect, it } from "vitest";

import {
  BGM_PRESETS,
  DEFAULT_BGM_PRESET_REF,
  DEFAULT_BGM_SETTINGS,
  bgmDisplayName,
  isPresetBgmRef,
  normalizeBgmSettings,
  parseBgmRef,
  PRESET_TRACKS,
  uploadedTrackInfo,
} from "./bgm-library";

describe("BGM 预设与引用", () => {
  it("内置 dusk / night 两套程序化预设", () => {
    expect(BGM_PRESETS.map((preset) => preset.id)).toEqual(["dusk", "night"]);
    expect(parseBgmRef("preset:dusk")).toEqual({ kind: "preset", preset: "dusk" });
    expect(isPresetBgmRef("preset:night")).toBe(true);
    expect(isPresetBgmRef("bgm-1_雨声.mp3")).toBe(false);
    expect(parseBgmRef("preset:unknown")).toBeNull();
    expect(parseBgmRef("")).toBeNull();
    expect(parseBgmRef(null)).toBeNull();
  });

  it("文件引用返回文件名；显示名去掉后缀但仍保留 CJK", () => {
    expect(parseBgmRef("bgm-1_雨声.mp3")).toEqual({ kind: "file", name: "bgm-1_雨声.mp3" });
    expect(bgmDisplayName("bgm-1_雨声.mp3")).toBe("bgm-1_雨声");
    expect(bgmDisplayName(DEFAULT_BGM_PRESET_REF)).toBe("程序化配乐 · 黄昏");
    expect(bgmDisplayName(null)).toBeNull();
  });

  it("上传曲目信息带名字 / 时长 / 标签 / 循环点", () => {
    const track = uploadedTrackInfo("bgm-1_主题.mp3", { durationSec: 42.5 });
    expect(track).toMatchObject({
      ref: "bgm-1_主题.mp3",
      label: "bgm-1_主题",
      source: "uploaded",
      durationSec: 42.5,
      tags: ["上传"],
      loop: false,
      loopStartSec: 0,
      loopEndSec: 42.5,
    });
    expect(PRESET_TRACKS).toHaveLength(2);
  });
});

describe("normalizeBgmSettings", () => {
  it("缺省值与归一：默认循环、音量 0.35；越界夹回区间", () => {
    expect(normalizeBgmSettings(null)).toEqual(DEFAULT_BGM_SETTINGS);
    expect(normalizeBgmSettings({ volume: 9, fadeInSec: -1, fadeOutSec: 99, loop: false })).toEqual(
      { volume: 2, fadeInSec: 0, fadeOutSec: 30, loop: false },
    );
    expect(normalizeBgmSettings({ volume: "x", fadeIn: 1.5, fadeOut: 2, loop: "yes" })).toEqual({
      volume: 0.35,
      fadeInSec: 1.5,
      fadeOutSec: 2,
      loop: true,
    });
  });
});
