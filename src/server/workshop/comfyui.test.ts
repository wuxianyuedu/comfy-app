/**
 * 工坊 ComfyUI 兼容层：直投与自轮询退役后只保留口型上传与 base 探测，
 * 这里锁住「网络失败复位缓存 / HTTP 失败不复位 / 探测全落空不缓存」三条语义。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { probeMock, fetchMock } = vi.hoisted(() => ({
  probeMock: vi.fn(),
  fetchMock: vi.fn(),
}));

vi.mock("~/lib/comfyui/probe", () => ({ probeBaseOnce: probeMock }));
vi.mock("~/lib/network/outbound-url-core", () => ({ safeFetch: fetchMock }));

import { resetWorkshopComfyBase, resolveComfyBase, uploadComfyImage } from "./comfyui";

function jsonResponse(body: unknown, ok = true): Response {
  return new Response(JSON.stringify(body), { status: ok ? 200 : 500 });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetWorkshopComfyBase();
  delete process.env["COMFYUI_BASE"];
});

describe("resolveComfyBase", () => {
  it("探测命中后缓存，后续调用不再重探", async () => {
    probeMock.mockResolvedValueOnce({ ok: true });
    await expect(resolveComfyBase()).resolves.toBe("http://127.0.0.1:8188");
    await resolveComfyBase();
    expect(probeMock).toHaveBeenCalledTimes(1);
  });

  it("探测全落空不缓存：下一次整轮重探", async () => {
    probeMock.mockResolvedValue(null);
    const first = await resolveComfyBase();
    const second = await resolveComfyBase();
    expect(first).toBe("http://127.0.0.1:8188");
    expect(second).toBe("http://127.0.0.1:8188");
    expect(probeMock.mock.calls.length).toBeGreaterThan(6);
  });

  it("非法 base 地址不做探测，原样返回", async () => {
    process.env["COMFYUI_BASE"] = "not-a-url";
    await expect(resolveComfyBase()).resolves.toBe("not-a-url");
    expect(probeMock).not.toHaveBeenCalled();
  });
});

describe("uploadComfyImage", () => {
  it("成功时返回 ComfyUI 输入目录里的文件名", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ name: "voice.wav" }));
    await expect(uploadComfyImage(Buffer.from("x"), "voice.wav")).resolves.toBe("voice.wav");
  });

  it("响应缺文件名时报错", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}));
    await expect(uploadComfyImage(Buffer.from("x"), "voice.wav")).rejects.toThrow("未返回文件名");
  });

  it("网络层失败会复位 base 缓存；HTTP 状态失败不复位", async () => {
    probeMock.mockResolvedValue({ ok: true });
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(uploadComfyImage(Buffer.from("x"), "a.wav")).rejects.toThrow("fetch failed");
    await resolveComfyBase();
    expect(probeMock).toHaveBeenCalled();

    probeMock.mockClear();
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false));
    await expect(uploadComfyImage(Buffer.from("x"), "a.wav")).rejects.toThrow("ComfyUI 上传失败");
    await resolveComfyBase();
    expect(probeMock).not.toHaveBeenCalled();
  });
});
