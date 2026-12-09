"use client";

/* ── 侧栏「素材库」分组的折叠态（本机持久化）─────────────────────────
 * 八个沉淀型库（资产 / 参考素材 / 角色 / 风格 / 脸 / 服饰 / 装饰 / 特效）收进一个
 * 可折叠分组后，「此刻收没收起」是本机偏好而不是项目状态：与「启动耗时入口落点」
 * 同一族做法 —— zustand 单例 + `~/lib/browser-storage`（SSR 安全、写失败静默）。
 *
 * 默认展开：收起是省侧栏高度的增强，不是新功能；出厂就把用户每天要点的八个入口
 * 藏起来，等于用一次改版换一批「找不到入口」的工单。 */

import { create } from "zustand";

import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";

/** 持久化键（带版本号：形状变了换键，不猜旧数据）。 */
const STORAGE_KEY = "comfyapp.sidebar.libraryGroupOpen.v1";

/** 默认展开。 */
const DEFAULT_OPEN = true;

/** 读折叠态；坏数据 / 没存过一律回落默认（不抛）。 */
function readOpen(): boolean {
  const raw = readStorageJson<boolean>(STORAGE_KEY, DEFAULT_OPEN);
  return typeof raw === "boolean" ? raw : DEFAULT_OPEN;
}

export type SidebarLibraryGroupState = {
  /** 挂载后从 localStorage 恢复折叠态（只生效一次）。 */
  hydrate: () => void;
  /** 是否已从 localStorage 恢复（只在挂载后 hydrate 一次，见下）。 */
  hydrated: boolean;
  /** 分组当前是否展开。 */
  open: boolean;
  /** 展开 / 收起：内存态 + 写本机（写失败静默，仅本次会话有效）。 */
  setOpen: (open: boolean) => void;
  /** 点组头：在开与收之间翻一次。 */
  toggle: () => void;
};

export const useSidebarLibraryGroupStore = create<SidebarLibraryGroupState>((set, get) => ({
  /* 水合安全（同 `launch-timings-entry-store`）：创建期只给默认值，localStorage 里
     的自定义值等挂载后由 `hydrate()` 恢复。本 store 在模块创建期求值，而侧栏是全局
     常驻 —— 在这里读 storage 会让服务端首帧（默认展开）与客户端首帧（用户存了收起）
     对不上，就是水合不匹配。 */
  hydrated: false,
  open: DEFAULT_OPEN,
  hydrate: () => {
    if (get().hydrated) {
      return;
    }
    set({ hydrated: true, open: readOpen() });
  },
  setOpen: (open) => {
    set({ open });
    writeStorageJson(STORAGE_KEY, open);
  },
  toggle: () => {
    const next = !get().open;
    set({ open: next });
    writeStorageJson(STORAGE_KEY, next);
  },
}));
