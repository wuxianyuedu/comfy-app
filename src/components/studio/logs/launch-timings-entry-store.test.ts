// 启动耗时入口落点的 store 判据（ISSUE #5420）：水合安全 + 持久化 + 面板开关共用。
// 与 log-category-store.test.ts 同款：store 创建期不读 localStorage，挂载后 hydrate 才恢复。
import { afterEach, describe, expect, it, vi } from "vitest";

const STORAGE_KEY = "comfyapp.launchTimingsEntry.v1";

afterEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe("启动耗时入口 store", () => {
  it("默认收在右上角菜单；创建期不读 localStorage（SSR / 首帧同值）", async () => {
    localStorage.setItem(STORAGE_KEY, '"sidebar"');
    vi.resetModules();
    const { useLaunchTimingsEntryStore } = await import("./launch-timings-entry-store");
    expect(useLaunchTimingsEntryStore.getState().hydrated).toBe(false);
    expect(useLaunchTimingsEntryStore.getState().placement).toBe("menu");
  });

  it("hydrate() 恢复持久化的落点，非法值回落默认", async () => {
    localStorage.setItem(STORAGE_KEY, '"sidebar"');
    vi.resetModules();
    const { useLaunchTimingsEntryStore } = await import("./launch-timings-entry-store");
    useLaunchTimingsEntryStore.getState().hydrate();
    expect(useLaunchTimingsEntryStore.getState().placement).toBe("sidebar");
    expect(useLaunchTimingsEntryStore.getState().hydrated).toBe(true);
  });

  it("坏数据回落默认菜单档，不抛错", async () => {
    localStorage.setItem(STORAGE_KEY, "{not-json");
    vi.resetModules();
    const { useLaunchTimingsEntryStore } = await import("./launch-timings-entry-store");
    useLaunchTimingsEntryStore.getState().hydrate();
    expect(useLaunchTimingsEntryStore.getState().placement).toBe("menu");
  });

  it("改落点即写本机；hydrate() 幂等，不冲掉当次改动", async () => {
    vi.resetModules();
    const { useLaunchTimingsEntryStore } = await import("./launch-timings-entry-store");
    useLaunchTimingsEntryStore.getState().setPlacement("sidebar");
    expect(localStorage.getItem(STORAGE_KEY)).toBe('"sidebar"');
    useLaunchTimingsEntryStore.getState().hydrate();
    useLaunchTimingsEntryStore.getState().hydrate();
    expect(useLaunchTimingsEntryStore.getState().placement).toBe("sidebar");
  });

  it("面板开关单一出口：open / close 落在同一份 panelOpen 上", async () => {
    vi.resetModules();
    const { useLaunchTimingsEntryStore } = await import("./launch-timings-entry-store");
    const { openPanel, closePanel } = useLaunchTimingsEntryStore.getState();
    openPanel();
    expect(useLaunchTimingsEntryStore.getState().panelOpen).toBe(true);
    closePanel();
    expect(useLaunchTimingsEntryStore.getState().panelOpen).toBe(false);
  });
});
