import { afterEach, describe, expect, it, vi } from "vitest";

/** 模拟「是否在桌面壳内」：node 测试环境默认无 window（非壳）；
 *  传入 true 时在 globalThis 上打上 Tauri 标记。 */
function withShell(on: boolean) {
  if (on) {
    Reflect.set(globalThis, "window", { __TAURI_INTERNALS__: {} });
  } else {
    Reflect.deleteProperty(globalThis, "window");
  }
}

afterEach(() => {
  vi.resetModules();
  vi.restoreAllMocks();
  Reflect.deleteProperty(globalThis, "window");
});

describe("非壳环境静默降级", () => {
  it("不调用 Tauri API，返回 false / 空取消函数", async () => {
    withShell(false);
    const invoke = vi.fn();
    const listen = vi.fn();
    vi.doMock("@tauri-apps/api/core", () => ({ invoke }));
    vi.doMock("@tauri-apps/api/event", () => ({ listen }));
    const mod = await import("./exit-guard-client");
    await expect(mod.reportActiveTaskCount(2)).resolves.toBe(false);
    await expect(mod.ackExitConfirm(1)).resolves.toBe(false);
    await expect(mod.confirmExit()).resolves.toBe(false);
    await expect(mod.cancelExit()).resolves.toBe(false);
    const off = await mod.onExitConfirmRequested(vi.fn());
    expect(typeof off).toBe("function");
    expect(() => {
      off();
    }).not.toThrow();
    expect(invoke).not.toHaveBeenCalled();
    expect(listen).not.toHaveBeenCalled();
  });
});

describe("壳内调用", () => {
  it("四个命令名与参数形状与 Rust 侧一致", async () => {
    withShell(true);
    const invoke = vi.fn().mockResolvedValue(true);
    vi.doMock("@tauri-apps/api/core", () => ({ invoke }));
    const mod = await import("./exit-guard-client");
    await expect(mod.reportActiveTaskCount(3)).resolves.toBe(true);
    expect(invoke).toHaveBeenNthCalledWith(1, "report_active_tasks", { count: 3 });
    await expect(mod.ackExitConfirm(7)).resolves.toBe(true);
    expect(invoke).toHaveBeenNthCalledWith(2, "ack_exit_confirm", { seq: 7 });
    await expect(mod.confirmExit()).resolves.toBe(true);
    expect(invoke).toHaveBeenNthCalledWith(3, "confirm_exit");
    await expect(mod.cancelExit()).resolves.toBe(true);
    expect(invoke).toHaveBeenNthCalledWith(4, "cancel_exit");
  });

  it("ack 只有壳回 true 才算认下（过期序号壳回 false）", async () => {
    withShell(true);
    const invoke = vi.fn().mockResolvedValue(false);
    vi.doMock("@tauri-apps/api/core", () => ({ invoke }));
    const mod = await import("./exit-guard-client");
    await expect(mod.ackExitConfirm(1)).resolves.toBe(false);
  });

  it("命令抛错（旧壳没有这些命令）一律静默 false，不向上抛", async () => {
    withShell(true);
    const invoke = vi.fn().mockRejectedValue(new Error("command not found"));
    vi.doMock("@tauri-apps/api/core", () => ({ invoke }));
    const mod = await import("./exit-guard-client");
    await expect(mod.reportActiveTaskCount(1)).resolves.toBe(false);
    await expect(mod.ackExitConfirm(1)).resolves.toBe(false);
    await expect(mod.confirmExit()).resolves.toBe(false);
    await expect(mod.cancelExit()).resolves.toBe(false);
  });

  it("onExitConfirmRequested 只把形状合法的载荷交给 handler", async () => {
    withShell(true);
    let captured: ((event: { payload: unknown }) => void) | undefined;
    const listen = vi.fn((_name: string, cb: (event: { payload: unknown }) => void) => {
      captured = cb;
      return Promise.resolve(() => undefined);
    });
    vi.doMock("@tauri-apps/api/event", () => ({ listen }));
    const mod = await import("./exit-guard-client");
    const handler = vi.fn();
    const off = await mod.onExitConfirmRequested(handler);
    expect(mod.EXIT_CONFIRM_REQUESTED_EVENT).toBe("shell:exit-confirm-requested");
    expect(listen).toHaveBeenCalledWith("shell:exit-confirm-requested", expect.any(Function));
    captured?.({ payload: { seq: 2, runningTasks: 3, source: "window-close" } });
    expect(handler).toHaveBeenCalledWith({ seq: 2, runningTasks: 3, source: "window-close" });
    captured?.({ payload: { seq: "bad" } });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(() => {
      off();
    }).not.toThrow();
  });

  it("listen 失败返回空取消函数（不抛）", async () => {
    withShell(true);
    vi.doMock("@tauri-apps/api/event", () => ({
      listen: vi.fn().mockRejectedValue(new Error("no permission")),
    }));
    const mod = await import("./exit-guard-client");
    const off = await mod.onExitConfirmRequested(vi.fn());
    expect(typeof off).toBe("function");
    expect(() => {
      off();
    }).not.toThrow();
  });
});
