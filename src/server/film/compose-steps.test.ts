/**
 * `compose-steps` 纯函数契约测试：锁住「两份孪生 ffmpeg 参数合并为一」—— 带/无字幕两次调用只差
 * `subtitles=` 滤镜，其余编码参数必须逐字相同（原为手抄两段数组，改一段忘另一段就会走出不同参数）。
 */
import path from "node:path";
import { describe, expect, it } from "vitest";

import { generatedRoot } from "~/lib/media/output-paths";
import {
  buildNormalizeArgs,
  buildSegmentVf,
  buildFilmSrt,
  buildSrtBody,
  buildSubtitleBurnArgs,
  buildWordFilmSrt,
  clipPathOf,
  formatSrtTimestamp,
  formatSrtTimestampMs,
  splitWordTimings,
  subtitleTextOf,
} from "./compose-steps";

describe("词级字幕（ISSUE #5277）", () => {
  it("毫秒时间戳进位正确，与整句口径的 000 分开", () => {
    expect(formatSrtTimestampMs(61.234)).toBe("00:01:01,234");
    expect(formatSrtTimestampMs(0)).toBe("00:00:00,000");
    expect(formatSrtTimestamp(61.234)).toBe("00:01:01,000");
  });

  it("西文按空白切词，时长按字数权重分配", () => {
    const words = splitWordTimings("hello brave world", 3);
    expect(words.map((word) => word.text)).toEqual(["hello", "brave", "world"]);
    expect(words[0]?.start).toBe(0);
    expect(words[2]?.end).toBeCloseTo(3);
  });

  it("中文按标点断句 + 每两字一块，脏输入不抛", () => {
    const words = splitWordTimings("你好，世界！再见", 4);
    expect(words.map((word) => word.text)).toEqual(["你好", "，", "世界", "！", "再见"]);
    expect(splitWordTimings("", 4)).toEqual([]);
    expect(splitWordTimings("台词", 0)).toEqual([]);
  });

  it("有外部词轴优先用，并在多镜之间累加时间轴", () => {
    const srt = buildWordFilmSrt([
      {
        dur: 2,
        text: "你好世界",
        words: [
          { end: 0.8, start: 0, text: "你好" },
          { end: 2, start: 0.8, text: "世界" },
        ],
      },
      { dur: 1, text: "再见" },
    ]);
    expect(srt).toContain("00:00:00,000 --> 00:00:00,800");
    expect(srt).toContain("00:00:02,000 --> 00:00:03,000");
    expect(srt).toContain("你好");
    expect(srt).toContain("再见");
  });

  it("缺词轴时按整句降级，老分镜不会突然没字幕", () => {
    const srt = buildWordFilmSrt([{ dur: 2, text: " hello world " }]);
    expect(srt).toContain("hello");
    expect(srt).toContain("world");
  });
});

describe("buildSegmentVf", () => {
  it("只做 scale/pad/fps 归一化，缺省不写任何淡入淡出（逐镜默认硬切）", () => {
    const vf = buildSegmentVf({ width: 1280, height: 720, fps: 24, duration: 3 });
    expect(vf).toContain("scale=1280:720:force_original_aspect_ratio=decrease");
    expect(vf).toContain("pad=1280:720:(1280-iw)/2:(720-ih)/2");
    expect(vf).toContain("fps=24");
    expect(vf).not.toContain("fade=");
    expect(vf).not.toContain("minterpolate");
  });
  it("显式 interpolate 才走 minterpolate 插帧；默认 fps 滤镜做帧保持", () => {
    const held = buildSegmentVf({ width: 1920, height: 1080, fps: 24, duration: 3 });
    expect(held).toContain("setsar=1,fps=24");
    const interpolated = buildSegmentVf({
      width: 1920,
      height: 1080,
      fps: 24,
      duration: 3,
      interpolate: true,
    });
    expect(interpolated).toContain("minterpolate=fps=24:mi_mode=mci");
    expect(interpolated).not.toContain(",fps=24");
  });
  it("显式传入 fadeIn / fadeOut 才拼淡变，起点按时长钳制并保留两位小数", () => {
    const vf = buildSegmentVf({
      width: 1280,
      height: 720,
      fps: 24,
      duration: 3,
      fadeIn: 0.5,
      fadeOut: 0.5,
    });
    expect(vf).toContain("fade=t=in:st=0:d=0.50");
    expect(vf).toContain("fade=t=out:st=2.50:d=0.50");
  });
  it("淡变参数超过镜头时长时钳制在时长内且不出现负起点", () => {
    const vf = buildSegmentVf({
      width: 1280,
      height: 720,
      fps: 24,
      duration: 0.8,
      fadeIn: 1,
      fadeOut: 1,
    });
    expect(vf).toContain("fade=t=in:st=0:d=0.80");
    expect(vf).toContain("fade=t=out:st=0.00:d=0.80");
  });
  it("交付前放大启用时用 lanczos 高质量重采样到目标分辨率", () => {
    const vf = buildSegmentVf({
      width: 1920,
      height: 1080,
      fps: 24,
      duration: 3,
      highQualityScale: true,
    });
    expect(vf).toContain("scale=1920:1080:force_original_aspect_ratio=decrease:flags=lanczos");
  });
});

