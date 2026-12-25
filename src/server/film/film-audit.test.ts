/**
 * 成片交付承诺自检与观感判据（ISSUE #5276）：滤镜参数、stderr 解析、承诺比对与
 * 黑帧/静音/幻灯片风险的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import {
  auditArgs,
  checkDeliveryPromise,
  checkFilmAudit,
  parseAudit,
  type DeliveryPromise,
} from "./film-audit";

const promise: DeliveryPromise = {
  expectedDuration: 20,
  expectSubtitle: true,
  hasDialogue: true,
  hasSubtitle: true,
  height: 720,
  width: 1280,
};

describe("auditArgs", () => {
  it("视频侧黑帧/冻结 + 音频侧静音，一份 ffmpeg 调用跑完", () => {
    expect(auditArgs("f.mp4")).toEqual([
      "-y",
      "-i",
      "f.mp4",
      "-vf",
      "blackdetect=d=0.2:pix_th=0.10,freezedetect=n=-60dB:d=1.5",
      "-af",
      "silencedetect=noise=-50dB:d=0.6,loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json",
      "-f",
      "null",
      "-",
    ]);
  });
});

describe("parseAudit", () => {
  it("累计黑帧/静音、取最长冻结段与响度；脏行忽略", () => {
    const result = parseAudit(
      [
        "[blackdetect] black_start:0 black_end:1 black_duration:1",
        "[blackdetect] black_start:5 black_end:5.5 black_duration:0.5",
        "[freezedetect] freeze_start:2 freeze_end:4 freeze_duration:2",
        "[freezedetect] freeze_start:8 freeze_end:8.3 freeze_duration:0.3",
        "[silencedetect] silence_end:3 | silence_duration:3",
        '{"input_i" : "-15.42", "input_tp" : "-1.20", "input_lra" : "4.10"}',
        "noise: garbage",
      ].join("\n"),
    );
    expect(result).toEqual({
      blackSeconds: 1.5,
      frozenLongest: 2,
      loudnessLufs: -15.42,
      silentSeconds: 3,
    });
  });

  it("没有检测行时全 0", () => {
    expect(parseAudit("")).toEqual({
      blackSeconds: 0,
      frozenLongest: 0,
      loudnessLufs: null,
      silentSeconds: 0,
    });
  });
});

describe("checkDeliveryPromise", () => {
  it("时长与字幕都兑现时 0 问题", () => {
    expect(checkDeliveryPromise({ duration: 20 }, promise)).toEqual({ errors: [], warnings: [] });
  });

  it("时长差超阈值与有台词却缺字幕都是硬错", () => {
    const result = checkDeliveryPromise({ duration: 5 }, { ...promise, hasSubtitle: false });
    expect(result.errors.join(" ")).toContain("时长 5s 与请求 20s 不符");
    expect(result.errors.join(" ")).toContain("有台词却没有产出字幕");
  });

  it("没有台词时不产出字幕只告警，不判硬错", () => {
    const result = checkDeliveryPromise(
      { duration: 20 },
      { ...promise, hasDialogue: false, hasSubtitle: false },
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings.join(" ")).toContain("所有镜头都没有台词");
  });

  it("字幕烧录失败是交付自检硬错", () => {
    const result = checkDeliveryPromise(
      { duration: 20 },
      { ...promise, hasSubtitle: false, subtitleBurnError: "No such filter" },
    );
    expect(result.errors.join(" ")).toContain("字幕未烧录：No such filter");
  });

  it("额外字幕只告警不硬拦", () => {
    const result = checkDeliveryPromise({ duration: 20 }, { ...promise, expectSubtitle: false });
    expect(result.errors).toEqual([]);
    expect(result.warnings.join(" ")).toContain("带了字幕内容");
  });

  it("有对白未走口型通道的镜头数进交付自检告警", () => {
    const result = checkDeliveryPromise(
      { duration: 20 },
      { ...promise, lipSyncDialogueShots: 3, lipSyncMissedShots: 2 },
    );
    expect(result.warnings.join(" ")).toContain("2 镜有对白但未走口型通道");
  });

  it("应有音轨却缺音轨是交付硬错", () => {
    const result = checkDeliveryPromise(
      { duration: 20, hasAudio: false },
      { ...promise, expectAudio: true },
    );
    expect(result.errors.join(" ")).toContain("成片缺少音轨");
  });
});

describe("checkFilmAudit", () => {
  it("整片全黑 / 全程静音是硬错", () => {
    const result = checkFilmAudit(
      { blackSeconds: 18, frozenLongest: 0, loudnessLufs: -16, silentSeconds: 19 },
      20,
      {
        hasAudio: true,
      },
    );
    expect(result.errors.join(" ")).toContain("几乎全黑");
    expect(result.errors.join(" ")).toContain("几乎全程静音");
  });

  it("转场短黑短静音只告警，不误判成失败", () => {
    const result = checkFilmAudit(
      { blackSeconds: 0.4, frozenLongest: 0, loudnessLufs: -16, silentSeconds: 0.6 },
      20,
      {
        hasAudio: true,
      },
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings.length).toBe(2);
  });

  it("长冻结段给幻灯片风险提示，但 allow 通过", () => {
    const result = checkFilmAudit(
      { blackSeconds: 0, frozenLongest: 12, loudnessLufs: -16, silentSeconds: 0 },
      20,
      {
        hasAudio: false,
      },
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings.join(" ")).toContain("幻灯片感");
  });
});
