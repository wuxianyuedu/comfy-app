/**
 * ComfyUI `/queue` 快照的条目解析（纯函数，浏览器 / Node 两侧都能加载——
 * `trace.ts` 带 `node:fs`，客户端提示文案不能把它拖进 bundle）。
 *
 * ComfyUI `/queue` 的条目是 `[number, prompt_id, prompt, extra, outputs]` 元组；
 * 也曾出现过 `{prompt_id}` 对象形态（第三方构建），两种都认。
 */

function nonEmptyArray(v: unknown): v is Array<unknown> {
  return Array.isArray(v) && v.length > 0;
}

/** /queue 快照摘要（在飞 + 排队 的 prompt_id 列表），用于「任务还在跑吗」。 */
export function queueTraceSummary(qd: unknown): {
  pending: Array<string>;
  running: Array<string>;
} {
  const pick = (v: unknown): Array<string> => {
    if (!nonEmptyArray(v)) {
      return [];
    }
    const ids: Array<string> = [];
    for (const it of v) {
      if (Array.isArray(it)) {
        if (typeof it[1] === "string" && it[1]) {
          ids.push(it[1]);
        }
      } else if (it !== null && it !== undefined && typeof it === "object") {
        /* SAFETY: 类型断言已复核 */
        const id = (it as { prompt_id?: unknown }).prompt_id;
        if (typeof id === "string" && id) {
          ids.push(id);
        }
      }
    }
    return ids;
  };
  /* SAFETY: 类型断言已复核 */
  const o = (qd ?? {}) as {
    queue_pending?: unknown;
    queue_running?: unknown;
  };
  return { running: pick(o.queue_running), pending: pick(o.queue_pending) };
}
