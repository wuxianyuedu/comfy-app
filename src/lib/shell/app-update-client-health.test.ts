import { afterEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

import { confirmAppUpdateHealthy } from "./app-update-client";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function healthyResponse(): Response {
  return jsonResponse(200, { status: "ok", db: "up" });
}

function unhealthyResponse(): Response {
  return jsonResponse(503, { status: "error", db: "down" });
}

function enterShell() {
  Reflect.set(globalThis, "window", { __TAURI_INTERNALS__: {} });
}

function withPendingState(pending: string | null) {
  invokeMock.mockImplementation((command: string) => {
    if (command === "get_app_update_rollback_state") {
      return Promise.resolve({ pendingTargetVersion: pending, bootAttempts: 1 });
    }
    return Promise.resolve(undefined);
  });
}

afterEach(() => {
  invokeMock.mockReset();
  Reflect.deleteProperty(globalThis, "window");
  vi.restoreAllMocks();
});

describe("confirmAppUpdateHealthy", () => {
  it("页面挂载但核心 API 不健康时不清除 pending", async () => {
    enterShell();
    withPendingState("2.0.0");
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(unhealthyResponse()));

    const result = await confirmAppUpdateHealthy({
      fetchImpl,
      intervalMs: 2,
      probeTimeoutMs: 10,
      timeoutMs: 25,
    });

    expect(result.ok).toBe(false);
    expect(result.pendingCleared).toBe(false);
    expect(fetchImpl).toHaveBeenCalled();
    expect(invokeMock).toHaveBeenCalledWith("get_app_update_rollback_state");
    expect(invokeMock).not.toHaveBeenCalledWith("mark_app_update_healthy");
  });

  it("核心服务健康并通过观察期后清除 pending", async () => {
    enterShell();
    withPendingState("2.0.0");
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(healthyResponse()));

    const result = await confirmAppUpdateHealthy({
      fetchImpl,
      intervalMs: 2,
      observationMs: 5,
      probeTimeoutMs: 10,
      timeoutMs: 100,
    });

    expect(result.ok).toBe(true);
    expect(result.pendingCleared).toBe(true);
    expect(result.detail).toContain("2.0.0");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(invokeMock).toHaveBeenCalledWith("mark_app_update_healthy");
  });

  it("首次健康但观察期后不健康时保留 pending", async () => {
    enterShell();
    withPendingState("2.0.0");
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(healthyResponse())
      .mockResolvedValueOnce(unhealthyResponse());

    const result = await confirmAppUpdateHealthy({
      fetchImpl,
      intervalMs: 2,
      observationMs: 5,
      probeTimeoutMs: 10,
      timeoutMs: 100,
    });

    expect(result.ok).toBe(false);
    expect(result.detail).toContain("观察期");
    expect(result.pendingCleared).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(invokeMock).not.toHaveBeenCalledWith("mark_app_update_healthy");
  });

  it("返回 200 但 status 不是 ok 时不算健康", async () => {
    enterShell();
    withPendingState("2.0.0");
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(jsonResponse(200, { status: "starting" })),
    );

    const result = await confirmAppUpdateHealthy({
      fetchImpl,
      intervalMs: 2,
      probeTimeoutMs: 10,
      timeoutMs: 15,
    });

    expect(result.ok).toBe(false);
    expect(invokeMock).not.toHaveBeenCalledWith("mark_app_update_healthy");
  });

  it("无待确认的更新时不做健康探测也不标记", async () => {
    enterShell();
    withPendingState(null);
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(healthyResponse()));

    const result = await confirmAppUpdateHealthy({
      fetchImpl,
    });

    expect(result.ok).toBe(true);
    expect(result.pendingCleared).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(invokeMock).toHaveBeenCalledWith("get_app_update_rollback_state");
    expect(invokeMock).not.toHaveBeenCalledWith("mark_app_update_healthy");
  });

  it("读取回滚状态失败时不清除 pending", async () => {
    enterShell();
    invokeMock.mockRejectedValue(new Error("state unavailable"));
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(healthyResponse()));

    const result = await confirmAppUpdateHealthy({
      fetchImpl,
    });

    expect(result.ok).toBe(false);
    expect(result.detail).toContain("state unavailable");
    expect(result.pendingCleared).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalledWith("mark_app_update_healthy");
  });

  it("健康标记调用失败时返回可读原因", async () => {
    enterShell();
    invokeMock.mockImplementation((command: string) => {
      if (command === "get_app_update_rollback_state") {
        return Promise.resolve({ pendingTargetVersion: "2.0.0" });
      }
      return Promise.reject(new Error("mark failed"));
    });
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(healthyResponse()));

    const result = await confirmAppUpdateHealthy({
      fetchImpl,
      intervalMs: 1,
      observationMs: 1,
      probeTimeoutMs: 10,
      timeoutMs: 100,
    });

    expect(result.ok).toBe(false);
    expect(result.detail).toContain("mark failed");
    expect(result.pendingCleared).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith("mark_app_update_healthy");
  });

  it("非桌面壳环境不调用 tauri", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(healthyResponse()));

    const result = await confirmAppUpdateHealthy({
      fetchImpl,
    });

    expect(result.ok).toBe(false);
    expect(result.pendingCleared).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
