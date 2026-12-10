// @vitest-environment happy-dom
// 「素材库」分组折叠态的 store 判据：水合安全 + 持久化 + 默认展开。
// 与 launch-timings-entry-store.test.ts 同款：store 创建期不读 localStorage，
// 挂载后 hydrate() 才恢复 —— 侧栏全局常驻，创建期读 storage 会撞 SSR 首帧。
import { afterEach, describe, expect, it, vi } from "vitest";

const STORAGE_KEY = "comfyapp.sidebar.libraryGroupOpen.v1";

afterEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe("侧栏「素材库」分组折叠 store", () => {
  it("默认展开；创建期不读 localStorage（SSR / 首帧同值）", async () => {
    localStorage.setItem(STORAGE_KEY, "false");
    vi.resetModules();
    const { useSidebarLibraryGroupStore } = await import("./sidebar-library-group-store");
    expect(useSidebarLibraryGroupStore.getState().hydrated).toBe(false);
    expect(useSidebarLibraryGroupStore.getState().open).toBe(true);
  });

  it("hydrate() 恢复本机存过的折叠态，且只生效一次", async () => {
    localStorage.setItem(STORAGE_KEY, "false");
    vi.resetModules();
    const { useSidebarLibraryGroupStore } = await import("./sidebar-library-group-store");
    useSidebarLibraryGroupStore.getState().hydrate();
    expect(useSidebarLibraryGroupStore.getState().open).toBe(false);
    expect(useSidebarLibraryGroupStore.getState().hydrated).toBe(true);
  });

  it("坏数据回落「展开」，不抛错", async () => {
    localStorage.setItem(STORAGE_KEY, "{not-json");
    vi.resetModules();
    const { useSidebarLibraryGroupStore } = await import("./sidebar-library-group-store");
    useSidebarLibraryGroupStore.getState().hydrate();
    expect(useSidebarLibraryGroupStore.getState().open).toBe(true);
  });

  it("toggle() 同时改内存态与本机；hydrate() 不冲掉当次改动", async () => {
    vi.resetModules();
    const { useSidebarLibraryGroupStore } = await import("./sidebar-library-group-store");
    useSidebarLibraryGroupStore.getState().toggle();
    expect(useSidebarLibraryGroupStore.getState().open).toBe(false);
    expect(localStorage.getItem(STORAGE_KEY)).toBe("false");
    useSidebarLibraryGroupStore.getState().hydrate();
    expect(useSidebarLibraryGroupStore.getState().open).toBe(false);
    useSidebarLibraryGroupStore.getState().toggle();
    expect(localStorage.getItem(STORAGE_KEY)).toBe("true");
  });
});
