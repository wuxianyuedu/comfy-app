// 字幕纯函数契约：只认台词、一句一条、毫秒时间戳、词轴对齐与样式预设。
import { describe, expect, it } from "vitest";

import {
  DEFAULT_SUBTITLE_STYLE_ID,
  SUBTITLE_STYLE_PRESETS,
  buildFilmSubtitleCues,
  buildSubtitleCuesForShot,
  buildSubtitleForceStyle,
  formatSubtitleTimestamp,
  normalizeSubtitleItems,
  normalizeSubtitleTrack,
  serializeSubtitlesToSrt,
  splitDialogueSentences,
  subtitleStylePreset,
  subtitleTextOf,
  trimSubtitleWordTimings,
} from "./subtitles";

describe("subtitleTextOf", () => {
  it("只取台词，空白视作没有字幕", () => {
    expect(subtitleTextOf({ dialogue: "  你好，世界  " })).toBe("你好，世界");
    expect(subtitleTextOf({ dialogue: "  " })).toBe("");
    expect(subtitleTextOf({ dialogue: null })).toBe("");
    expect(subtitleTextOf({})).toBe("");
  });
});

describe("splitDialogueSentences", () => {
  it("按中英文句末标点和换行切句，保留句末标点", () => {
    expect(splitDialogueSentences("你好。世界！再见？")).toEqual(["你好。", "世界！", "再见？"]);
    expect(splitDialogueSentences("Hello world. Next one!")).toEqual(["Hello world.", "Next one!"]);
    expect(splitDialogueSentences("第一句\n第二句")).toEqual(["第一句", "第二句"]);
    expect(splitDialogueSentences("   ")).toEqual([]);
  });
});

describe("buildSubtitleCuesForShot", () => {
  it("一句台词一条字幕，按句长在镜长内分配，而不是整镜一条", () => {
    const cues = buildSubtitleCuesForShot({
      dialogue: "第一句话。第二句话更长一些。",
      duration: 6,
    });
    expect(cues).toHaveLength(2);
    expect(cues[0]?.text).toBe("第一句话。");
    expect(cues[1]?.text).toBe("第二句话更长一些。");
    expect(cues[0]?.start).toBe(0);
    expect(cues[0]?.end).toBeGreaterThan(0);
    expect(cues[1]?.start).toBeCloseTo(cues[0]!.end, 3);
    expect(cues[1]?.end).toBeCloseTo(6, 3);
    expect(cues[1]!.end - cues[1]!.start).toBeGreaterThan(cues[0]!.end - cues[0]!.start);
  });

  it("有配音词轴时按词轴起止对齐每句", () => {
    const cues = buildSubtitleCuesForShot({
      dialogue: "你好。再见。",
      duration: 5,
      words: [
        { end: 0.9, start: 0.2, text: "你好" },
        { end: 3.7, start: 3.1, text: "再见" },
      ],
    });
    expect(cues).toEqual([
      { end: 0.9, start: 0.2, text: "你好。" },
      { end: 3.7, start: 3.1, text: "再见。" },
    ]);
  });

  it("没有台词 / 时长为 0 都返回空轨", () => {
    expect(buildSubtitleCuesForShot({ dialogue: "  ", duration: 4 })).toEqual([]);
    expect(buildSubtitleCuesForShot({ dialogue: "你好。", duration: 0 })).toEqual([]);
  });
});

describe("buildFilmSubtitleCues / serializeSubtitlesToSrt", () => {
  it("多镜全局累加时间轴；空台词镜不产出字幕但推进后续镜时间", () => {
    const cues = buildFilmSubtitleCues([
      { dialogue: "第一镜。", duration: 2 },
      { dialogue: "", duration: 3 },
      { dialogue: "第三镜一句。第三镜两句。", duration: 4 },
    ]);
    expect(cues.map((cue) => cue.text)).toEqual(["第一镜。", "第三镜一句。", "第三镜两句。"]);
    expect(cues[0]?.start).toBe(0);
    expect(cues[1]?.start).toBe(5);
    expect(cues[2]?.end).toBe(9);
    const srt = serializeSubtitlesToSrt(cues);
    expect(srt).toContain("00:00:05,000 -->");
    expect(srt).toContain("第三镜两句。");
    expect(srt.split("\n\n")).toHaveLength(3);
  });

  it("毫秒时间戳不丢小数", () => {
    expect(formatSubtitleTimestamp(61.234)).toBe("00:01:01,234");
    expect(serializeSubtitlesToSrt([{ end: 1.25, start: 0.5, text: "你好" }])).toContain(
      "00:00:00,500 --> 00:00:01,250",
    );
  });
});

