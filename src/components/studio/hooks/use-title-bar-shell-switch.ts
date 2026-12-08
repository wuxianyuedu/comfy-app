"use client";

/* ── 标题行「主应用 ↔ ComfyUI 网页」切换的业务逻辑（第②层，规范 17 §17.2）──
 * 诉求（ISSUE #6294）：最顶部的标题栏加一枚切换按钮，在「ComfyUI 日志界面」
 * （主应用里的 ComfyUI 视图）与「ComfyUI 网页界面」（内嵌 iframe 页签）之间来回
 * 切，不必再为看网页多占一个临时页签。
 *
 * 三条判断都在这里，视图（`TitleBarShellSwitch`）只渲染：
 *   ① 壳形态（浏览器里没有这条标题行）；
 *   ② 这一按去哪个去处（永远与当前档相反）；
 *   ③ 去 ComfyUI 网页那一路：页已开 ⇒ 直接切；没开且后端在跑 ⇒ 当场开页签
 *      （复用 `openComfyAtUrl`，与「打开查看」同一份页签参数，同 id 只刷新、
 *      不叠重复页签）；没开且后端不在跑 ⇒ 按钮禁用。
 * 取数面只读 `setting.comfyStatus` 那一份快照（与 ComfyUI 视图共用同一个 key，
 * 不新增请求面），且没有缓存时按「不可达」处理 —— 那时 `useQuery` 的状态是
 * `pending` 而不是一次失败，直接读 `data.up` 会得到 undefined。
 */

import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { useToast } from "~/components/studio/ToastProvider";
import { openComfyAtUrl } from "~/components/studio/comfyui/hooks/use-comfyui-control";
import { isDesktopShell } from "~/lib/shell/desktop-shell-client";
import {
  COMFYUI_SHELL_TAB_ID,
  comfyShellSwitchAction,
  shouldShowTitleBarShellSwitch,
  titleBarShellSlot,
  titleBarShellSwitchLabel,
  titleBarShellSwitchTarget,
  type TitleBarShellSwitchSlot,
} from "~/lib/shell/title-bar-derive";
import { MAIN_TAB_ID, useShellTabs } from "~/lib/shell/shell-tabs-store";
import { useTRPC } from "~/trpc/react";

export type TitleBarShellSwitchController = {
  /** 当前停在哪一档（`main` = 主应用里的 ComfyUI 日志界面）。 */
  activeSlot: TitleBarShellSwitchSlot;
  /** 正在开页签（探内嵌 → 开页签），期间按钮转 pending。 */
  busy: boolean;
  /** 这一颗现在点不点得动：去网页但后端不在跑时禁用（不是「按了才报错」）。 */
  disabled: boolean;
  /** 按下去会去哪一句（停在主应用时是「打开 ComfyUI 网页」）。 */
  label: string;
  /** 切到另一个去处（去 ComfyUI 网页 / 回主应用）。 */
  switchTo: () => void;
  /** 这一颗在不在：只在桌面壳里。 */
  visible: boolean;
};

export function useTitleBarShellSwitch(): TitleBarShellSwitchController {
  const trpc = useTRPC();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const tabs = useShellTabs((s) => s.tabs);
  const activeTabId = useShellTabs((s) => s.activeTabId);
  const activateTab = useShellTabs((s) => s.activateTab);

  /* 与本页共用同一个查询 key：这里不新开请求面，只是读一份已经有的结论。
   * 不轮询（`refetchInterval` 留给 ComfyUI 视图），按下那一下才按需 refetch。 */
  const statusQuery = useQuery(
    trpc.setting.comfyStatus.queryOptions(undefined, {
      refetchInterval: false,
      refetchOnWindowFocus: false,
    }),
  );

  const comfyTabOpen = tabs.some((tab) => tab.id === COMFYUI_SHELL_TAB_ID);
  const activeSlot = titleBarShellSlot(activeTabId);
  const target = titleBarShellSwitchTarget(activeSlot);
  /* 没拿到快照（`pending` / 没挂 Provider 的渲染路径）一律按「不可达」处理：
   * 本组件只在桌面壳里渲染，而那条路径上 Provider 一定在。 */
  const reachable = statusQuery.data?.up === true;
  /* 去网页那一路才依赖后端；回主应用与本机后端无关，永远点得动。 */
  const disabled = busy || (target === "comfyui" && !comfyTabOpen && !reachable);

  const switchTo = useCallback(() => {
    if (target === "main") {
      activateTab(MAIN_TAB_ID);
      return;
    }
    /* 页签一直挂着（切走不卸载）：切过去不重载，也就不必再探一次内嵌策略。 */
    if (comfyTabOpen) {
      activateTab(COMFYUI_SHELL_TAB_ID);
      return;
    }
    /* 还没开过：先问一次真状态（缓存里那份可能是几分钟前的），再决定开不开。 */
    setBusy(true);
    void (async () => {
      try {
        const fresh = await statusQuery.refetch();
        const base = fresh.data?.base ?? statusQuery.data?.base ?? "";
        const action = comfyShellSwitchAction({
          comfyTabOpen,
          reachable: fresh.data?.up === true && base !== "",
        });
        if (action === "unavailable" || base === "") {
          toast.error("ComfyUI 未在运行 —— 先到侧栏「ComfyUI」页点「启动 ComfyUI」");
          return;
        }
        /* 与 ComfyUI 视图的「打开查看」同一份页签参数（#5053）：同 id 只刷新，
         * 不会叠出第二个 ComfyUI 页签。 */
        const decision = await openComfyAtUrl({
          base,
          origin: window.location.origin,
          url: base,
        });
        if (decision.target === "blocked") {
          toast.error(decision.detail);
        }
      } catch {
        /* 打开是**用户点的这一下**的事：失败已经有可见出口（提示条 + 页签内说明），
         * 这里不再往外抛，免得把标题行的渲染打挂。 */
        toast.error("打开 ComfyUI 网页失败");
      } finally {
        setBusy(false);
      }
    })();
  }, [activateTab, comfyTabOpen, statusQuery, target, toast]);

  return {
    activeSlot,
    busy,
    disabled,
    label: titleBarShellSwitchLabel(target),
    switchTo,
    visible: shouldShowTitleBarShellSwitch({ desktop: isDesktopShell() }),
  };
}
