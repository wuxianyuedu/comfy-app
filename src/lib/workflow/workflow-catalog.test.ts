import { describe, expect, it } from "vitest";

import {
  isLipSyncWorkflowRow,
  isTtsWorkflowRow,
  matchesWorkflowCatalogKind,
  voiceCatalogFromWorkflows,
} from "./workflow-catalog";

function io(options: Array<string>, defaultValue?: string) {
  return {
    voice: {
      ...(defaultValue === undefined ? {} : { defaultValue }),
      direction: "input",
      kind: "widget",
      name: "voice",
      nodeId: "1",
      options,
    },
  };
}

describe("workflow-catalog 工作流 / 音色目录纯判据", () => {
  it("按任务类型与模式码归类，停用工作流不进任何目录", () => {
    const image = { enabled: true, name: "文生图", taskType: "T2I" };
    const video = { enabled: true, name: "图生视频", taskType: "I2V" };
    const tts = { enabled: true, name: "配音", taskType: "TTS" };
    const lipsyncRow = {
      enabled: true,
      name: "口型视频",
      rawJson: JSON.stringify({ prompt: { audio: "{{audio}}" } }),
      taskType: "I2V",
    };
    const disabled = { enabled: false, name: "停用配音", taskType: "TTS" };

    expect(matchesWorkflowCatalogKind(image, "image")).toBe(true);
    expect(matchesWorkflowCatalogKind(image, "video")).toBe(false);
    expect(matchesWorkflowCatalogKind(video, "video")).toBe(true);
    expect(matchesWorkflowCatalogKind(tts, "tts")).toBe(true);
    expect(
      isTtsWorkflowRow({ enabled: true, name: "音频流", modes: '["T2S"]', taskType: "x" }),
    ).toBe(true);
    expect(isLipSyncWorkflowRow(lipsyncRow)).toBe(true);
    expect(matchesWorkflowCatalogKind(lipsyncRow, "lipsync")).toBe(true);
    expect(matchesWorkflowCatalogKind(lipsyncRow, "video")).toBe(true);
    expect(isTtsWorkflowRow(disabled)).toBe(false);
    expect(matchesWorkflowCatalogKind(disabled, "tts")).toBe(false);
  });

  it("音色目录从工作流 IO 枚举取 id，合并同 id 来源工作流并去重", () => {
    expect(
      voiceCatalogFromWorkflows([
        { id: "wf-1", workflowIO: io(["女声A", "男声B"], "女声A") },
        { id: "wf-2", workflowIO: io(["女声A", "少年音"]) },
      ]),
    ).toEqual([
      { id: "女声A", name: "女声A", workflowIds: ["wf-1", "wf-2"] },
      { id: "男声B", name: "男声B", workflowIds: ["wf-1"] },
      { id: "少年音", name: "少年音", workflowIds: ["wf-2"] },
    ]);
    expect(voiceCatalogFromWorkflows([{ id: "wf-3", workflowIO: null }])).toEqual([]);
  });
});
