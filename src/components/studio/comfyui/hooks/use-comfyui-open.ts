"use client";

import { useCallback } from "react";
import { runAsyncAction } from "~/lib/async/async-action";
import { useShellTabs } from "~/lib/shell/shell-tabs-store";
import { isDesktopShell } from "~/lib/shell/desktop-shell-client";
import { openComfyTab, type OpenComfyTabResult } from "~/lib/comfy/comfy-tab-client";
import { shouldUseBrowserTab } from "~/lib/comfy/comfy-embed";

export async function openComfyAtUrl(args: {
  /** 运行中的 ComfyUI base（内嵌判决与 blockedUrl 都用它） */
  base: string;
  /** 应用自身的 origin */
  origin: string;
  /** 要加载的完整地址（App Mode 深链时带 `#rootId`） */
  url: string;
}): Promise<OpenComfyTabResult> {
  const decision = await openComfyTab(args.base, args.origin);
  useShellTabs.getState().openTab({
    id: "comfyui",
    label: "ComfyUI",
    url: decision.target === "embed" ? args.url : decision.embedUrl,
    closable: true,
    blockedReason: decision.target === "blocked" ? decision.detail : null,
    /* 不可嵌时把地址一并带进说明：用户能复制到浏览器自查，也能判断
     * 是外壳拦的还是 ComfyUI 自己拦的。 */
    blockedUrl: decision.target === "blocked" ? decision.base : null,
  });
  return decision;
}

export function useComfyOpen({
  comfyStatusQ,
  setComfyOpening,
  toast,
}: {
  comfyStatusQ: {
    data?: { base?: string | null } | null | undefined;
    refetch: () => Promise<{ data?: { base?: string | null } | null | undefined }>;
  };
  setComfyOpening: (value: boolean) => void;
  toast: { error: (text: string) => void; success: (text: string) => void };
}) {
  const openComfy = useCallback(async () => {
    /* 浏览器 / dev 形态：不内嵌、不占应用内页签栏，直接把 ComfyUI 交给新浏览器
     * 页签。window.open 必须在任何 await 之前同步调用才不被弹窗拦截器拦下，所以
     * 这条分支放在 refetch 之前，用状态轮询已缓存的 base（浏览器里轮询很勤，基本
     * 是新鲜的）；拿不到缓存才退回 refetch（冷启动罕见路径）。见 comfy-embed.ts
     * `shouldUseBrowserTab` 的形态说明。 */
    if (shouldUseBrowserTab(isDesktopShell())) {
      const cached = comfyStatusQ.data?.base ?? null;
      if (cached !== null && cached !== "") {
        window.open(cached, "_blank", "noopener,noreferrer");
        toast.success(`已在新浏览器页签打开 ComfyUI（${cached}）`);
        return;
      }
      setComfyOpening(true);
      try {
        const fresh = await comfyStatusQ.refetch();
        const base = fresh.data?.base ?? null;
        if (base === null || base === "") {
          toast.error("ComfyUI 未在运行，请先点「启动 ComfyUI」再打开查看");
          return;
        }
        window.open(base, "_blank", "noopener,noreferrer");
        toast.success(`已在新浏览器页签打开 ComfyUI（${base}）`);
      } finally {
        setComfyOpening(false);
      }
      return;
    }

    setComfyOpening(true);
    try {
      await runAsyncAction(
        async () => {
          /* 点「打开查看」前先要一份新鲜状态：用户此刻的意图就是「打开我在运行的
           * 实例」，拿几秒前的旧结论会直接报「未在运行」并把按钮禁用掉（ISSUE
           * 里「外部已经启动了，界面却打不开」的观感来源）。 */
          const fresh = await comfyStatusQ.refetch();
          const base = fresh.data?.base ?? comfyStatusQ.data?.base ?? null;
          if (base === null || base === "") {
            return {
              ok: false,
              detail: "ComfyUI 未在运行，请先点「启动 ComfyUI」再打开查看",
            };
          }
          /* 桌面壳：打开方式由服务端探测结论决定——目标是**只有多页签**、
           * 不弹第二个窗口。正常情况下 ComfyUI 由本应用拉起、启动参数带了
           * `--enable-cors-header`，跨源不会被 origin-only 中间件拦 403，直接内嵌；
           * 万一判到不可嵌（外部实例不受本应用参数控制等），页签照常打开、里面渲染
           * 可读说明 —— 仍留在同一个窗口里，不另开窗口。 */
          /* 用稳定 id 打开 / 复用同一页签；页签参数只在这一处写（抽出）。 */
          const decision = await openComfyAtUrl({
            url: base,
            base,
            origin: window.location.origin,
          });
          return {
            ok: decision.target === "embed",
            detail: decision.detail,
          };
        },
        {
          report: (kind, text) => {
            if (kind === "ok") {
              toast.success(text);
            } else {
              toast.error(text);
            }
          },
          failureText: "打开 ComfyUI 失败",
        },
      );
    } finally {
      setComfyOpening(false);
      // 无论成败都刷新状态行，修正探测抖动（如进程查询超时）造成的「未运行」显示。
      await comfyStatusQ.refetch();
    }
  }, [comfyStatusQ, setComfyOpening, toast]);
  return { openComfy };
}
