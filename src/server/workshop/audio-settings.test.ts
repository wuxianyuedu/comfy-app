/**
 * 会话级音频配置：JSON 落盘 / 归一 / 覆写与清空。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  defaultAudioSettings,
  normalizeAudioSettings,
  readAudioSettings,
  writeAudioSettings,
} from "./audio-settings";

let tempDir = "";
let previous: string | undefined;

beforeEach(async () => {
  previous = process.env["COMFY_APP_DATA_DIR"];
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "workshop-audio-settings-"));
  process.env["COMFY_APP_DATA_DIR"] = tempDir;
});

afterEach(async () => {
  if (previous === undefined) {
    delete process.env["COMFY_APP_DATA_DIR"];
  } else {
    process.env["COMFY_APP_DATA_DIR"] = previous;
  }
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe("workshop audio settings", () => {
  it("缺文件时返回默认值（BGM 无、字幕开、词级开、zh-CN）", async () => {
    expect(await readAudioSettings("sess_a")).toEqual(defaultAudioSettings());
  });

  it("写入 BGM / 字幕 / TTS 工作流后可读回，并按 session 隔离", async () => {
    await writeAudioSettings("sess_a", {
      bgm: { ducking: false, name: "bgm-main.mp3", volume: 0.5 },
      subtitles: { language: "en-US", on: false, wordLevel: true },
      ttsWorkflowId: "wf-tts",
    });
    const got = await readAudioSettings("sess_a");
    expect(got).toEqual({
      bgm: { ducking: false, name: "bgm-main.mp3", volume: 0.5 },
      subtitles: { language: "en-US", on: false, wordLevel: true },
      ttsWorkflowId: "wf-tts",
    });
    expect(await readAudioSettings("sess_b")).toEqual(defaultAudioSettings());
  });

  it("bgm=null 清空 BGM；ttsWorkflowId=null 清空默认工作流；其余字段保留", async () => {
    await writeAudioSettings("sess_a", {
      bgm: { ducking: true, name: "a.mp3", volume: 0.3 },
      ttsWorkflowId: "wf-tts",
    });
    const cleared = await writeAudioSettings("sess_a", { bgm: null, ttsWorkflowId: null });
    expect(cleared.bgm).toBeNull();
    expect(cleared.ttsWorkflowId).toBeUndefined();
    expect(cleared.subtitles.on).toBe(true);
  });

  it("脏 JSON / 越界音量 / 空曲目名被归一，不猜", () => {
    expect(normalizeAudioSettings(null)).toEqual(defaultAudioSettings());
    expect(
      normalizeAudioSettings({
        bgm: { ducking: "yes", name: "a.mp3", volume: 99 },
        subtitles: { language: " ", on: "no", wordLevel: 1 },
      }),
    ).toEqual({
      bgm: { ducking: true, name: "a.mp3", volume: 2 },
      subtitles: { language: "zh-CN", on: true, wordLevel: true },
    });
    expect(normalizeAudioSettings({ bgm: { name: "" } }).bgm).toBeNull();
  });

  it("sessionId 含路径分隔符时落盘文件名被清洗", async () => {
    await writeAudioSettings("../evil/../sess", { ttsWorkflowId: "wf" });
    const files = await fs.readdir(path.join(tempDir, "workshop-audio"));
    expect(files).toHaveLength(1);
    expect(files[0]).not.toContain("/");
    expect(files[0]).not.toContain("\\");
    expect(path.resolve(tempDir, "workshop-audio", files[0] ?? "")).toContain(
      path.resolve(tempDir, "workshop-audio"),
    );
  });
});
