import { isRecord } from "~/lib/is-record";

/* comfy-cli 完整原始输出的网络层（§17 把 IO 收进 lib，视图只渲染）。
 *
 * 面板摘要是截断的，这里按需拉取某次执行的完整 comfy-cli stdout/stderr
 * 原文，供「查看完整输出」弹窗使用。 */

export type RawCliResponse = {
  lines: Array<string>;
};

/** 拉取某次执行的 comfy-cli 完整原始输出（按行）。请求失败时返回空数组。 */
export async function fetchRawCli(taskId: string): Promise<Array<string>> {
  try {
    const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/raw-cli`, {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      return [];
    }
    const data: unknown = await res.json();
    if (!isRecord(data) || !Array.isArray(data["lines"])) {
      return [];
    }
    return data["lines"].filter((line): line is string => typeof line === "string");
  } catch {
    return [];
  }
}
