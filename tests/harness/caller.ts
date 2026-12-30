/**
 * tests/harness/caller.ts — 统一 tRPC caller 入口。
 *
 * 默认按 `makeUser`/`makeCtx` 构造身份与上下文，再走服务端主路由的 caller
 * 工厂；需要自定义 ctx / 请求头时用 options 覆盖。`~/server/api/root` 在首次
 * 调用时才动态加载，避免只引用 fake / renderFeature 的用例在模块加载期拉起
 * 整张服务端路由图。
 */
import type { TRPCUser } from "~/server/api/trpc";

import { makeCtx, makeUser } from "../helpers/trpc";

type CallerContext = ReturnType<typeof makeCtx>;

export type CreateCallerOptions = {
  /** 直接指定完整 ctx（优先级高于 user / headers）。 */
  ctx?: CallerContext | undefined;
  /** 追加或覆盖请求头。 */
  headers?: HeadersInit | undefined;
  /** 身份覆盖；传 `null` 表示未登录。 */
  user?: Partial<TRPCUser> | null | undefined;
};

/** 构造指向服务端主路由的 tRPC caller（异步只为延迟加载路由模块）。 */
export async function createCaller(options: CreateCallerOptions = {}) {
  const { createCaller: createRouterCaller } = await import("~/server/api/root");
  const ctx: CallerContext =
    options.ctx ?? makeCtx({ user: options.user === null ? null : makeUser(options.user) });
  if (options.headers !== undefined) {
    ctx.headers = new Headers(options.headers);
  }
  return createRouterCaller(ctx);
}
