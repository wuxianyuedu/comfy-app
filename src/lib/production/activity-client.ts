/** 剧集协作活动流的只读客户端（ISSUE #5208）。视图层不碰 fetch。 */
import { withQuery } from "~/lib/query-string";
import { isRecord } from "~/lib/is-record";
import { fetchWithTimeout } from "~/lib/network/fetch-with-timeout";

export type ActivityItem = {
  createdAt: string;
  event: string;
  id: string;
  /** 来源标签（启动器注入的 handle），无来源的老行缺省。 */
  source?: string;
};

export type ProjectActivityResult =
  | { error: null; items: Array<ActivityItem>; ok: true }
  | { error: string; items: Array<ActivityItem>; ok: false };

const ACTIVITY_READ_ERROR = "活动流读取失败，请检查网络或稍后重试。";

export async function fetchProjectActivity(projectId: string): Promise<ProjectActivityResult> {
  if (!projectId) {
    return { error: null, items: [], ok: true };
  }
  try {
    const res = await fetchWithTimeout(withQuery("/api/activity", { project: projectId }));
    if (!res.ok) {
      return { error: `活动流读取失败（HTTP ${String(res.status)}）。`, items: [], ok: false };
    }
    const body: unknown = await res.json();
    if (!isRecord(body) || !Array.isArray(body["items"])) {
      return { error: "活动流返回格式异常。", items: [], ok: false };
    }
    const items = body["items"].flatMap((row): Array<ActivityItem> => {
      if (!isRecord(row)) {
        return [];
      }
      const { event, createdAt, id, source } = row;
      if (typeof event !== "string" || typeof createdAt !== "string") {
        return [];
      }
      return [
        {
          createdAt,
          event,
          id: typeof id === "string" ? id : createdAt,
          ...(typeof source === "string" ? { source } : {}),
        },
      ];
    });
    return { error: null, items, ok: true };
  } catch {
    return { error: ACTIVITY_READ_ERROR, items: [], ok: false };
  }
}
