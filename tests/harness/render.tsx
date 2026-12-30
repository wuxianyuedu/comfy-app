/**
 * tests/harness/render.tsx — 前端功能测试的统一渲染与 tRPC MSW 服务生命周期。
 *
 * `renderFeature` 在 `renderWithProviders` 的真实 QueryClient + tRPC 管线上再默认
 * 套一层 `ToastProvider`，可选 `toast: false` 关闭；`createFeatureServer` 把测试
 * 路由的 MSW server 起停 / 重置收成一个显式句柄。
 */
import type { AnyRouter } from "@trpc/server";
import type { RenderOptions, RenderResult } from "@testing-library/react";
import React from "react";

import { ToastProvider } from "~/components/studio/panels/ToastProvider";

import { renderWithProviders, type ProvidersOptions } from "../helpers/render-with-providers";
import { setupTrpcServer } from "../helpers/trpc-msw";

export type RenderFeatureOptions = Omit<RenderOptions, "wrapper"> &
  ProvidersOptions & {
    /** 是否默认包一层真实 ToastProvider；缺省 true。 */
    toast?: boolean | undefined;
  };

type Wrapper = React.ComponentType<{ children: React.ReactNode }>;

/** 渲染一个功能组件：默认带 QueryClient / TRPCProvider / ToastProvider。 */
export function renderFeature(
  ui: React.ReactElement,
  options: RenderFeatureOptions = {},
): RenderResult {
  const { toast = true, wrapper, ...rest } = options;
  const DefaultWrapper: Wrapper = toast
    ? ({ children }) => <ToastProvider>{children}</ToastProvider>
    : ({ children }) => <>{children}</>;
  const Combined: Wrapper = wrapper
    ? ({ children }) =>
        React.createElement(wrapper, null, React.createElement(DefaultWrapper, null, children))
    : DefaultWrapper;
  return renderWithProviders(ui, { ...rest, wrapper: Combined });
}

export type FeatureServer = {
  /** 关闭 MSW server。 */
  dispose: () => void;
  /** 开始监听 `/api/trpc`（未处理请求按错误处理）。 */
  listen: () => void;
  /** 清空 `server.use()` 临时覆写的 handler。 */
  reset: () => void;
  /** 底层 MSW server（需要 `server.use()` 时直接用）。 */
  server: ReturnType<typeof setupTrpcServer>;
};

/** 用给定测试 router 建一个 MSW 服务句柄（listen / reset / dispose 显式调用）。 */
export function createFeatureServer(router: AnyRouter): FeatureServer {
  const server = setupTrpcServer(router);
  return {
    server,
    listen: () => {
      server.listen({ onUnhandledFrame: "error" });
    },
    reset: () => {
      server.resetHandlers();
    },
    dispose: () => {
      server.close();
    },
  };
}
