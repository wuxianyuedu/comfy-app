import { describe, expect, it } from "vitest";

import { videoBody } from "./api-channel-video-body";

/* ── 视频默认请求体逐镜入参透传（与 comfyui 通道同语义，缺省不注入）──── */
describe("videoBody 时长 / 画幅 / 种子透传", () => {
  it("给了才带：duration/size 走上游通行名，seed 沿用生图侧「填了才带」口径", () => {
    const body = videoBody({ duration: 5, prompt: "p", seed: 42, size: "1920x1088" }, "v1");
    expect(body["duration"]).toBe(5);
    expect(body["size"]).toBe("1920x1088");
    expect(body["seed"]).toBe(42);
    expect(body["model"]).toBe("v1");
  });

  it("缺省不注入：duration/seed 缺席、size 空串归一为不下发（旧行为不回归）", () => {
    const body = videoBody({ prompt: "p", size: "" }, "v1");
    expect(body["duration"]).toBeUndefined();
    expect(body["size"]).toBeUndefined();
    expect("seed" in body).toBe(false);
  });
});
