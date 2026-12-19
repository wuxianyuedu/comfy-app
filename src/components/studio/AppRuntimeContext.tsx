"use client";

// ── 「这个进程是开发检出还是分发产物」的读侧（ISSUE #5879）──────────────
// 判据在服务端一处（`isDevCheckout()`，见 `~/lib/shell/dev-checkout.server`），
// 经已有的探活端点 `/api/dev/server-id` 递到前端 —— 不新开请求、不让前端自己猜形态。
//
// 为什么要一个 context：这条读数此前只有一个消费方（底部状态栏的检出身份那一格），
// 于是它挂在 `useDevServerStatus()` 里、谁要在别处判形态都得自己起一次 2 秒轮询。
// 现在多了一个消费方（模式契约的「交回代码库」出口），再起一份轮询就是把探活翻倍。
//
// 挂在**根布局**（`app/layout`）而不是只挂在状态栏里：状态栏与页面内容是兄弟节点，
// 只包住状态栏那份 Provider 覆盖不到页面。值由状态栏每拍探活写回。

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

import {
  readDevCheckoutIdentity,
  type DevCheckoutIdentity,
} from "~/lib/shell/dev-checkout-identity";

/** `null` = 还没探到 / 分发产物（两种都「不该画开发期入口」，故合成一格）。 */
export type AppRuntime = DevCheckoutIdentity | null;

type AppRuntimeContextValue = {
  checkout: AppRuntime;
  /** 探活每答一拍就写一次；`404` / 网络失败那一拍不写（沿用上次值）。 */
  reportCheckout: (payload: Record<string, unknown>) => void;
};

const AppRuntimeContext = createContext<AppRuntimeContextValue | null>(null);

export const AppRuntimeProvider = ({ children }: { children: ReactNode }) => {
  const [checkout, setCheckout] = useState<AppRuntime>(null);
  /* 两个成员各自稳定：`reportCheckout` 只 setState（函数形态不读旧 state），
   * 所以不必为了引用稳定把它包进 `useCallback` —— `setCheckout` 本身就是稳定的。
   * `value` 每次渲染换新对象是必要的：`checkout` 一变消费方就该重渲。 */
  const reportCheckout = useCallback((payload: Record<string, unknown>) => {
    setCheckout(readDevCheckoutIdentity(payload));
  }, []);
  return (
    <AppRuntimeContext.Provider value={{ checkout, reportCheckout }}>
      {children}
    </AppRuntimeContext.Provider>
  );
};

/**
 * 当前进程的**检出身份**：开发检出给目录名 + 完整路径，分发产物给 `null`。
 *
 * 用法只有一句：`isDevCheckout() === (useAppRuntime() !== null)`。**别拿它替代
 * 服务端判据** —— 它只决定「开发期入口画不画」，写入口自己仍然要判一次。
 */
export function useAppRuntime(): AppRuntime {
  return useContext(AppRuntimeContext)?.checkout ?? null;
}

/** 状态栏用的写侧：探活成功那一拍把端点应答原样交进来。没有 Provider 时静默。 */
export function useReportAppRuntime(): (payload: Record<string, unknown>) => void {
  return useContext(AppRuntimeContext)?.reportCheckout ?? (() => undefined);
}
