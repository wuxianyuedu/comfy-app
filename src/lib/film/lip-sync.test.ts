// 口型同步跨端纯函数：模式归一、audio 占位检测与成片口型覆盖读数。
import { describe, expect, it } from "vitest";

import {
  DEFAULT_LIP_SYNC_MODE,
  hasAudioPlaceholder,
  lipSyncCoverageOf,
  normalizeLipSyncMode,
} from "./lip-sync";

describe("normalizeLipSyncMode", () => {
  it("只认 on / off，其余（缺省 / 脏值）回落 auto", () => {
    expect(normalizeLipSyncMode("off")).toBe("off");
    expect(normalizeLipSyncMode("on")).toBe("on");
    expect(normalizeLipSyncMode("auto")).toBe("auto");
    expect(normalizeLipSyncMode(undefined)).toBe(DEFAULT_LIP_SYNC_MODE);
    expect(normalizeLipSyncMode("bogus")).toBe("auto");
  });
});

describe("hasAudioPlaceholder", () => {
  it("对象 / 嵌套图 / 字符串里含 {{audio}} 才算", () => {
    expect(hasAudioPlaceholder({ "1": { inputs: { audio: "{{audio}}" } } })).toBe(true);
    expect(hasAudioPlaceholder('{"inputs":{"audio":"{{audio}}"}}')).toBe(true);
    expect(hasAudioPlaceholder({ "1": { inputs: { audio: "voice.wav" } } })).toBe(false);
    expect(hasAudioPlaceholder(null)).toBe(false);
  });
});

describe("lipSyncCoverageOf", () => {
  it("只数有对白镜头；videoVia=lipSync 才算走上口型通道", () => {
    const coverage = lipSyncCoverageOf([
      { params: { dialogue: "你好。", videoVia: "lipSync" } },
      { params: { dialogue: "再见。", videoVia: "i2v", lipSync: "off" } },
      { params: { dialogue: "", videoVia: "i2v" } },
      { params: null },
    ]);
    expect(coverage).toEqual({ coveredShots: 1, dialogueShots: 2, missedShots: 1 });
  });
});
