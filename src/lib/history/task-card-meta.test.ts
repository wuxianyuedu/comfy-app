/**
 * 历史卡片三项元数据（用户反馈：参考图 / 尺寸 / 视频时长要直接看到）。
 * 判据与详情弹窗共用，这里把「读得到什么才显示什么」钉住 —— 读不到时
 * 返回 null，卡片不渲染，绝不臆造一个尺寸或时长。
 */
import { describe, expect, it } from "vitest";

import { deriveDurationText, deriveReferenceImageNames, deriveSizeText } from "./task-card-meta";

describe("deriveReferenceImageNames", () => {
  it("画布 inputImage + 任务行列 + params 数组并集去重保序", () => {
    expect(
      deriveReferenceImageNames({
        params: {
          inputImage: "canvas.png",
          referenceImages: ["canvas.png", "ref-2.png"],
        },
        referenceImages: ["ref-1.png", "ref-2.png"],
      }),
    ).toEqual(["canvas.png", "ref-1.png", "ref-2.png"]);
  });

  it("存量任务从 workflowInputs 反推：装载计划端点与 workshop-ref 上传形态", () => {
    expect(
      deriveReferenceImageNames({
        params: {
          referenceLoaderPlan: { "45::upload": { id: "rp-1" } },
          workflowInputs: [
            { nodeId: "45", name: "upload", value: "planned.png" },
            { nodeId: "34", name: "image1", value: "workshop-ref-b.png" },
            { nodeId: "12", name: "image", value: "first-frame.png" },
          ],
          firstFrame: "first-frame.png",
        },
      }),
    ).toEqual(["planned.png", "workshop-ref-b.png"]);
  });

  it("没有参考图时返回空数组", () => {
    expect(deriveReferenceImageNames({ params: { prompt: "一只猫" } })).toEqual([]);
  });

  it("历史卡片档把视频首 / 尾帧当参考图，详情档保持原语义（#5615）", () => {
    const params = { firstFrame: "first.png", lastFrame: "last.png" };
    expect(deriveReferenceImageNames({ params, includeFrames: true })).toEqual([
      "first.png",
      "last.png",
    ]);
    expect(deriveReferenceImageNames({ params })).toEqual([]);
  });
});

describe("deriveSizeText", () => {
  it("顶层 size 优先", () => {
    expect(deriveSizeText({ size: "16:9 · 1080p" })).toBe("16:9 · 1080p");
  });

  it("workflowInputs 有 width / height 时给像素尺寸", () => {
    expect(
      deriveSizeText({
        workflowInputs: [
          { name: "width", value: 1920 },
          { name: "height", value: 1080 },
        ],
      }),
    ).toBe("1920×1080");
  });

  it("MiniMax H3 按比例 + 百万像素提交时给 `比例 · NMP`", () => {
    expect(
      deriveSizeText({
        workflowInputs: [
          { name: "aspect_ratio", value: "1:1" },
          { name: "megapixels", value: 1 },
          { name: "multiple", value: 64 },
        ],
      }),
    ).toBe("1:1 · 1MP");
  });

  it("只有尺寸族散 pin 时如实列出；一项都没有返回 null", () => {
    expect(deriveSizeText({ workflowInputs: [{ name: "multiple", value: 32 }] })).toBe(
      "multiple 32",
    );
    expect(deriveSizeText({ prompt: "无尺寸" })).toBeNull();
  });

  it("视频任务常见的 size / video_size 形态也读得到（#5615）", () => {
    expect(deriveSizeText({ video_size: { width: 1920, height: 1080 } })).toBe("1920×1080");
    expect(deriveSizeText({ workflowInputs: [{ name: "size", value: "1080p" }] })).toBe(
      "size 1080p",
    );
    expect(deriveSizeText({ image_size: "1024x1024" })).toBe("1024x1024");
  });
});

describe("deriveDurationText", () => {
  it("duration 是秒数或有单位字符串时原样给短标签", () => {
    expect(deriveDurationText({ duration: 6 })).toBe("6s");
    expect(deriveDurationText({ duration: "5秒" })).toBe("5秒");
    expect(deriveDurationText({ workflowInputs: [{ name: "duration", value: 8 }] })).toBe("8s");
  });

  it("只有帧数时：有 fps 换算成秒，没有就报帧数", () => {
    expect(deriveDurationText({ frames: 150, fps: 25 })).toBe("6s");
    expect(deriveDurationText({ workflowInputs: [{ name: "frames", value: 120 }] })).toBe("120 帧");
  });

  it("视频任务常见的 durationSec / durationMs / videoDuration 形态也读得到（#5615）", () => {
    expect(deriveDurationText({ durationSec: 8 })).toBe("8s");
    expect(deriveDurationText({ durationMs: 6500 })).toBe("6.5s");
    expect(deriveDurationText({ workflowInputs: [{ name: "videoDuration", value: "5秒" }] })).toBe(
      "5秒",
    );
  });

  it("没有时长信息返回 null", () => {
    expect(deriveDurationText({ prompt: "没有时长" })).toBeNull();
  });
});
