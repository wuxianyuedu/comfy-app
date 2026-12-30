/* ── 主机系统指标的网络客户端（第②层网络部分）────────────────────────
 * 通过 `/api/comfy/stats` 轮询 CPU、显存与内存占用（显存/内存由服务端代理
 * ComfyUI /system_stats）。执行总控悬浮面板与首页算力卡消费同一份读数。
 */

import { isRecord } from "~/lib/is-record";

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

const OPTIONAL_NUMBER_FIELDS = ["cpuUsage", "smiVramTotal", "smiVramUsed"] as const;
const OPTIONAL_STRING_FIELDS = ["gpuName"] as const;
const OPTIONAL_BOOLEAN_FIELDS = ["processAlive"] as const;

function hasRequiredStatsFields(value: Record<string, unknown>): boolean {
  return (
    typeof value["online"] === "boolean" &&
    typeof value["ramTotal"] === "number" &&
    typeof value["ramUsed"] === "number" &&
    typeof value["vramFree"] === "number" &&
    typeof value["vramTotal"] === "number" &&
    typeof value["vramUsed"] === "number"
  );
}

function optionalFieldsMatchType(
  value: Record<string, unknown>,
  fields: ReadonlyArray<string>,
  expected: "boolean" | "number" | "string",
): boolean {
  for (const field of fields) {
    const fieldValue = value[field];
    if (fieldValue !== undefined && typeof fieldValue !== expected) {
      return false;
    }
  }
  return true;
}

/** 响应体形状收窄：必填字段逐项判型，可选字段出现时也判型。 */
function isComfyStatsPayload(value: unknown): value is ComfyStatsPayload {
  if (!isRecord(value)) {
    return false;
  }
  return (
    hasRequiredStatsFields(value) &&
    optionalFieldsMatchType(value, OPTIONAL_NUMBER_FIELDS, "number") &&
    optionalFieldsMatchType(value, OPTIONAL_STRING_FIELDS, "string") &&
    optionalFieldsMatchType(value, OPTIONAL_BOOLEAN_FIELDS, "boolean")
  );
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
