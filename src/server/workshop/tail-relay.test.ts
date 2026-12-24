/**
 * 尾帧接力抽帧（工坊 / MCP 通道）的引用解析与回落契约：
 * 本地 `file://` 直用、其余引用经 resolveMediaDataUrl 内联后暂存；
 * 任何一步失败都回 null（调用方回落定稿首帧），在跑任务 `task:` 直接不抽。
 */
import { promises as fsp } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { extractRelayFrameDataUrl } from "./tail-relay";

/* 抽帧核换桩：不依赖真实 ffmpeg，成功档把假 JPEG 写到输出路径。 */
const core = vi.hoisted(() => ({
  extractTailFrame: vi.fn((_clip: string, _out: string): Promise<boolean> => Promise.resolve(true)),
}));
vi.mock("~/lib/media/tail-frame.server", () => core);

/* 内联解析换桩：记录调用，返回可控 data URL。 */
const api = vi.hoisted(() => ({
  resolveMediaDataUrl: vi.fn((ref: string): Promise<string> => Promise.resolve(ref)),
}));
vi.mock("./api-channel", () => api);

afterEach(() => {
  core.extractTailFrame.mockReset();
  api.resolveMediaDataUrl.mockReset();
});

describe("extractRelayFrameDataUrl", () => {
  it("file:// 片段直接切出本地路径喂抽帧核，成功产物回 JPEG data URL", async () => {
    core.extractTailFrame.mockImplementation(async (_clip: string, out: string) => {
      await fsp.writeFile(out, Buffer.from("FAKE-JPEG"));
      return true;
    });
    const dataUrl = await extractRelayFrameDataUrl("file:///tmp/prev.mp4");
    expect(core.extractTailFrame.mock.calls[0]?.[0]).toBe("/tmp/prev.mp4");
    expect(dataUrl).toBe(`data:image/jpeg;base64,${Buffer.from("FAKE-JPEG").toString("base64")}`);
    // 临时目录用完即清（本用例自造的 tmp 不留垃圾）。
    const dir = core.extractTailFrame.mock.calls[0]?.[1]?.replace(/[\\/]tail\.jpg$/, "") ?? "";
    await expect(fsp.stat(dir)).rejects.toThrow();
  });

  it("远端 / 内联引用先经 resolveMediaDataUrl 暂存再抽帧", async () => {
    api.resolveMediaDataUrl.mockResolvedValue(
      `data:video/mp4;base64,${Buffer.from("CLIP").toString("base64")}`,
    );
    core.extractTailFrame.mockImplementation(async (clip: string, out: string) => {
      // 暂存文件必须真落盘：抽帧核读到的是本地文件内容。
      const buf = await fsp.readFile(clip);
      expect(buf.toString()).toBe("CLIP");
      await fsp.writeFile(out, Buffer.from("TAIL"));
      return true;
    });
    const dataUrl = await extractRelayFrameDataUrl("https://cdn.example/prev.mp4");
    expect(api.resolveMediaDataUrl).toHaveBeenCalledWith("https://cdn.example/prev.mp4");
    expect(dataUrl).toContain("data:image/jpeg;base64,");
  });

  it("抽帧失败（ffmpeg 缺失 / 解码不了）⇒ null，交给调用方回落", async () => {
    core.extractTailFrame.mockResolvedValue(false);
    await expect(extractRelayFrameDataUrl("file:///tmp/prev.mp4")).resolves.toBeNull();
  });

  it("在跑任务句柄与空引用直接不抽，也不碰内核", async () => {
    await expect(extractRelayFrameDataUrl("task:t-1")).resolves.toBeNull();
    await expect(extractRelayFrameDataUrl("")).resolves.toBeNull();
    expect(core.extractTailFrame).not.toHaveBeenCalled();
  });

  it("内联解析抛错（SSRF 拦下 / 超限）⇒ 按抽帧失败回 null，不炸调用方", async () => {
    api.resolveMediaDataUrl.mockRejectedValue(new Error("解析媒体失败 (403)"));
    await expect(
      extractRelayFrameDataUrl("http://169.254.169.254/latest/meta"),
    ).resolves.toBeNull();
    expect(core.extractTailFrame).not.toHaveBeenCalled();
  });
});
