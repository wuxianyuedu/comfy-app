import { beforeEach, describe, expect, it, vi } from "vitest";

const synth = vi.hoisted(() =>
  vi.fn<(opts: Record<string, unknown>) => Promise<{ imageUrl: string }>>(() =>
    Promise.resolve({ imageUrl: "/api/generated/preview.png" }),
  ),
);
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory33(synth),
);

import { generateShotPreview } from "./preview";

beforeEach(() => {
  vi.clearAllMocks();
  synth.mockResolvedValue({ imageUrl: "/api/generated/preview.png" });
});

describe("generateShotPreview", () => {
  it("沿用目标比例、种子与参考图，只把清晰度压到 0.25M", async () => {
    const url = await generateShotPreview({
      negative: "lowres",
      projectId: "p1",
      prompt: "a cat",
      referenceImages: ["/api/refs/one.png"],
      seed: 42,
      size: { clarity: "2k", multiple: 64, ratio: "9:16" },
      userId: "u1",
      workflowId: "wf1",
    });
    expect(url).toBe("/api/generated/preview.png");
    expect(synth.mock.calls[0]?.[0]).toMatchObject({
      negative: "lowres",
      prompt: "a cat",
      referenceImages: ["/api/refs/one.png"],
      seed: 42,
      size: { clarity: "0.25M", multiple: 64, ratio: "9:16 竖屏" },
    });
  });

  it("草图失败返回 null，不抛给调用方", async () => {
    synth.mockRejectedValueOnce(new Error("boom"));
    const url = await generateShotPreview({
      projectId: "p1",
      prompt: "a cat",
      seed: 42,
      userId: "u1",
      workflowId: "wf1",
    });
    expect(url).toBeNull();
  });
});
