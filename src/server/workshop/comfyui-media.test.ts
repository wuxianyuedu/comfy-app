/**
 * ComfyUI 产物引用形状：落盘在应用产物根下，回包是可由 new URL()
 * 解析的 /api/generated/... 地址（不再拼 Windows 上非法的 file://G:\...），
 * 且相对产物地址可直接当参考图再读回来。
 */
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchToBuffer, outputArtifactUrlFor, outputDirForSession } from "./comfyui-media";

let tmp = "";
beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(tmpdir(), "comfy-media-"));
  vi.stubEnv("COMFYAPP_GENERATED_ROOT", tmp);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(tmp, { force: true, recursive: true });
});

describe("ComfyUI 产物引用形状", () => {
  it("产物落盘在 generated/workshop-outputs 下，URL 是合法可解析的应用产物地址", async () => {
    const dir = outputDirForSession("sess_1");
    expect(path.relative(tmp, dir)).toBe(path.join("workshop-outputs", "sess_1"));
    const file = path.join(dir, "a b.png");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(file, "png-bytes");

    const url = outputArtifactUrlFor(file);
    expect(url).toBe("/api/generated/workshop-outputs/sess_1/a%20b.png");
    expect(() => new URL(url, "http://127.0.0.1")).not.toThrow();
    expect(url.startsWith("file://")).toBe(false);
    await expect(fetchToBuffer(url)).resolves.toEqual(Buffer.from("png-bytes"));
  });

  it("产物根外的路径拒绝回出 URL", () => {
    expect(() => outputArtifactUrlFor(path.join(tmp, "..", "outside.png"))).toThrow("不在产物根内");
  });
});
