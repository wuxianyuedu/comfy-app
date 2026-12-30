/* ── 主机系统指标的网络客户端（第②层网络部分）────────────────────────
 * 通过 `/api/comfy/stats` 轮询 CPU、显存与内存占用（显存/内存由服务端代理
 * ComfyUI /system_stats）。执行总控悬浮面板与首页算力卡消费同一份读数。
 */

import { z } from "zod";

export type ComfyStatsPayload = {
  /** 主机 CPU 占用率（0–100）；首拍无基线或缺读时为 undefined。 */
  cpuUsage?: number;
  gpuName?: string;
  online: boolean;
  /** 进程级判活：ComfyUI 进程还活着（`online:false` 但此项为 true = 在跑、
   *  只是这一拍 HTTP 没应答）。路由侧经进程快照判定；HTTP 成功时恒为 true。
   *  与 `/api/comfy/queue` 的在线口径同源（queue-status.server.ts 的快照回落）。 */
  processAlive?: boolean;
  ramTotal: number;
  ramUsed: number;
  smiVramTotal?: number;
  smiVramUsed?: number;
  vramFree: number;
  vramTotal: number;
  vramUsed: number;
};

/** 响应体形状收窄：必填字段判型，可选字段出现时也判型（zod 收口，不手写 typeof 逐项判）。 */
const comfyStatsSchema = z.object({
  cpuUsage: z.number().optional(),
  gpuName: z.string().optional(),
  online: z.boolean(),
  processAlive: z.boolean().optional(),
  ramTotal: z.number(),
  ramUsed: z.number(),
  smiVramTotal: z.number().optional(),
  smiVramUsed: z.number().optional(),
  vramFree: z.number(),
  vramTotal: z.number(),
  vramUsed: z.number(),
});

function isComfyStatsPayload(value: unknown): value is ComfyStatsPayload {
  return comfyStatsSchema.safeParse(value).success;
}

/** 拉取一次系统指标；请求失败（路由不可达等）也返回 online:false 便于降级。 */
export async function fetchComfyStats(): Promise<ComfyStatsPayload> {
  try {
    const res = await fetch(`/api/comfy/stats`, {
      cache: "no-store",
      // 宽松的客户端超时：只兜住病态挂死的连接、给轮询一个上界。不能设得比
      // 服务端自身延迟还紧——getSystemStats 对 ComfyUI 有 2.5s 超时、还要跑
      // nvidia-smi，正常回包可能 3~4s，卡太紧反而会制造「误离线」。
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return {
        online: false,
        vramUsed: 0,
        vramFree: 0,
        vramTotal: 0,
        ramUsed: 0,
        ramTotal: 0,
      };
    }
    const raw: unknown = await res.json();
    if (!isComfyStatsPayload(raw)) {
      throw new Error("comfy stats payload 形状不合法");
    }
    return raw;
  } catch {
    return {
      online: false,
      vramUsed: 0,
      vramFree: 0,
      vramTotal: 0,
      ramUsed: 0,
      ramTotal: 0,
    };
  }
}
