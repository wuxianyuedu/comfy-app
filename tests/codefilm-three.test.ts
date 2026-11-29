/** P3-B②：Three.js 渲染页壳与执行器测试（不真起浏览器，注入假 page）。 */
import { describe, expect, it, vi } from "vitest";

/* render-three 顶层经 compose-film 带出 db → env 校验；本测试注入全部 IO，用测试库桩。 */
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("./helpers/test-db");
  return { db: createTestDb() };
});

import { buildThreePage, sampleFrames } from "~/lib/codefilm/three-page";
import { renderThree, resolveBrowserExecutable } from "~/server/codefilm/render-three";
import type { RenderPlan } from "~/lib/codefilm/render-plan";

const PLAN: RenderPlan = {
  entities: [
    { id: "hero", kind: "box", position: { x: 0, y: 0, z: 0 }, size: { height: 2, width: 1 } },
  ],
  fps: 24,
  frames: [{ actorId: "hero", frame: 0, fxRef: null, pose: "蓄力", shotId: "s1" }],
  shots: [{ endFrame: 24, id: "s1", startFrame: 0 }],
  title: "测试片",
  totalFrames: 12,
};

const PNG_DATA_URL = `data:image/png;base64,${Buffer.from("fake-png").toString("base64")}`;

describe("codefilm / three-page", () => {
  it("页壳注入 RenderPlan JSON 且 CSP 禁外链", () => {
    const html = buildThreePage(PLAN, "/* bundled */");
    expect(html).toContain("window.__CODEFILM_PLAN__ =");
    expect(html).toContain("hero");
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("/* bundled */");
  });

  it("注入数据里的 < 被转义，防止破坏 script 标签", () => {
    const evil = { ...PLAN, title: "</script><script>alert(1)</script>" };
    const html = buildThreePage(evil, "/* bundled */");
    expect(html).not.toContain("</script><script>alert");
    expect(html).toContain(String.raw`\u003c/script`);
  });

  it("帧采样按步长抽帧", () => {
    expect(sampleFrames(PLAN, 4)).toEqual([0, 4, 8]);
  });
});

describe("codefilm / render-three", () => {
  it("浏览器可执行解析：找不到时返回 null 而非抛", () => {
    expect(() => resolveBrowserExecutable()).not.toThrow();
  });

  it("ffmpeg 缺席时 PRECONDITION_FAILED 且不开浏览器", async () => {
    const openPage = vi.fn();
    const err = await renderThree(
      { plan: PLAN, renderId: "shot-1" },
      { ffmpegAvailable: () => Promise.resolve(false), openPage },
    ).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(openPage).not.toHaveBeenCalled();
  });

  it("逐帧渲染 + dataURL 写盘 + ffmpeg 合成，返回帧数", async () => {
    const drawn: Array<number> = [];
    const runFfmpeg = vi.fn(() => Promise.resolve({ code: 0, stderr: "" }));
    const result = await renderThree(
      { frameStep: 4, plan: PLAN, renderId: "shot-1" },
      {
        openPage: () =>
          Promise.resolve({
            close: () => Promise.resolve(),
            page: {
              evaluate: (fn: string) => {
                const matched = /__renderFrame\((?<frame>\d+)\)/.exec(fn);
                drawn.push(Number(matched?.groups?.frame ?? -1));
                return Promise.resolve(PNG_DATA_URL);
              },
              setContent: () => Promise.resolve(),
            },
          }),
        runFfmpeg,
      },
    );
    expect(drawn).toEqual([0, 4, 8]);
    expect(result.renderedFrames).toBe(3);
    expect(result.clipUrl).toContain("shot-1.mp4");
    expect(runFfmpeg).toHaveBeenCalledTimes(1);
  });

  it("dataURL 非法时明确拒绝，不写盘", async () => {
    const err = await renderThree(
      { plan: PLAN, renderId: "shot-1" },
      {
        openPage: () =>
          Promise.resolve({
            close: () => Promise.resolve(),
            page: {
              evaluate: () => Promise.resolve("not-a-data-url"),
              setContent: () => Promise.resolve(),
            },
          }),
        runFfmpeg: () => Promise.resolve({ code: 0, stderr: "" }),
      },
    ).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });
});
