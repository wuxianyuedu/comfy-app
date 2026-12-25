// 成片口型工作流解析：候选只收视频类 + 启用 + 模板含 {{audio}}；影片配置优先、缺省回落全局。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listByUser, findByIdForUser, globalTemplate } = vi.hoisted(() => ({
  listByUser: vi.fn(),
  findByIdForUser: vi.fn(),
  globalTemplate: vi.fn<() => unknown>(() => null),
}));

vi.mock("~/lib/core/repository", () => ({
  workflowTemplateRepository: { findByIdForUser, listByUser },
}));
vi.mock("~/server/workshop/comfyui", () => ({ lipSyncWorkflowTemplate: globalTemplate }));

import {
  isLipSyncWorkflowRow,
  listLipSyncWorkflowOptions,
  resolveFilmLipSyncTemplate,
} from "./film-lip-sync";

beforeEach(() => {
  vi.clearAllMocks();
  listByUser.mockResolvedValue([]);
  findByIdForUser.mockResolvedValue(null);
  globalTemplate.mockReturnValue(null);
});

describe("isLipSyncWorkflowRow", () => {
  it("只认启用的视频类且模板含 {{audio}} 占位的工作流", () => {
    expect(
      isLipSyncWorkflowRow({
        enabled: true,
        name: "口型",
        rawJson: { "1": { inputs: { audio: "{{audio}}" } } },
        taskType: "I2V",
      }),
    ).toBe(true);
    expect(
      isLipSyncWorkflowRow({
        enabled: false,
        name: "停用",
        rawJson: { audio: "{{audio}}" },
        taskType: "I2V",
      }),
    ).toBe(false);
    expect(isLipSyncWorkflowRow({ name: "无占位", rawJson: {}, taskType: "I2V" })).toBe(false);
    expect(
      isLipSyncWorkflowRow({
        name: "音频类",
        rawJson: { audio: "{{audio}}" },
        taskType: "T2S",
      }),
    ).toBe(false);
  });
});

describe("listLipSyncWorkflowOptions", () => {
  it("筛出候选并只回 id / name", async () => {
    listByUser.mockResolvedValue([
      { enabled: true, id: "wf-lip", name: "口型 A", rawJson: { s: "{{audio}}" }, taskType: "I2V" },
      { enabled: true, id: "wf-plain", name: "普通", rawJson: { s: "x" }, taskType: "I2V" },
      { enabled: false, id: "wf-off", name: "停用", rawJson: { s: "{{audio}}" }, taskType: "I2V" },
    ]);
    expect(await listLipSyncWorkflowOptions("u1")).toEqual([{ id: "wf-lip", name: "口型 A" }]);
  });
});

describe("resolveFilmLipSyncTemplate", () => {
  it("影片配置工作流有效 → 用它的 rawJson，不回落全局", async () => {
    findByIdForUser.mockResolvedValue({
      enabled: true,
      id: "wf-lip",
      name: "口型",
      rawJson: { "1": { inputs: { audio: "{{audio}}" } } },
      taskType: "I2V",
    });
    globalTemplate.mockReturnValue({ global: true });
    const res = await resolveFilmLipSyncTemplate({ filmLipSyncWorkflowId: "wf-lip", userId: "u1" });
    expect(res).toEqual({
      source: "film",
      template: { "1": { inputs: { audio: "{{audio}}" } } },
      workflowId: "wf-lip",
    });
  });

  it("未配置 → 回落全局 JSON；配置失效 → 回落全局并带可见 warning", async () => {
    globalTemplate.mockReturnValue({ global: true });
    expect(await resolveFilmLipSyncTemplate({ userId: "u1" })).toEqual({
      source: "global",
      template: { global: true },
      workflowId: "",
    });

    findByIdForUser.mockResolvedValue(null);
    const res = await resolveFilmLipSyncTemplate({
      filmLipSyncWorkflowId: "wf-gone",
      userId: "u1",
    });
    expect(res.source).toBe("global");
    expect(res.template).toEqual({ global: true });
    expect(res.warning).toContain("wf-gone");
    expect(res.warning).toContain("回落");
  });
});
