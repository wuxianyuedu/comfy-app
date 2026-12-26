import { describe, expect, it } from "vitest";

import {
  appendShotReworkHistory,
  buildShotReworkTraceInput,
  isUsableReworkRegion,
  maskCustomInputIdOf,
  maskPixelRect,
  shotReworkEntryLabel,
  workflowsForShotRework,
} from "./shot-rework";

const workflows = [
  { category: "image", id: "wf-inpaint", modes: ["T2I", "Inpaint"], name: "局部重绘" },
  { category: "image", id: "wf-upscale", modes: ["T2I", "Upscale"], name: "动漫放大" },
  { category: "video", id: "wf-video", modes: ["Upscale"], name: "视频放大" },
  { category: "image", id: "wf-plain", modes: ["T2I"], name: "文生图" },
];

describe("shot-rework 工作流筛选", () => {
  it("按声明模式挑图片工作流，不从名称或类别反推", () => {
    expect(workflowsForShotRework(workflows, "local-redraw").map((item) => item.id)).toEqual([
      "wf-inpaint",
    ]);
    expect(workflowsForShotRework(workflows, "upscale").map((item) => item.id)).toEqual([
      "wf-upscale",
    ]);
  });
});

describe("shot-rework 蒙版几何", () => {
  it("归一区域折算成像素矩形，并夹在蒙版图边界内", () => {
    expect(maskPixelRect({ height: 0.5, width: 0.25, x: 0.5, y: 0.25 }, 800, 600)).toEqual({
      height: 300,
      width: 200,
      x: 400,
      y: 150,
    });
    expect(maskPixelRect({ height: 1, width: 1, x: 0.9, y: 0.9 }, 100, 100)).toEqual({
      height: 10,
      width: 10,
      x: 90,
      y: 90,
    });
    expect(maskPixelRect({ height: 0, width: 0, x: -2, y: -2 }, 100, 100)).toEqual({
      height: 1,
      width: 1,
      x: 0,
      y: 0,
    });
  });

  it("过小的框选视为误触", () => {
    expect(isUsableReworkRegion({ height: 0.001, width: 0.5, x: 0, y: 0 })).toBe(false);
    expect(isUsableReworkRegion({ height: 0.2, width: 0.2, x: 0.1, y: 0.1 })).toBe(true);
  });
});

describe("shot-rework 任务追溯入参", () => {
  it("局部重绘带 parentId / reworkKind / mask / maskRegion", () => {
    const trace = buildShotReworkTraceInput({
      kind: "local-redraw",
      mask: "mask_1.png",
      maskRegion: { height: 0.2, width: 0.3, x: 0.1, y: 0.4 },
      originalTaskId: "task-original",
      sourceImage: "/api/generated/a.png",
    });
    expect(trace).toEqual({
      mask: "mask_1.png",
      maskRegion: { height: 0.2, width: 0.3, x: 0.1, y: 0.4 },
      parentId: "task-original",
      reworkKind: "local-redraw",
      sourceImage: "/api/generated/a.png",
    });
  });

  it("放大带 parentId / reworkKind / upscaleFactor，不带蒙版", () => {
    const trace = buildShotReworkTraceInput({
      kind: "upscale",
      originalTaskId: "task-original",
      sourceImage: "/api/generated/a.png",
      upscaleFactor: 4,
    });
    expect(trace).toEqual({
      parentId: "task-original",
      reworkKind: "upscale",
      sourceImage: "/api/generated/a.png",
      upscaleFactor: 4,
    });
    expect(
      buildShotReworkTraceInput({
        kind: "upscale",
        originalTaskId: "task-original",
        sourceImage: "/api/generated/a.png",
        upscaleFactor: null,
      }),
    ).not.toHaveProperty("upscaleFactor");
  });
});

describe("shot-rework 历史与契约蒙版口", () => {
  it("历史新的在前、最多 50 条，并可读出人话标签", () => {
    const entry = {
      kind: "upscale" as const,
      parentTaskId: "task-1",
      taskId: "task-2",
      upscaleFactor: 2 as const,
    };
    const history = appendShotReworkHistory(undefined, entry);
    expect(history[0]).toEqual(entry);
    expect(shotReworkEntryLabel(entry)).toBe("放大 2×");
    expect(
      shotReworkEntryLabel({
        kind: "local-redraw",
        maskRegion: { height: 0.5, width: 0.25, x: 0.1, y: 0.2 },
        parentTaskId: "task-1",
      }),
    ).toContain("局部重绘");
    const many = Array.from({ length: 60 }, (_, index) => ({
      kind: "upscale" as const,
      parentTaskId: `parent-${String(index)}`,
      taskId: `task-${String(index)}`,
    }));
    expect(appendShotReworkHistory(many, entry)).toHaveLength(50);
  });

  it("契约里有图片型蒙版自定义口时优先选中它", () => {
    expect(
      maskCustomInputIdOf({
        customInputs: [
          { id: "custom-text-1", kind: "text", label: "画风" },
          { id: "custom-image-1", kind: "image", label: "参考姿态" },
          { id: "custom-image-2", kind: "image", label: "蒙版区域" },
        ],
        inputs: ["prompt", "custom-text-1", "custom-image-1", "custom-image-2"],
      }),
    ).toBe("custom-image-2");
    expect(
      maskCustomInputIdOf({
        customInputs: [{ id: "custom-image-1", kind: "image", label: "Mask" }],
        inputs: ["prompt", "custom-image-1"],
      }),
    ).toBe("custom-image-1");
    expect(maskCustomInputIdOf({ inputs: ["prompt"] })).toBeNull();
  });
});
