import { afterEach, describe, expect, it, vi } from "vitest";
import { isComfyUiSystemStatsPayload, probeBaseOnce, verifyComfyUiAtBase } from "./probe";

/** 造一个 fetch 桩：给定状态码即返回对应 Response（默认 2xx 为 ok）。 */
function fetchStub(status: number) {
  return vi.fn(() => new Response(null, { status }));
}

describe("probeBaseOnce — 存活探针（连通即存活，#685）", () => {
  afterEach(() => vi.restoreAllMocks());

  it("端口应答 200 → 返回 base（实例在跑）", async () => {
    vi.stubGlobal("fetch", fetchStub(200));
    expect(await probeBaseOnce("http://127.0.0.1:8188")).toBe("http://127.0.0.1:8188");
  });

  it("端口应答 500（GPU 显存不足）仍视为存活 → 返回 base，不误报未运行", async () => {
    vi.stubGlobal("fetch", fetchStub(500));
    expect(await probeBaseOnce("http://127.0.0.1:8188")).toBe("http://127.0.0.1:8188");
  });

  it("连接失败（ECONNREFUSED）→ 返回 null（实例确实不在）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("ECONNREFUSED");
      }),
    );
    expect(await probeBaseOnce("http://127.0.0.1:8188")).toBeNull();
  });

  it("超时可按场景注入（端口扫描给短预算），默认 1500ms 不变", async () => {
    vi.stubGlobal("fetch", fetchStub(200));
    const spy = vi.spyOn(AbortSignal, "timeout");
    await probeBaseOnce("http://127.0.0.1:8188", 300);
    await probeBaseOnce("http://127.0.0.1:8188");
    expect(spy.mock.calls.map(([ms]) => ms)).toEqual([300, 1500]);
  });
});

describe("ComfyUI 身份核对（强制 kill 前的额外闸）", () => {
  afterEach(() => vi.restoreAllMocks());

  it("system.comfyui_version 非空字符串 → 确认 ComfyUI", () => {
    expect(
      isComfyUiSystemStatsPayload({ system: { comfyui_version: "0.37.0" }, devices: [] }),
    ).toBe(true);
  });

  it("其它应用 / 空版本 / 畸形 JSON → 不确认，不能作 kill 依据", () => {
    expect(isComfyUiSystemStatsPayload(null)).toBe(false);
    expect(isComfyUiSystemStatsPayload({})).toBe(false);
    expect(isComfyUiSystemStatsPayload({ system: { os: "nt", ram_total: 1 } })).toBe(false);
    expect(isComfyUiSystemStatsPayload({ system: { comfyui_version: "" } })).toBe(false);
    expect(isComfyUiSystemStatsPayload({ system: { comfyui_version: " " } })).toBe(false);
    expect(isComfyUiSystemStatsPayload({ system: { comfyui_version: 1 } })).toBe(false);
    expect(isComfyUiSystemStatsPayload({ system: [] })).toBe(false);
    expect(isComfyUiSystemStatsPayload("comfyui_version")).toBe(false);
  });

  it("HTTP 成功 + 真 ComfyUI payload → verify=true；HTTP 失败 / 非 JSON / 其它应用 → false", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ system: { comfyui_version: "0.37.0" } }), { status: 200 }),
        ),
      ),
    );
    expect(await verifyComfyUiAtBase("http://127.0.0.1:8188")).toBe(true);

    vi.stubGlobal("fetch", fetchStub(500));
    expect(await verifyComfyUiAtBase("http://127.0.0.1:8188")).toBe(false);

    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("hello", { status: 200 }))),
    );
    expect(await verifyComfyUiAtBase("http://127.0.0.1:8188")).toBe(false);

    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("{}", { status: 200 }))),
    );
    expect(await verifyComfyUiAtBase("http://127.0.0.1:8188")).toBe(false);
  });
});
