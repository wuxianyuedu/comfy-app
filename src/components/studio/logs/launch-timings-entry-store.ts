"use client";

/* ── 启动耗时入口的落点偏好 + 面板开关（跨组件共享状态 + 本机持久化）─────
 * 「启动耗时」这一格既能收在顶栏右上角应用菜单里，也能在侧边栏常驻。落点是**本机
 * 偏好**：设置页写、顶栏与侧栏各读一份，用 zustand 单例避免 props 透传；持久化走
 * `~/lib/browser-storage`（SSR 安全、写失败静默）。
 *
 * 面板的开关也收在这里：入口有两个（菜单项 / 侧栏按钮），面板却只有一份 —— 若各自
 * 拿组件级 useState，两处入口就点不开同一个弹窗。默认落点 `menu` = 现状（收在右上角），
 * 与服务端首帧同值，升级后老用户看到的界面不变。
 */

import { create } from "zustand";

import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";

/** 持久化键（带版本号：形状变了换键，不猜旧数据）。 */
const STORAGE_KEY = "comfyapp.launchTimingsEntry.v1";

/** 入口的两个落点。 */
export type LaunchTimingsEntryPlacement = "menu" | "sidebar";

/** 两档的界面文案（设置页单选与说明共用一份，§12.14 文案收口）。 */
export const LAUNCH_TIMINGS_ENTRY_LABEL: Record<LaunchTimingsEntryPlacement, string> = {
  menu: "收进右上角菜单",
  sidebar: "侧边栏常驻",
};

/** 默认收在右上角菜单 —— 与历史行为一致，老用户升级后界面不变。 */
const DEFAULT_PLACEMENT: LaunchTimingsEntryPlacement = "menu";

/** 读落点；坏数据 / 没存过一律回落默认（不抛）。 */
function readPlacement(): LaunchTimingsEntryPlacement {
  const raw = readStorageJson<string>(STORAGE_KEY, DEFAULT_PLACEMENT);
  return raw === "sidebar" ? "sidebar" : DEFAULT_PLACEMENT;
}

export type LaunchTimingsEntryState = {
  closePanel: () => void;
  /** 挂载后从 localStorage 恢复落点（只生效一次）。 */
  hydrate: () => void;
  /** 是否已从 localStorage 恢复（只在挂载后 hydrate 一次，见下）。 */
  hydrated: boolean;
  openPanel: () => void;
  /** 时间线面板当前是否打开（两处入口共用这一份）。 */
  panelOpen: boolean;
  /** 入口落点。 */
  placement: LaunchTimingsEntryPlacement;
  setPanelOpen: (open: boolean) => void;
  /** 改落点：内存态 + 写本机（写失败静默，仅本次会话有效）。 */
  setPlacement: (placement: LaunchTimingsEntryPlacement) => void;
};

export const useLaunchTimingsEntryStore = create<LaunchTimingsEntryState>((set, get) => ({
  /* 水合安全：创建期只给默认值（menu），localStorage 里的自定义值等挂载后由
     `hydrate()` 恢复。本 store 在模块创建期求值，若在这里读 storage，服务端首帧
     （无 storage，默认 menu）与客户端首帧（用户存了 sidebar）对不上，就是水合不匹配。 */
  hydrated: false,
  panelOpen: false,
  placement: DEFAULT_PLACEMENT,
  closePanel: () => {
    set({ panelOpen: false });
  },
  hydrate: () => {
    if (get().hydrated) {
      return;
    }
    set({ hydrated: true, placement: readPlacement() });
  },
  openPanel: () => {
    set({ panelOpen: true });
  },
  setPanelOpen: (open) => {
    set({ panelOpen: open });
  },
  setPlacement: (placement) => {
    set({ placement });
    writeStorageJson(STORAGE_KEY, placement);
  },
}));
