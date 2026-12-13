"use client";

/* ── shell-tabs-store.ts · 桌面壳应用级「页签」共享状态 ─────────────
 *
 * 为什么需要它
 * ────────────────
 * 用户需要「像文件资源管理器那样」的多页签：在同一个 Tauri 主窗口内，
 * 顶部一条页签栏，可切换「主应用」与内嵌的 ComfyUI 等内容，而不是
 * 另开独立窗口（此前 open_comfyui_window 会弹出一个空白且关不掉的
 * 第二个窗口）。
 *
 * 本 store 只管理「当前打开了哪些页签、当前激活哪个」，是纯前端状态、
 * 无任何 IO / 不 import React 组件，符合规范 17 的四层归属（状态层）。
 * 页签内容（iframe 渲染、主应用承载）在容器/视图层 ShellTabs 里接入。
 *
 * 关键约束：主应用页签（id="main"）恒存在且不可关闭；切换页签时主应用
 * 组件树始终挂载（用 CSS 显隐而非条件卸载），避免 workspace 的状态
 * （viewMode / 画布编辑内容）在切页签后丢失。
 */

import { create } from "zustand";

/** 页签 id 常量：主应用页签不可关闭。 */
export const MAIN_TAB_ID = "main";

export type ShellTab = {
  /**
   * 无法内嵌时的**页签内**说明（成因 + 修复动作）。
   *
   * 为什么挂在页签上而不是弹窗：目标形态是「只有多页签」。当内容打不开时，
   * 页签照常打开、里面渲染这段文字，用户留在同一个窗口里；而不是像以前那样
   * 另开一个（多半也是空白的）独立窗口，把问题搬走却不说原因（ISSUE #310）。
   */
  blockedReason?: string | null;
  /**
   * 无法内嵌时对应的**内容地址**，渲染在说明里供用户复制/自查。
   *
   * 为什么必须带上：只剩一句「已阻止此内容」时，用户（和排查的人）都无法判断
   * 到底是哪一层拦的 —— 地址是唯一能自己验证的信息（复制到浏览器能开 → 拦的
   * 是应用外壳；也不能开 → 拦的是对方自己）。ISSUE #310 第三次回归现场就是
   * 「有错误页、没地址」，于是只能再来一轮猜测。
   */
  blockedUrl?: string | null;
  /** 是否可关闭（主应用页签恒为 false）。 */
  closable: boolean;
  /** 唯一 id（主应用为 "main"；其余建议显式传稳定 id 如 "comfyui"，否则按 label+url 派生）。 */
  id: string;
  /** 页签标题（页签栏显示）。 */
  label: string;
  /** 页签内容地址：主应用为 null（由 children 渲染），其余为待内嵌 URL。 */
  url: string | null;
};

export type ShellTabsState = {
  /** 激活指定页签。 */
  activateTab: (id: string) => void;
  /** 当前激活页签 id。 */
  activeTabId: string;
  /** 关闭指定页签；不可关闭主应用页签。 */
  closeTab: (id: string) => void;
  /**
   * ComfyUI 视图上次停留的那一档（#6599）：`comfyui` = 内嵌网页页签，`main` = 日志界面。
   * 切走视图会被强制回主应用页（#4898），回来时按这一档恢复，避免「切回 ComfyUI 又变日志、
   * 要再点一次打开网页」。iframe 一直 keep-alive，恢复只是切激活页、不重载。
   */
  comfyuiSlot: "comfyui" | "main";
  /** 新增（或激活已存在的同名）页签并激活。 */
  openTab: (tab: Omit<ShellTab, "id"> & { id?: string }) => void;
  /** 记录 ComfyUI 视图当前档（顶栏切换按钮切档时调用）。 */
  setComfyuiSlot: (slot: "comfyui" | "main") => void;
  /** 已打开的页签；恒含主应用页签且排在最前。 */
  tabs: Array<ShellTab>;
  /** 更新指定页签标题 / 地址。 */
  updateTab: (
    id: string,
    patch: Partial<Pick<ShellTab, "label" | "url" | "blockedReason" | "blockedUrl">>,
  ) => void;
};

const MAIN_TAB: ShellTab = {
  id: MAIN_TAB_ID,
  label: "主应用",
  url: null,
  closable: false,
};

function resolveTabId(tab: Omit<ShellTab, "id"> & { id?: string }): string {
  /* 页签 id 与 url 都不会是空串，缺省只看 null / undefined */
  if (tab.id !== undefined) {
    return tab.id;
  }
  // 无显式 id 时按 type + url 保证唯一（同 URL 不会叠出重复页签）。
  if (tab.url !== null) {
    return `${tab.label}:${tab.url}`;
  }
  return `${tab.label}:${Date.now()}`;
}

export const useShellTabs = create<ShellTabsState>((set) => ({
  tabs: [MAIN_TAB],
  activeTabId: MAIN_TAB_ID,
  comfyuiSlot: "main",

  setComfyuiSlot: (slot) => {
    set({ comfyuiSlot: slot });
  },

  openTab: (tab) => {
    set((state) => {
      const id = resolveTabId(tab);
      const existing = state.tabs.find((t) => t.id === id);
      if (existing) {
        // 已存在：仅激活 + 必要时刷新标题/地址/说明。
        return {
          tabs: state.tabs.map((t) =>
            t.id === id
              ? {
                  ...t,
                  label: tab.label,
                  url: tab.url ?? t.url,
                  blockedReason: tab.blockedReason ?? null,
                  blockedUrl: tab.blockedUrl ?? null,
                }
              : t,
          ),
          activeTabId: id,
        };
      }
      const next: ShellTab = {
        id,
        label: tab.label,
        url: tab.url,
        closable: tab.closable,
        blockedReason: tab.blockedReason ?? null,
        blockedUrl: tab.blockedUrl ?? null,
      };
      return { tabs: [...state.tabs, next], activeTabId: id };
    });
  },

  activateTab: (id) => {
    set((state) => (state.tabs.some((t) => t.id === id) ? { activeTabId: id } : state));
  },

  closeTab: (id) => {
    set((state) => {
      if (id === MAIN_TAB_ID) {
        return state;
      }
      const idx = state.tabs.findIndex((t) => t.id === id);
      if (idx === -1) {
        return state;
      }
      const tabs = state.tabs.filter((t) => t.id !== id);
      // 关闭当前激活页签时，回退到相邻页签（或主应用）。
      const activeTabId =
        state.activeTabId === id
          ? (tabs[Math.max(0, idx - 1)]?.id ?? tabs[0]?.id ?? MAIN_TAB_ID)
          : state.activeTabId;
      return { tabs, activeTabId };
    });
  },

  updateTab: (id, patch) => {
    set((state) => ({
      tabs: state.tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    }));
  },
}));
