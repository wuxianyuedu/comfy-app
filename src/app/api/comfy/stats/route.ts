import { connection, NextResponse } from "next/server";

import { sampleCpuUsage } from "~/lib/comfy/cpu-usage";
import { getSystemStats } from "~/lib/comfyui/client";
import { getComfyRuntimeSnapshot } from "~/lib/comfyui/status";

/**
 * 端点：GET /api/comfy/stats —— 底部状态栏的轮询端点：代理 ComfyUI `/system_stats`，返回显存/内存占用。
 * `await connection()` 保证每次都真实探活、不做 GET 缓存；ComfyUI 未运行时返回 `{ online: false }`，前端据此显示「离线」。
 * 读不到时回落进程级快照（见下），降级包必须始终带 `online` 字段。
 */
export async function GET() {
  /* Cache Components（#6334）：这些端点必须在每次请求时重新采集（缓存住就会停在
   * 第一次的快照）。`connection()` 等价于旧 `dynamic = "force-dynamic"`。 */
  await connection();

  const cpuUsage = sampleCpuUsage();
  const stats = await getSystemStats();
  // 判据按真值而不是 `!== null`：采集器的类型是 `| null`，可它读的是外部 HTTP 的
  // 收口，任何「这一拍没读到」都必须落到下面那个**带 `online` 字段的完整降级包**。
  // 写成 `!== null` 时，一个 `undefined` 会回出 `{ processAlive: true }`（没有
  // `online`），状态栏据此渲染就成了第三种状态 —— 而它正是这个端点要消灭的东西。
  if (stats) {
    return NextResponse.json({ ...stats, cpuUsage, processAlive: true });
  }
  /* HTTP 没读到 ≠ 没在跑：与 `/api/comfy/queue` 同一口径（queue-status.server.ts
   * 的快照回落）—— ComfyUI 跑图 GPU 满载时 `/system_stats` 会连续超时，只认
   * HTTP 会把「正在生成」闪报成「未运行」。进程级快照不依赖 ComfyUI 的 HTTP
   * 响应能力；快照的 unverified（进程表也查失败）不当作在跑。
   *
   * 降级包**必须带全数值字段（全零）**：客户端 fetchComfyStats 的形状收窄
   * （isComfyStatsPayload）要求 vram 与 ram 的各数值字段必为 number —— 只回
   * `{online, processAlive}` 会被判「形状不合法」抛掉，processAlive 随之丢失，
   * store 把「进程在跑」记成完整失读，状态栏谎报「未运行」（ISSUE #4867，
   * 现场：ComfyUI 自身 /system_stats 500 时状态栏持续显示未运行）。 */
  const snap = await getComfyRuntimeSnapshot();
  return NextResponse.json({
    online: false,
    cpuUsage,
    processAlive: snap.running,
    vramUsed: 0,
    vramFree: 0,
    vramTotal: 0,
    ramUsed: 0,
    ramTotal: 0,
  });
}
