import { connection, NextResponse } from "next/server";

import { collectComfyQueueStatus } from "~/lib/comfyui/queue-status.server";

/**
 * 端点：GET /api/comfy/queue —— 底部状态栏那格的轮询端点：ComfyUI 全局排队数 + 本应用当前在跑的任务
 * （工作流名 / 模型 / 开始时刻 / 进度）。`await connection()` 保证每次真实采集、不做 GET 缓存（与 `/api/comfy/stats` 同款），
 * ComfyUI 不可达时回 `online: false`（前端显示「离线」而不是留个空位）。
 */
export async function GET() {
  /* Cache Components（#6334）：这些端点必须在每次请求时重新采集（缓存住就会停在
   * 第一次的快照）。`connection()` 等价于旧 `dynamic = "force-dynamic"`。 */
  await connection();

  return NextResponse.json(await collectComfyQueueStatus());
}
