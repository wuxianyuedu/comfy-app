"use client";

import { isPlainRecord } from "~/lib/is-record";
import type { WorkflowDetail } from "~/components/studio/workflow/workflow-types";

/** tRPC 查询返回的工作流详情载荷：在 WorkflowDetail 基础上，失败分支会带上
 *  `error` 字段（成功时缺省）。用它对全文件散落的 `(x as any)` 做类型收窄，
 *  满足禁止 any 的约束，同时保留失败态的错误读取。 */
export type WorkflowDetailResponse = WorkflowDetail & { error?: string };

export type WorkflowSubgraphStackEntry = {
  name: string;
  nodeId: string;
  uid: string;
};

type CacheEnvelope = {
  d: WorkflowDetail;
  t: number;
};

/** sessionStorage 缓存的运行期形状：只校验信封的两个字段确实到位。 */
function isCacheEnvelope(v: unknown): v is CacheEnvelope {
  return isPlainRecord(v) && typeof v["t"] === "number" && isPlainRecord(v["d"]);
}

/* 缓存 schema 版本后缀。每当 workflow.detailFull / subgraph 响应结构变化时就
 *  提升此后缀，使旧的 sessionStorage 条目失效（每次 fetch 都会 purge 旧命名空间，
 *  见 purgeStaleCache）。改动响应字段时只改这里一处，比散落的版本号更难漏。 */
export const CACHE_KEY_PREFIX = "wfdetail:R8:requestIdentityAsKey:";
const CACHE_TTL_MS = 30_000;

/** 清掉所有非当前命名空间的 wfdetail:* 键，防止旧版本键残留被误命中。best-effort。 */
export function purgeStaleCache(): void {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k !== null && k.startsWith("wfdetail:") && !k.startsWith(CACHE_KEY_PREFIX)) {
        sessionStorage.removeItem(k);
      }
    }
  } catch {
    /* catch-ignore: sessionStorage 可能被禁用（隐私模式），静默跳过 */
  }
}

/** 强制重载时清掉本应用命名空间下的全部缓存键（不再清整个 origin 的 storage）。 */
export function clearWorkflowCache(): void {
  try {
    const keys: Array<string> = [];
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k?.startsWith("wfdetail:") === true) {
        keys.push(k);
      }
    }
    keys.forEach((k) => {
      sessionStorage.removeItem(k);
    });
  } catch {
    /* catch-ignore: sessionStorage 可能被禁用（隐私模式），静默跳过 */
  }
}

export function readCache(key: string): WorkflowDetail | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw === null || raw === "") {
      return null;
    }
    const obj: unknown = JSON.parse(raw);
    if (!isCacheEnvelope(obj)) {
      return null;
    }
    return Date.now() - obj.t < CACHE_TTL_MS ? obj.d : null;
  } catch {
    return null;
  }
}

export function writeCache(key: string, data: WorkflowDetail): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ t: Date.now(), d: data }));
  } catch {
    /* catch-ignore: 浏览器存储配额超限，放弃持久化即可 */
  }
}