describe("trimSubtitleWordTimings", () => {
  it("按选段起点平移并把词轴裁到选段窗口内", () => {
    const words = [
      { end: 0.8, start: 0.2, text: "你" },
      { end: 1.8, start: 1.2, text: "好" },
      { end: 3.2, start: 2.4, text: "啊" },
    ];
    expect(trimSubtitleWordTimings(words, { duration: 1, offset: 1 })).toEqual([
      { end: 0.8, start: 0.2, text: "好" },
    ]);
    expect(trimSubtitleWordTimings(words, { duration: 0, offset: 0 })).toEqual([]);
  });
});

describe("样式预设", () => {
  it("默认预设是白字描边 + 底部安全区，并给出 libass force_style", () => {
    const preset = subtitleStylePreset();
    expect(preset.id).toBe(DEFAULT_SUBTITLE_STYLE_ID);
    expect(preset.primaryColour).toBe("&H00FFFFFF");
    expect(preset.outline).toBeGreaterThan(0);
    expect(preset.alignment).toBe(2);
    expect(preset.marginV).toBeGreaterThan(0);
    const force = buildSubtitleForceStyle(preset);
    expect(force).toContain("FontName=Noto Sans CJK SC");
    expect(force).toContain("FontSize=28");
    expect(force).toContain("Outline=2");
    expect(force).toContain("MarginV=32");
  });

  it("提供竖排预设（@ 字体 + 右列对齐）", () => {
    const vertical = SUBTITLE_STYLE_PRESETS.find((preset) => preset.vertical);
    expect(vertical).toBeDefined();
    expect(vertical?.fontName.startsWith("@")).toBe(true);
    expect(vertical?.alignment).toBe(9);
  });
});

describe("字幕轨持久化与校对规范化", () => {
  it("normalizeSubtitleTrack 校验形状、排序并拒绝重叠", () => {
    expect(
      normalizeSubtitleTrack({
        items: [
          { end: 2, start: 1, text: " 后 " },
          { end: 1, start: 0, text: "前" },
        ],
        styleId: "anime-yellow",
      }),
    ).toEqual({
      items: [
        { end: 1, start: 0, text: "前" },
        { end: 2, start: 1, text: " 后 " },
      ].map((item) => (item.text === " 后 " ? { ...item, text: "后" } : item)),
      styleId: "anime-yellow",
    });
    expect(
      normalizeSubtitleTrack({
        items: [
          { end: 2, start: 1, text: "a" },
          { end: 3, start: 1.5, text: "b" },
        ],
        styleId: "anime-outline",
      }),
    ).toBeNull();
    expect(normalizeSubtitleTrack({ items: [], styleId: "anime-outline" })).toEqual({
      items: [],
      styleId: "anime-outline",
    });
    expect(normalizeSubtitleTrack(null)).toBeNull();
  });

  it("normalizeSubtitleItems 拒绝空文本、倒挂时间与重叠", () => {
    expect(normalizeSubtitleItems([{ end: 1, start: 0, text: " " }]).error).toContain("不能为空");
    expect(normalizeSubtitleItems([{ end: 1, start: 1, text: "a" }]).error).toContain("结束时间");
    expect(
      normalizeSubtitleItems([
        { end: 2, start: 0, text: "a" },
        { end: 3, start: 1.5, text: "b" },
      ]).error,
    ).toContain("重叠");
    expect(
      normalizeSubtitleItems([
        { end: 1, start: 0, text: " a " },
        { end: 2, start: 1, text: "b" },
      ]),
    ).toEqual({
      error: null,
      items: [
        { end: 1, start: 0, text: "a" },
        { end: 2, start: 1, text: "b" },
      ],
    });
  });
});