describe("字幕源与整片 SRT（ISSUE #5210）", () => {
  it("字幕只取台词；没有台词时返回空串，不回退标题或提示词", () => {
    expect(subtitleTextOf({ dialogue: "  你好，世界  " })).toBe("你好，世界");
    expect(subtitleTextOf({ dialogue: "  " })).toBe("");
    expect(subtitleTextOf({ dialogue: null })).toBe("");
    expect(subtitleTextOf({})).toBe("");
  });
  it("整片 SRT 按镜头时长累加，空文本跳过且编号连续", () => {
    expect(
      buildFilmSrt([
        { dur: 3.9, text: "第一句" },
        { dur: 2, text: "" },
        { dur: 2.5, text: "第二句" },
      ]),
    ).toBe(
      "1\n00:00:00,000 --> 00:00:03,000\n第一句\n\n" + "2\n00:00:05,000 --> 00:00:08,000\n第二句\n",
    );
  });
  it("传入转场时间线起点时从该起点排字幕，不再按镜头时长简单累加", () => {
    expect(
      buildFilmSrt([
        { dur: 3, start: 0, text: "第一句" },
        { dur: 3, start: 2.5, text: "第二句" },
      ]),
    ).toBe(
      "1\n00:00:00,000 --> 00:00:03,000\n第一句\n\n" + "2\n00:00:02,000 --> 00:00:05,000\n第二句\n",
    );
  });
});

describe("buildSrtBody", () => {
  it("产出一条字幕：0 → 镜头整秒，含文本", () => {
    expect(buildSrtBody({ text: "开场", dur: 3.9 })).toBe(
      "1\n00:00:00,000 --> 00:00:03,000\n开场\n",
    );
  });

  it("≥60s 的镜头进位到分，不产出非法秒位（#4739 回归）", () => {
    /* 缺陷现场：padStart(2,"0") 拼出 00:00:75,000（秒位必须 00-59），
     * 字幕烧录失败、长镜头字幕被静默丢弃。 */
    expect(buildSrtBody({ text: "长镜", dur: 75 })).toBe(
      "1\n00:00:00,000 --> 00:01:15,000\n长镜\n",
    );
    expect(formatSrtTimestamp(60)).toBe("00:01:00,000");
    expect(formatSrtTimestamp(3599)).toBe("00:59:59,000");
    expect(formatSrtTimestamp(3600)).toBe("01:00:00,000");
  });
});

