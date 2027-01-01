/**
 * tests/harness/render.tsx — 前端测试的统一渲染入口与 tRPC MSW 服务生命周期。
 *
 * `renderFeature` 在 `renderWithProviders` 的真实 QueryClient + tRPC 管线上再默认
 * 套一层 `ToastProvider`，可选 `toast: false` 关闭；`createFeatureServer` 把测试
 * 路由的 MSW server 起停 / 重置收成一个显式句柄。
 *
 * 同批转出 hook 级用例要用的四件基建（实现在 `./render-with-providers` / `./trpc-msw` /
 * `./test-trpc`，公开入口只留这一处）：`createTestQueryClient`（隔离 QueryClient）、
 * `setupTrpcServer` / `forwardForTest`（MSW server 与请求转发，要 `server.use()` 换路由时
 * 直接用）、`createTestTRPC` / `testTrpcEndpoint`（测试 router 与端点）。
 */
import type { AnyRouter } from "@trpc/server";
import type { RenderOptions, RenderResult } from "@testing-library/react";
import React from "react";

import { ToastProvider } from "~/components/studio/panels/ToastProvider";

import {
  createTestQueryClient,
  renderWithProviders,
  type ProvidersOptions,
} from "./render-with-providers";
import { createTestTRPC, testTrpcEndpoint } from "./test-trpc";
import { forwardForTest, setupTrpcServer } from "./trpc-msw";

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

export { createTestQueryClient, createTestTRPC, forwardForTest, setupTrpcServer, testTrpcEndpoint };
