/**
 * 成片交付规格与编码预设纯函数契约：缺省 16:9 / 1080p / 24 fps、项目规格归一、
 * 1080p 等价像素换算（竖屏同样 1080×1920）、母版 / 审片两档 x264 参数。
 */
import { describe, expect, it } from "vitest";

import { sizeSpecDims } from "~/lib/media/size-presets";
import {
  DEFAULT_FILM_ENCODE_PROFILE,
  DEFAULT_FILM_FRAMES_PER_SHOT,
  DEFAULT_FILM_OUTPUT_SPEC,
  DEFAULT_SHOT_GENERATION_FPS,
  FILM_ENCODE_PROFILES,
  filmEncodeProfileOf,
  filmOutputSizeSummary,
  filmOutputToSizeSpec,
  filmVideoEncodeArgs,
  mergeFilmOutputSpec,
  normalizeFilmOutputSpec,
  resolveFilmSizeSpec,
} from "./film-output";

describe("成片默认规格", () => {
  it("默认 16:9 / 1080p / 24 fps，逐镜仍是 16 fps / 49 帧", () => {
    expect(DEFAULT_FILM_OUTPUT_SPEC).toEqual({
      clarity: "1080p",
      fps: 24,
      ratio: "16:9 横屏",
    });
    expect(DEFAULT_SHOT_GENERATION_FPS).toBe(16);
    expect(DEFAULT_FILM_FRAMES_PER_SHOT).toBe(49);
  });

  it("normalizeFilmOutputSpec 接受短比例与视频别名，脏值回落默认", () => {
    expect(normalizeFilmOutputSpec({ ratio: "9:16", clarity: "720p", fps: 30 })).toEqual({
      ratio: "9:16 竖屏",
      clarity: "1k",
      fps: 30,
    });
    expect(normalizeFilmOutputSpec({ ratio: "4:3", clarity: "1440p", fps: 25 })).toEqual({
      ratio: "4:3",
      clarity: "2k",
      fps: 25,
    });
    expect(normalizeFilmOutputSpec({ ratio: "不存在", clarity: "bogus", fps: 999 })).toEqual(
      DEFAULT_FILM_OUTPUT_SPEC,
    );
    expect(normalizeFilmOutputSpec(null)).toEqual(DEFAULT_FILM_OUTPUT_SPEC);
  });
});

describe("成片规格到尺寸表达", () => {
  it("1080p 折算为 1920×1080；9:16 竖屏为 1080×1920", () => {
    expect(sizeSpecDims(filmOutputToSizeSpec(DEFAULT_FILM_OUTPUT_SPEC), "video")).toEqual({
      height: 1080,
      width: 1920,
    });
    expect(
      sizeSpecDims(
        filmOutputToSizeSpec({ ratio: "9:16 竖屏", clarity: "1080p", fps: 24 }),
        "video",
      ),
    ).toEqual({ height: 1920, width: 1080 });
  });

  it("4k 走高分辨率档；resolveFilmSizeSpec 缺省出 1080p 且收窄为尺寸表达", () => {
    expect(
      sizeSpecDims(filmOutputToSizeSpec({ ratio: "16:9 横屏", clarity: "4k", fps: 24 }), "video"),
    ).toEqual({ height: 2160, width: 3840 });
    expect(resolveFilmSizeSpec(undefined)).toEqual({
      ratio: "16:9 横屏",
      clarity: "2.0736M",
      multiple: 8,
    });
    expect(resolveFilmSizeSpec({ ratio: "9:16", clarity: "2k" })).toEqual({
      ratio: "9:16 竖屏",
      clarity: "2k",
      multiple: 64,
    });
  });

  it("局部更新只覆盖给出的字段", () => {
    const current = { clarity: "1080p", fps: 24, ratio: "16:9 横屏" };
    expect(mergeFilmOutputSpec(current, { fps: 30 })).toEqual({
      clarity: "1080p",
      fps: 30,
      ratio: "16:9 横屏",
    });
    expect(mergeFilmOutputSpec(current, { ratio: "9:16" }).ratio).toBe("9:16 竖屏");
  });

  it("交付前放大开关可选持久化，关闭后归一结果不再带该键", () => {
    expect(
      normalizeFilmOutputSpec({ clarity: "1080p", fps: 24, ratio: "16:9", upscaleToTarget: true }),
    ).toEqual({
      clarity: "1080p",
      fps: 24,
      ratio: "16:9 横屏",
      upscaleToTarget: true,
    });
    const on = mergeFilmOutputSpec(DEFAULT_FILM_OUTPUT_SPEC, { upscaleToTarget: true });
    expect(on.upscaleToTarget).toBe(true);
    const off = mergeFilmOutputSpec(on, { upscaleToTarget: false });
    expect(off).toEqual(DEFAULT_FILM_OUTPUT_SPEC);
    expect(off).not.toHaveProperty("upscaleToTarget");
  });

  it("界面摘要把 2.0736M/8 还原成 1080p", () => {
    expect(filmOutputSizeSummary(filmOutputToSizeSpec(DEFAULT_FILM_OUTPUT_SPEC))).toBe(
      "16:9 / 1080p",
    );
  });
});

describe("x264 编码预设", () => {
  it("母版档缺省；母版 crf17/slow，审片 crf20/medium，均带 yuv420p", () => {
    expect(DEFAULT_FILM_ENCODE_PROFILE).toBe("master");
    expect(FILM_ENCODE_PROFILES.master).toMatchObject({ crf: 17, preset: "slow" });
    expect(FILM_ENCODE_PROFILES.review).toMatchObject({ crf: 20, preset: "medium" });
    expect(filmEncodeProfileOf(undefined).id).toBe("master");
    expect(filmEncodeProfileOf("review").id).toBe("review");
    expect(filmEncodeProfileOf("unknown").id).toBe("master");
    expect(filmVideoEncodeArgs()).toEqual([
      "-c:v",
      "libx264",
      "-crf",
      "17",
      "-preset",
      "slow",
      "-pix_fmt",
      "yuv420p",
    ]);
    expect(filmVideoEncodeArgs("review")).toEqual([
      "-c:v",
      "libx264",
      "-crf",
      "20",
      "-preset",
      "medium",
      "-pix_fmt",
      "yuv420p",
    ]);
  });
});
