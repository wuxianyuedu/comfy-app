/**
 * 音频制作链纯函数层（ISSUE #5510 / G-AUDIO / #5486）：对白分轨与响度判据的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import {
  audioDialogueTracks,
  loudnessVerdict,
  DEFAULT_LOUDNESS_TARGET_LUFS,
} from "./audio-timeline";

describe("audioDialogueTracks", () => {
  it("台词 + 合法时长的镜头生成对白分轨条目；台词去空白、时长不合法跳过", () => {
    const tracks = audioDialogueTracks([
      { dialogue: "  雨，停。  ", duration: 2, id: "shot-1" },
      { dialogue: "", duration: 2, id: "shot-2" },
      { dialogue: "没天理了", duration: 0, id: "shot-3" },
    ]);
    expect(tracks).toEqual([
      { audioUrl: undefined, dialogue: "雨，停。", endSec: 2, shotId: "shot-1", startSec: 0 },
    ]);
  });

  it("复用镜头临时配音地址", () => {
    const tracks = audioDialogueTracks([
      { audioUrl: "http://cdn/voice.mp3", dialogue: "嗯。", duration: 1.5, id: "shot-1" },
    ]);
    expect(tracks[0]).toMatchObject({
      audioUrl: "http://cdn/voice.mp3",
      dialogue: "嗯。",
      endSec: 1.5,
    });
  });
});

describe("loudnessVerdict", () => {
  it("未实测时落 unmeasured，不冒充达标", () => {
    expect(loudnessVerdict(undefined, DEFAULT_LOUDNESS_TARGET_LUFS)).toEqual({
      measuredLufs: null,
      status: "unmeasured",
      targetLufs: -14,
    });
  });

  it("实测在目标 ± 容差内 → met；低于目标 → needs-normalize", () => {
    expect(loudnessVerdict(-13.6, DEFAULT_LOUDNESS_TARGET_LUFS).status).toBe("met");
    expect(loudnessVerdict(-14.4, DEFAULT_LOUDNESS_TARGET_LUFS).status).toBe("met");
    expect(loudnessVerdict(-12, DEFAULT_LOUDNESS_TARGET_LUFS).status).toBe("needs-normalize");
    expect(loudnessVerdict(-16, DEFAULT_LOUDNESS_TARGET_LUFS).status).toBe("needs-normalize");
  });
});
