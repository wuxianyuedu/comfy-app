"use client";

/* ── 侧栏「ComfyUI」页内部「日志界面 ↔ 网页界面」切换的业务逻辑（第②层，规范 17 §17.2）──
 * 诉求（ISSUE #6294）：在侧栏选中 ComfyUI 后，于界面标题右侧加一枚切换按钮，在
 * 「ComfyUI 日志界面」（主应用里的 ComfyUI 视图）与「ComfyUI 网页界面」（内嵌 iframe
 * 页签）之间来回切，不必再为看网页多占一个临时页签。
 *
 * 落点修正（本轮）：此前这枚住在窗口标题行、对所有视图恒显；现按诉求收窄到「只在
 * 顶栏标题右侧、ComfyUI 视图」出现。视图维度由装配层（`TopBar` 的
 * `active === "comfyui"` 条件渲染）决定挂不挂，本 hook 只判壳形态与切换行为。
 *
 * 三条判断都在这里，视图（`ComfyuiViewSwitch`）只渲染：
 *   ① 这一颗在不在（桌面壳；浏览器形态没有内嵌页签可切）；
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

import { useToast } from "~/components/studio/panels/ToastProvider.tsx";
import { openComfyAtUrl } from "~/components/studio/comfyui/hooks/use-comfyui-control";
import { isDesktopShell } from "~/lib/shell/desktop-shell-client";
import {
  COMFYUI_SHELL_TAB_ID,
  comfyShellSwitchAction,
  comfyuiViewSwitchLabel,
  comfyuiViewSwitchSlot,
  comfyuiViewSwitchTarget,
  shouldShowComfyuiViewSwitch,
  type ComfyuiViewSwitchSlot,
} from "~/lib/shell/comfyui-view-switch";
import { MAIN_TAB_ID, useShellTabs } from "~/lib/shell/shell-tabs-store";
import { useTRPC } from "~/trpc/react";

export type ComfyuiViewSwitchController = {
  /** 当前停在哪一档（`main` = 主应用里的 ComfyUI 日志界面）。 */
  activeSlot: ComfyuiViewSwitchSlot;
  /** 正在开页签（探内嵌 → 开页签），期间按钮转 pending。 */
  busy: boolean;
  /** 这一颗现在点不点得动：去网页但后端不在跑时禁用（不是「按了才报错」）。 */
  disabled: boolean;
  /** 按下去会去哪一句（停在日志界面时是「打开 ComfyUI 网页」）。 */
  label: string;
  /** 切到另一个去处（去 ComfyUI 网页 / 回日志界面）。 */
  switchTo: () => void;
  /** 这一颗在不在：桌面壳（视图维度由 `TopBar` 的条件渲染决定）。 */
  visible: boolean;
};

export function useComfyuiViewSwitch(): ComfyuiViewSwitchController {
  const trpc = useTRPC();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const tabs = useShellTabs((s) => s.tabs);
  const activeTabId = useShellTabs((s) => s.activeTabId);
  const activateTab = useShellTabs((s) => s.activateTab);
  const setComfyuiSlot = useShellTabs((s) => s.setComfyuiSlot);

  /* 与本页共用同一个查询 key：这里不新开请求面，只是读一份已经有的结论。
   * 不轮询（`refetchInterval` 留给 ComfyUI 视图），按下那一下才按需 refetch。 */
  const statusQuery = useQuery(
    trpc.setting.comfyStatus.queryOptions(undefined, {
      refetchInterval: false,
      refetchOnWindowFocus: false,
    }),
  );

  const comfyTabOpen = tabs.some((tab) => tab.id === COMFYUI_SHELL_TAB_ID);
  const activeSlot = comfyuiViewSwitchSlot(activeTabId);
  const target = comfyuiViewSwitchTarget(activeSlot);
  /* 没拿到快照（`pending` / 没挂 Provider 的渲染路径）一律按「不可达」处理：
   * 本组件只在桌面壳里渲染，而那条路径上 Provider 一定在。 */
  const reachable = statusQuery.data?.up === true;
  /* 去网页那一路才依赖后端；回日志界面与本机后端无关，永远点得动。 */
  const disabled = busy || (target === "comfyui" && !comfyTabOpen && !reachable);

  const switchTo = useCallback(() => {
    if (target === "main") {
      activateTab(MAIN_TAB_ID);
      setComfyuiSlot("main");
      return;
    }
    /* 页签一直挂着（切走不卸载）：切过去不重载，也就不必再探一次内嵌策略。 */
    if (comfyTabOpen) {
      activateTab(COMFYUI_SHELL_TAB_ID);
      setComfyuiSlot("comfyui");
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
          /* 这一颗只在 ComfyUI 视图里出现，用户已经在这页 —— 直接指本页的启动按钮。 */
          toast.error("ComfyUI 未在运行 —— 先点本页的「启动 ComfyUI」");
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
        } else {
          setComfyuiSlot("comfyui");
        }
      } catch {
        /* 打开是**用户点的这一下**的事：失败已经有可见出口（提示条 + 页签内说明），
         * 这里不再往外抛，免得把顶栏的渲染打挂。 */
        toast.error("打开 ComfyUI 网页失败");
      } finally {
        setBusy(false);
      }
    })();
  }, [activateTab, comfyTabOpen, setComfyuiSlot, statusQuery, target, toast]);

  return {
    activeSlot,
    busy,
    disabled,
    label: comfyuiViewSwitchLabel(target),
    switchTo,
    visible: shouldShowComfyuiViewSwitch({ desktop: isDesktopShell() }),
  };
}