describe("buildNormalizeArgs", () => {
  const base = {
    clip: "/abs/a.mp4",
    vf: "scale=1:1",
    dur: 2,
    out: "/tmp/seg_0.mp4",
  };

  it("带字幕时接 subtitles 滤镜，且转义路径", () => {
    const args = buildNormalizeArgs({ ...base, srtPath: "/tmp/seg_0.srt" });
    const vfIdx = args.indexOf("-vf");
    expect(args[vfIdx + 1]).toContain(",subtitles='/tmp/seg_0.srt'");
  });

  it("给定样式时把 force_style 接到 subtitles 滤镜", () => {
    const args = buildNormalizeArgs({
      ...base,
      forceStyle: "FontName=Noto Sans CJK SC,FontSize=28,Outline=2",
      srtPath: "/tmp/seg_0.srt",
    });
    const vfIdx = args.indexOf("-vf");
    expect(args[vfIdx + 1]).toContain(
      ":force_style='FontName=Noto Sans CJK SC,FontSize=28,Outline=2'",
    );
  });

  it("无字幕（srtPath=null）时不接 subtitles 滤镜", () => {
    const args = buildNormalizeArgs({ ...base, srtPath: null });
    const vfIdx = args.indexOf("-vf");
    expect(args[vfIdx + 1]).toBe("scale=1:1");
    expect(args.join(" ")).not.toContain("subtitles");
  });

  it("两份调用的编码参数逐字一致，仅差 subtitles（证明孪生已合并）", () => {
    const withSub = buildNormalizeArgs({ ...base, srtPath: "/tmp/seg_0.srt" });
    const without = buildNormalizeArgs({ ...base, srtPath: null });
    // 除 -vf 那一项，其余参数完全相同
    const vfIdx = withSub.indexOf("-vf");
    expect(withSub.filter((_, i) => i !== vfIdx + 1)).toEqual(
      without.filter((_, i) => i !== vfIdx + 1),
    );
  });

  it("默认母版档显式写 crf 17 / preset slow / pix_fmt yuv420p；审片档为 crf 20 / medium", () => {
    const master = buildNormalizeArgs({ ...base, srtPath: null }).join(" ");
    expect(master).toContain("-c:v libx264 -crf 17 -preset slow -pix_fmt yuv420p");
    const review = buildNormalizeArgs({
      ...base,
      encodeProfile: "review",
      srtPath: null,
    }).join(" ");
    expect(review).toContain("-c:v libx264 -crf 20 -preset medium -pix_fmt yuv420p");
  });
});

describe("buildSubtitleBurnArgs", () => {
  it("字幕烧录只重编码视频并原样复制音频，带 force_style", () => {
    const args = buildSubtitleBurnArgs({
      forceStyle: "FontName=Noto Sans CJK SC,FontSize=28,Outline=2,MarginV=32",
      input: "/tmp/base.mp4",
      output: "/tmp/final.mp4",
      srtPath: "/tmp/film.srt",
    });
    expect(args).toContain("/tmp/base.mp4");
    expect(args.at(-1)).toBe("/tmp/final.mp4");
    expect(args.join(" ")).toContain(
      "force_style='FontName=Noto Sans CJK SC,FontSize=28,Outline=2,MarginV=32'",
    );
    expect(args.join(" ")).toContain("-c:a copy");
    expect(args.join(" ")).not.toContain("aac");
    expect(args.join(" ")).toContain("-crf 17 -preset slow -pix_fmt yuv420p");
  });

  it("字幕烧录支持审片档编码预设", () => {
    const args = buildSubtitleBurnArgs({
      encodeProfile: "review",
      forceStyle: "FontName=A",
      input: "/tmp/base.mp4",
      output: "/tmp/final.mp4",
      srtPath: "/tmp/film.srt",
    });
    expect(args.join(" ")).toContain("-crf 20 -preset medium");
  });
});

describe("clipPathOf", () => {
  /* 期望值一律现算，且根从唯一出处取（在测试里重抄落点 = 搬根那天假红）。 */
  const CWD = path.resolve(`${path.sep}proj`);
  const at = (...segs: Array<string>) => path.join(generatedRoot(CWD), ...segs);

  it("执行器写进库里的 /api/generated/… 解析到产物根，不是 public/api/…", () => {
    /* 这条就是「合成成片每次都失败」的判据。库里 `filmShot.videoPath` 的值来自
     * `TaskImage.localPath`，而那是 `taskOutputUrl()` 写的 `/api/generated/…`；
     * 旧实现只剥前导斜杠再拼 `public`，得到 `<cwd>/public/api/generated/…`
     * —— 那个目录不存在，ffmpeg 每个镜头都报找不到输入。 */
    expect(clipPathOf(CWD, "/api/generated/films/x.mp4")).toBe(at("films", "x.mp4"));
  });

  it("历史留下的 /generated/… 与 /api/generated/… 同答案", () => {
    // 两种形状都是「同一个磁盘位置」的写法：老数据与 proxy rewrite 前的 URL 用后者。
    expect(clipPathOf(CWD, "/generated/films/x.mp4")).toBe(
      clipPathOf(CWD, "/api/generated/films/x.mp4"),
    );
  });

  it("越界与非产物地址返回 null（处置留给调用点）", () => {
    expect(clipPathOf(CWD, "/api/generated/../../secrets.env")).toBeNull();
    expect(clipPathOf(CWD, "/api/other/films/x.mp4")).toBeNull();
    expect(clipPathOf(CWD, "https://cdn/x.mp4")).toBeNull();
  });
});
