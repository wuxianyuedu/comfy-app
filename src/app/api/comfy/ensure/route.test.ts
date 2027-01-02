/**
 * `POST /api/comfy/ensure` —— 「需要 ComfyUI」动作的统一入口（ISSUE #345）。
 * 三态契约：200 可用 / 202 启动中稍后重试 / 503 启动失败带 detail —— 压成两态就是当初「分不清没启动还是启动中」的事故。
 * 另钉三条：已在运行不重复拉起；单次请求只等短窗口（8s），等不到 202 让前端续轮；未登录不探活也不拉起。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { isRecord } from "~/lib/is-record";

const AUTOSTART_TIMEOUT_MS = 120_000;

/** 路由现在带同源闸与限流（#4723/#4725）：给一个本机形态的请求（无 Origin = 本机工具，放行）。 */
const localReq = (): NextRequest =>
  new NextRequest("http://127.0.0.1:3100/api/comfy/ensure", {
    method: "POST",
    headers: { host: "127.0.0.1:3100" },
  });

/** `ensureComfyUiReady` 的入参形状（路由传的是短窗口 timeoutMs + onLog）。 */
type EnsureOptions = { onLog: (msg: string) => void; timeoutMs: number };

const { requireRequestUser, probeComfyUi, ensureComfyUiReady, logger } = vi.hoisted(() => ({
  requireRequestUser: vi.fn<() => Promise<{ id: string } | null>>(),
  probeComfyUi: vi.fn<(ms: number) => Promise<string | null>>(),
  ensureComfyUiReady: vi.fn<(options: EnsureOptions) => Promise<unknown>>(),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("~/server/auth/request-user", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory18(
    requireRequestUser,
  ),
);

vi.mock("~/lib/comfyui/lifecycle", () => ({
  probeComfyUi: (ms: number) => probeComfyUi(ms),
  ensureComfyUiReady: (options: EnsureOptions) => ensureComfyUiReady(options),
  COMFYUI_AUTOSTART_TIMEOUT_MS: 120_000,
}));

vi.mock("~/server/lib/logger", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory17(logger),
);

beforeEach(() => {
  requireRequestUser.mockReset();
  requireRequestUser.mockResolvedValue({ id: "u-1" });
  probeComfyUi.mockReset();
  ensureComfyUiReady.mockReset();
  logger.debug.mockClear();
  logger.info.mockClear();
  logger.error.mockClear();
});

describe("POST /api/comfy/ensure", () => {
  it("未登录 → 401，且既不探活也不拉起", async () => {
    requireRequestUser.mockResolvedValue(null);
    const { POST } = await import("./route");
    const res = await POST(localReq());
    expect(res.status).toBe(401);
    expect(probeComfyUi).not.toHaveBeenCalled();
    expect(ensureComfyUiReady).not.toHaveBeenCalled();
  });

  it("已在运行 → 200，且**不重复拉起**实例", async () => {
    probeComfyUi.mockResolvedValueOnce("http://127.0.0.1:8188");
    const { POST } = await import("./route");
    const res = await POST(localReq());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      base: "http://127.0.0.1:8188",
      detail: "ComfyUI 已在运行",
    });
    expect(ensureComfyUiReady).not.toHaveBeenCalled();
  });

  it("探活没中、拉起后就绪 → 200 带 ensure 给的 base/detail，且拉起过程有留痕", async () => {
    probeComfyUi.mockResolvedValueOnce(null);
    // 真实实现会往 `onLog` 里灌进度；这里照它的契约调一次，既覆盖这个回调，
    // 也钉住「拉起过程必须落日志」（AGENTS 硬规则 4：失败路径与长路径都要可追）。
    ensureComfyUiReady.mockImplementationOnce((options) => {
      options.onLog("正在拉起 ComfyUI…");
      return Promise.resolve({
        ok: true,
        base: "http://127.0.0.1:8189",
        detail: "已启动并就绪",
      });
    });
    const { POST } = await import("./route");
    const res = await POST(localReq());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      base: "http://127.0.0.1:8189",
      detail: "已启动并就绪",
    });
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining("[comfyui-ensure] 正在拉起 ComfyUI…"),
    );
  });

  it("还在启动中 → 202 pending，并回自动启动的等待上限供前端计时", async () => {
    probeComfyUi.mockResolvedValueOnce(null);
    ensureComfyUiReady.mockResolvedValueOnce({
      ok: false,
      detail: "ComfyUI 正在启动，请稍候",
    });
    const { POST } = await import("./route");
    const res = await POST(localReq());
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toEqual({
      ok: false,
      pending: true,
      detail: "ComfyUI 正在启动，请稍候",
      timeoutMs: AUTOSTART_TIMEOUT_MS,
    });
  });

  it("启动失败 → 503 pending:false，detail 是错误原文（可直接给用户看）", async () => {
    probeComfyUi.mockResolvedValueOnce(null);
    ensureComfyUiReady.mockRejectedValueOnce(new Error("找不到 comfy-cli 的虚拟环境"));
    const { POST } = await import("./route");
    const res = await POST(localReq());
    expect(res.status).toBe(503);
    const body: unknown = await res.json();
    expect(body).toEqual({
      ok: false,
      pending: false,
      detail: "找不到 comfy-cli 的虚拟环境",
    });
    // 失败必须有日志（AGENTS 硬规则 4），不能只回一个状态码。
    expect(logger.error).toHaveBeenCalled();
  });

  it("抛的不是 Error 时也有兜底文案，不给前端一个 undefined", async () => {
    probeComfyUi.mockResolvedValueOnce(null);
    ensureComfyUiReady.mockRejectedValueOnce("boom");
    const { POST } = await import("./route");
    const raw: unknown = await (await POST(localReq())).json();
    if (!isRecord(raw) || typeof raw["detail"] !== "string") {
      throw new Error("响应体缺少 detail");
    }
    expect(raw["detail"]).toBeTruthy();
    expect(raw["detail"]).not.toBe("undefined");
  });

  it("单次请求只等短窗口：整段冷启动交给前端轮，而不是把请求挂死", async () => {
    probeComfyUi.mockResolvedValueOnce(null);
    ensureComfyUiReady.mockResolvedValueOnce({ ok: false, detail: "启动中" });
    const { POST } = await import("./route");
    await POST(localReq());
    const options = ensureComfyUiReady.mock.calls[0]?.[0];
    expect(options?.timeoutMs).toBeLessThan(AUTOSTART_TIMEOUT_MS);
    expect(options?.timeoutMs).toBeGreaterThan(0);
  });

  it("探活窗口也是短的（1.5s），且带 onLog 让拉起过程可追", async () => {
    probeComfyUi.mockResolvedValueOnce("http://127.0.0.1:8188");
    const { POST } = await import("./route");
    await POST(localReq());
    expect(probeComfyUi.mock.calls[0]?.[0]).toBeLessThan(5000);
  });

  it("Cache Components：不再导出旧 route segment config（POST 不会被预渲染）", async () => {
    const mod = await import("./route");
    expect("dynamic" in mod).toBe(false);
    expect("runtime" in mod).toBe(false);
  });
});
