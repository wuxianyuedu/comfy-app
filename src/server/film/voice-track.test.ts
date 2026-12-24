/**
 * 逐镜配音（ISSUE #5213）：声音归属、TTS 载荷、重试口径与 ffmpeg 混音参数的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import {
  audioPathOfParams,
  buildDialogueMixArgs,
  resolveVoice,
  shouldRetryTts,
  ttsParamsOf,
  type VoiceBinding,
} from "./voice-track";

describe("resolveVoice", () => {
  const characters = [
    { id: "c1", voice: { dialect: "四川话", speed: 1.2, timbre: "女声-A" } },
    { id: "c2", voice: { timbre: "男声-B" } },
  ];

  it("镜头覆写优先于角色绑定", () => {
    expect(resolveVoice(characters, ["c1"], { timbre: "旁白" })).toEqual({ timbre: "旁白" });
  });

  it("按出场顺序取第一个有绑定的角色", () => {
    expect(resolveVoice(characters, ["c2", "c1"], undefined)).toEqual({ timbre: "男声-B" });
  });

  it("没有绑定落空对象，交给工作流默认音色", () => {
    expect(resolveVoice(characters, [], undefined)).toEqual({});
  });

  it("脏值不猜：非对象 / 非数字语速被丢掉", () => {
    expect(resolveVoice([], [], { dialect: 42, speed: -1, timbre: "" })).toEqual({});
  });

  it("角色 voiceId 在 voice 绑定缺 timbre 时补作音色", () => {
    expect(
      resolveVoice(
        [
          { id: "c1", voice: { dialect: "普通话", speed: 1.1 }, voiceId: "v-role" },
          { id: "c2", voiceId: "v-only" },
        ],
        ["c1"],
        undefined,
      ),
    ).toEqual({ dialect: "普通话", speed: 1.1, timbre: "v-role" });
    expect(resolveVoice([{ id: "c2", voiceId: "v-only" }], ["c2"], undefined)).toEqual({
      timbre: "v-only",
    });
  });

  it("voice.language 参与归一与 TTS 载荷", () => {
    expect(resolveVoice([], [], { language: "zh-CN", timbre: "v" })).toEqual({
      language: "zh-CN",
      timbre: "v",
    });
  });
});

describe("ttsParamsOf", () => {
  it("只下发有值的字段，文本去空白", () => {
    const voice: VoiceBinding = { dialect: "普通话", speed: 0.9, timbre: "T1" };
    expect(ttsParamsOf({ dialogue: "  你好  ", voice, workflowId: "wf-tts" })).toEqual({
      dialect: "普通话",
      speed: 0.9,
      text: "你好",
      timbre: "T1",
      workflowId: "wf-tts",
    });
  });

  it("空绑定不塞 null / undefined 进载荷", () => {
    expect(ttsParamsOf({ dialogue: "嗯", voice: {} })).toEqual({ text: "嗯" });
  });
});

describe("shouldRetryTts", () => {
  it("瞬时故障在尝试上限内重试", () => {
    expect(shouldRetryTts(0, "Gateway Timeout")).toBe(true);
    expect(shouldRetryTts(1, "ECONNRESET")).toBe(true);
  });

  it("业务失败与超限都不重试", () => {
    expect(shouldRetryTts(0, "工作流不存在")).toBe(false);
    expect(shouldRetryTts(2, "timeout")).toBe(false);
  });
});

describe("buildDialogueMixArgs", () => {
  it("逐镜对白按起点 adelay 对齐，对白作 sidechain 让 BGM 闪避（ISSUE #5307）", () => {
    const args = buildDialogueMixArgs({
      bgm: "/tmp/bgm.mp3",
      dialogueTracks: [
        { file: "/tmp/a.mp3", start: 0 },
        { file: "/tmp/b.mp3", start: 2.5 },
      ],
      output: "/tmp/out.mp4",
      video: "/tmp/concat.mp4",
    });
    expect(args).toEqual([
      "-y",
      "-i",
      "/tmp/concat.mp4",
      "-i",
      "/tmp/a.mp3",
      "-i",
      "/tmp/b.mp3",
      "-i",
      "/tmp/bgm.mp3",
      "-filter_complex",
      "[1:a]adelay=0|0[d0];[2:a]adelay=2500|2500[d1];" +
        "[d0][d1]amix=inputs=2:dropout_transition=0:normalize=0[dg];" +
        "[dg]asplit=2[dgout][dgsc];" +
        "[3:a][dgsc]sidechaincompress=threshold=0.01:ratio=12:attack=300:release=500[ducked];" +
        "[dgout][ducked]amix=inputs=2:dropout_transition=0[a];" +
        "[a]loudnorm=I=-16:TP=-1.5:LRA=11[al]",
      "-map",
      "0:v",
      "-map",
      "[al]",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-shortest",
      "/tmp/out.mp4",
    ]);
  });

  it("单条对白 + BGM 也走 ducking：对白既不丢也作 sidechain", () => {
    const args = buildDialogueMixArgs({
      bgm: "/tmp/bgm.mp3",
      dialogueTracks: [{ file: "/tmp/a.mp3", start: 1 }],
      output: "/tmp/out.mp4",
      video: "/tmp/concat.mp4",
    });
    const fc = args[args.indexOf("-filter_complex") + 1] ?? "";
    expect(fc).toContain("[1:a]adelay=1000|1000[d0]");
    expect(fc).toContain("[2:a][dgsc]sidechaincompress=");
    expect(fc).toContain("[dgout][ducked]amix=inputs=2");
  });

  it("静音镜缺席：只有 BGM 时 inputs=1", () => {
    const args = buildDialogueMixArgs({
      bgm: "/tmp/bgm.mp3",
      dialogueTracks: [],
      output: "/tmp/out.mp4",
      video: "/tmp/concat.mp4",
    });
    const fc = args[args.indexOf("-filter_complex") + 1] ?? "";
    expect(fc).toContain("[1:a]amix=inputs=1:dropout_transition=0[a]");
  });

  it("没有任何音轨时只复制画面", () => {
    const args = buildDialogueMixArgs({
      dialogueTracks: [],
      output: "/tmp/out.mp4",
      video: "/tmp/concat.mp4",
    });
    expect(args).toEqual([
      "-y",
      "-i",
      "/tmp/concat.mp4",
      "-map",
      "0:v",
      "-c",
      "copy",
      "/tmp/out.mp4",
    ]);
  });

  it("BGM 循环、音量与淡入淡出进入输入参数与滤镜图", () => {
    const args = buildDialogueMixArgs({
      bgm: "/tmp/bgm.mp3",
      bgmVolume: 0.5,
      bgmFadeIn: 1,
      bgmFadeOut: 2,
      bgmLoop: true,
      duration: 10,
      dialogueTracks: [{ file: "/tmp/a.mp3", start: 0 }],
      ducking: false,
      loudnorm: false,
      output: "/tmp/out.mp4",
      video: "/tmp/concat.mp4",
    });
    expect(args).toContain("-stream_loop");
    expect(args[args.indexOf("-stream_loop") + 1]).toBe("-1");
    const fc = args[args.indexOf("-filter_complex") + 1] ?? "";
    expect(fc).toContain("[2:a]volume=0.5,afade=t=in:st=0:d=1.00,afade=t=out:st=8.00:d=2.00[bgm]");
    expect(fc).not.toContain("loudnorm");
    expect(args).toContain("[a]");
  });

  it("BGM 音量倍率、关闭闪避与 loudnorm 进入滤镜图", () => {
    const args = buildDialogueMixArgs({
      bgm: "/tmp/bgm.mp3",
      bgmVolume: 0.4,
      dialogueTracks: [{ file: "/tmp/a.mp3", start: 0 }],
      ducking: false,
      loudnorm: true,
      output: "/tmp/out.mp4",
      video: "/tmp/concat.mp4",
    });
    const fc = args[args.indexOf("-filter_complex") + 1] ?? "";
    expect(fc).toContain("[2:a]volume=0.4[bgm]");
    expect(fc).not.toContain("sidechaincompress");
    expect(fc).toContain("[dg][bgm]amix=inputs=2:dropout_transition=0[a]");
    expect(fc).toContain("[a]loudnorm=I=-16:TP=-1.5:LRA=11[al]");
    expect(args).toContain("[al]");
  });

  it("选段对白轨先按原片区间裁剪再按成片起点对齐", () => {
    const args = buildDialogueMixArgs({
      dialogueTracks: [
        { duration: 1, file: "/tmp/a.mp3", start: 2, trimStart: 1 },
        { file: "/tmp/b.mp3", start: 3 },
      ],
      ducking: false,
      loudnorm: false,
      output: "/tmp/out.mp4",
      video: "/tmp/concat.mp4",
    });
    const fc = args[args.indexOf("-filter_complex") + 1] ?? "";
    expect(fc).toContain(
      "[1:a]atrim=start=1.00:end=2.00,asetpts=PTS-STARTPTS,adelay=2000|2000[d0]",
    );
    expect(fc).toContain("[2:a]adelay=3000|3000[d1]");
  });
});

describe("audioPathOfParams", () => {
  it("只认非空字符串，脏形状当没配音", () => {
    expect(audioPathOfParams({ audioPath: "/api/generated/a.mp3" })).toBe("/api/generated/a.mp3");
    expect(audioPathOfParams({ audioPath: 42 })).toBeNull();
    expect(audioPathOfParams(null)).toBeNull();
  });
});
