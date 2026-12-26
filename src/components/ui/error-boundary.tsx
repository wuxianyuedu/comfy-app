"use client";

import * as Sentry from "@sentry/nextjs";
import React from "react";

/**
 * ErrorBoundary — 客户端错误边界：包在业务子树外层，捕获渲染期异常并展示降级 UI，避免整页白屏。
 * 与 app/error.tsx 互补：app/error.tsx 处理 Next 路由层错误，本组件处理页面内局部组件的渲染错误。
 */
export class ErrorBoundary extends React.Component<
  {
    children: React.ReactNode;
    /** 降级 UI：可传 ReactNode，也可传 (error) => ReactNode 函数以拿到真实错误对象。
     * 函数形态返回 `null` / `undefined` 表示「这次不接管」，退回本组件的默认降级 UI —
     * 让调用点只处理它认得的那一类错误，其余照旧（见 `useLazyChunkFallback`）。 */
    fallback?: React.ReactNode | ((error: Error | null) => React.ReactNode | null | undefined);
    onError?: (error: Error, info: React.ErrorInfo) => void;
  },
  { error: Error | null; hasError: boolean }
> {
  override state: { error: Error | null; hasError: boolean } = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo) {
    // 客户端日志口：console 由 LogProvider 拦截进应用日志面板（规范 07 §7.6）
    if (typeof window !== "undefined") {
      // oxlint-disable-next-line no-console -- 客户端日志口：进面板，不进远端
      console.error("[ErrorBoundary]", error, info.componentStack);
    }
    /* 崩溃上报挂点（规范 10 §10.8）：只这一处调 SDK，不散到各组件。
     * 未配 NEXT_PUBLIC_SENTRY_DSN 时客户端 SDK 未 init，captureException 是 no-op；
     * 脱敏由 instrumentation-client.ts 的 beforeSend 统一负责（07 §7.18.2.1）。
     * 上报失败不影响主流程（try/catch 包裹，埋点不承重）。 */
    try {
      Sentry.captureException(error, {
        contexts: { react: { componentStack: info.componentStack } },
      });
    } catch (reportError: unknown) {
      // 可观测性本身失败只留面板读数，不许把降级 UI 也打挂（07 §7.6 / §19.2 第 6 条）
      // oxlint-disable-next-line no-console -- 客户端日志口：进面板，不进远端
      console.error("[ErrorBoundary] Sentry 上报失败", reportError);
    }
    this.props.onError?.(error, info);
  }

  /* 显式返回类型：`ReactNode` 在 React 19 里含 `Promise<ReactNode>` 一支 —— 不写注解时
   * `promise-function-async` 会把它读成「返回 Promise 的非 async 方法」（加 async 会破
   * 类组件契约，只能显式收窄）。 */
  override render(): React.ReactNode {
    if (this.state.hasError) {
      /* 函数形态可能对某一类错误说「我不接管」（返回 `null`）：那时必须继续走到
       * 下面的默认降级 UI，而不是把它当成降级的全部内容 —— 后者渲染出来是**整块
       * 空白**，用户既看不到出了什么事、也没有「重试」。 */
      const custom = this.props.fallback;
      const hasCustom = Boolean(custom);
      if (typeof custom === "function") {
        /* SAFETY: 类型断言已复核 */
        const node = (custom as (error: Error | null) => React.ReactNode)(this.state.error);
        if (node !== null && node !== undefined) {
          return node;
        }
      } else if (hasCustom) {
        return custom;
      }
      return (
        <div className="border-destructive/25 bg-destructive/5 flex flex-col items-center justify-center gap-3 rounded-2xl border px-6 py-12 text-center">
          <p className="text-danger-strong text-sm font-semibold">组件渲染出错</p>
          <button
            className="border-border-strong bg-subtle text-ink-soft hover:bg-surface-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors"
            onClick={() => {
              this.setState({ hasError: false, error: null });
            }}
            type="button"
          >
            重试
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
