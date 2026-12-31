import { NextResponse } from "next/server";

import { checkRateLimit, rateLimitRetryAfterMs } from "~/server/api/middleware/rate-limit";

/**
 * REST 端点的限流挂载：`checkRateLimit` 是纯函数、零 tRPC 依赖（见该模块头注释），
 * 这里给它一个 REST 侧的薄出口——给「会花钱、会外联、会拉进程」的端点一处挂上
 * 滑动窗口，与 tRPC `rateLimitedProcedure` 同一份桶实现（默认 10s / 20 次）。
 *
 * 键口径（与 tRPC 按 `ctx.user.id` 分桶不同）：**只按端点名取固定桶，不读任何
 * 请求头**。本机单用户部署下 Request 里没有可信的调用方标识——Next 路由处理器
 * 拿不到对端 socket 地址，`x-forwarded-for` 这类头客户端可随意伪造，拿它取键既
 * 挡不住换头绕过，又会把同一台机器上的请求拆成任意多个桶。端点内的每个调用方
 * 共用一个桶，预算按该端点的真实节奏定（各调用处写死并注释理由）。
 *
 * 超限回 429 并带 `Retry-After`（秒，向上取整），客户端可据此续等。
 *
 * @param _request 保留形参以维持全部调用点的统一形态；取键不读请求内容
 * @param name 端点桶名
 * @param max 窗口内允许次数
 * @param windowMs 滑动窗口毫秒数
 * @returns 放行返回 `null`；超限返回可直接透传的 429 响应。
 */
export function rejectOverRateLimit(
  _request: Request,
  name: string,
  max = 20,
  windowMs = 10_000,
): Response | null {
  const key = `rest:${name}`;
  if (checkRateLimit(key, max, windowMs)) {
    return null;
  }
  const retryAfterSeconds = Math.max(1, Math.ceil(rateLimitRetryAfterMs(key, windowMs) / 1000));
  return NextResponse.json(
    { error: "请求过于频繁，请稍后再试" },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}
