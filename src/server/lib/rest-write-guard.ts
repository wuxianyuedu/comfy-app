import { rejectCrossOriginWrite } from "~/server/lib/same-origin";
import { rejectOverRateLimit } from "~/server/lib/rest-rate-limit";

/**
 * 写端点的两道闸合成一处：同源（`rejectCrossOriginWrite`）→ 限流
 * （`rejectOverRateLimit`），任一不过即返回可直接透传的响应。
 *
 * 为什么要合成一个出口：这两道闸在每个写路由里都是「调一下 → 非 null 就 return」
 * 的同一形状，分成两处调就多一个分支 —— 而函数复杂度判据按分支计数（规范 §19.2），
 * 一批本来就贴着阈值的路由会因为「加了限流」被判超。收成一处之后，路由里只有
 * 一个 `if`，闸的顺序与形态也只有一个出处（规范 §12.12）。
 *
 * @param request 当前请求
 * @param name 限流桶名（按端点命名，写进判据台账便于回读）
 * @param max 窗口内允许的次数（默认 20 / 10s；批量类端点由调用处放宽并注释理由）
 * @returns 放行返回 `null`；否则返回 403 / 429 响应
 */
export function rejectUnguardedWrite(request: Request, name: string, max = 20): Response | null {
  return rejectCrossOriginWrite(request) ?? rejectOverRateLimit(request, name, max);
}
