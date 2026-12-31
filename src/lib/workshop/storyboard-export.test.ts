/**
 * 分镜专业字段与导出（ISSUE #5507 / G-QA-FIELD / #5486）：导出行归一、三档格式序列化、
 * 导入未知键报出（不静默吞）的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import {
  editDecisionListExport,
  scriptToFountain,
  storyboardExportRows,
  storyboardImport,
  storyboardToCsv,
} from "./storyboard-export";
import type { Shot } from "./types";

function makeShot(patch: Partial<Shot> = {}): Shot {
  const shot: Shot = {
    id: "shot-1",
    index: 1,
    sceneId: "scene-1",
    sceneHeading: "场景1 · 清晨",
    shotType: "medium",
    description: "雨夜街头",
    characterIds: [],
    prompt: "霓虹倒影，电影感",
    negativePrompt: "",
    status: "idle",
    params: {},
  };
  if (patch.sceneHeading !== undefined) {
    shot.sceneHeading = patch.sceneHeading;
  }
  if (patch.description !== undefined) {
    shot.description = patch.description;
  }
  if (patch.prompt !== undefined) {
    shot.prompt = patch.prompt;
  }
  if (patch.characterIds !== undefined) {
    shot.characterIds = patch.characterIds;
  }
  if (patch.negativePrompt !== undefined) {
    shot.negativePrompt = patch.negativePrompt;
  }
  if (patch.actionBeat !== undefined) {
    shot.actionBeat = patch.actionBeat;
  }
  if (patch.dialogueTiming !== undefined) {
    shot.dialogueTiming = patch.dialogueTiming;
  }
  if (patch.soundMood !== undefined) {
    shot.soundMood = patch.soundMood;
  }
  if (patch.notes !== undefined) {
    shot.notes = patch.notes;
  }
  if (patch.cameraFocalLength !== undefined) {
    shot.cameraFocalLength = patch.cameraFocalLength;
  }
  if (patch.cameraAngle !== undefined) {
    shot.cameraAngle = patch.cameraAngle;
  }
  if (patch.dialogue !== undefined) {
    shot.dialogue = patch.dialogue;
  }
  return shot;
}

describe("storyboardExportRows", () => {
  it("从 Shot 归一导出行；专业字段缺省即缺（不补假值）", () => {
    const rows = storyboardExportRows([makeShot()]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "shot-1",
      index: 1,
      sceneHeading: "场景1 · 清晨",
      shotType: "medium",
      description: "雨夜街头",
      prompt: "霓虹倒影，电影感",
      characterIds: [],
    });
    expect(rows[0]?.cameraFocalLength).toBeUndefined();
    expect(rows[0]?.actionBeat).toBeUndefined();
  });

  it("专业字段给的值原样进入导出行", () => {
    const rows = storyboardExportRows([makeShot({ actionBeat: "推近镜头", soundMood: "压抑" })]);
    expect(rows[0]).toMatchObject({ actionBeat: "推近镜头", soundMood: "压抑" });
  });

  it("机位角度进入导出行与 CSV（与景别并列）", () => {
    const rows = storyboardExportRows([makeShot({ cameraAngle: "low_angle" })]);
    expect(rows[0]?.cameraAngle).toBe("low_angle");
    const csv = storyboardToCsv([makeShot({ cameraAngle: "low_angle" })]);
    expect(csv.split(/\r\n/)[0]).toContain("cameraAngle");
    expect(csv).toContain("low_angle");
  });
});

describe("storyboardToCsv", () => {
  it("带 header + 每镜一行；字段内逗号按 quoting 转义", () => {
    const csv = storyboardToCsv([makeShot({ description: 'a,b "quoted"' })]);
    const lines = csv.split(/\r\n/).filter((line) => line !== "");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("index");
    expect(lines[1]).toContain('"a,b ""quoted"""');
  });
});

describe("scriptToFountain", () => {
  it("按场景汇总 action / dialogue，场景顺序稳定", () => {
    const text = scriptToFountain({
      scriptMarkdown: "# 大纲\n\n场景1",
      shots: [
        makeShot({ sceneHeading: "场景1 · 清晨", description: "雨夜街头", dialogue: "雨，停。" }),
      ],
    });
    expect(text).toContain("Title: 分镜导出");
    expect(text).toContain("Scene 1: 场景1 · 清晨");
    expect(text).toContain("Action: 雨夜街头");
    expect(text).toContain("角色: 雨，停。");
  });
});

describe("editDecisionListExport", () => {
  it("输出 EDL 文本子集：标题 + 镜头行", () => {
    const text = editDecisionListExport({ shots: [makeShot()] });
    expect(text).toContain("TITLE: storyboard-export");
    expect(text).toContain('SHOT 001 场景1 · 清晨 "霓虹倒影，电影感"');
  });
});

describe("storyboardImport", () => {
  const knownKeys = [
    "id",
    "index",
    "sceneHeading",
    "shotType",
    "description",
    "characterIds",
    "prompt",
  ];

  it("JSON 行数组：未知键进 unrecognized，不静默吞", () => {
    const result = storyboardImport(
      [{ id: "shot-1", index: 1, prompt: "p", rogueField: "x" }],
      knownKeys,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toEqual({ id: "shot-1", index: 1, prompt: "p" });
    expect(result.unrecognized).toEqual(["rogueField"]);
  });

  it("CSV（header + 行）能映射回行；未知 header 进 unrecognized", () => {
    const result = storyboardImport(
      "index,sceneHeading,rogueCol\r\n1,场景1 · 清晨,zz\r\n",
      knownKeys,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toEqual({ index: "1", sceneHeading: "场景1 · 清晨" });
    expect(result.unrecognized).toEqual(["rogueCol"]);
  });
});
