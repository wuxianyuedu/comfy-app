/* ── 运行期「本地更新」检测的网络客户端（规范 17 第②层网络部分）────
 * 通过 `/api/update-check`（服务端扫描需重启才生效的文件并对比运行期基线）
 * 轮询「是否有本地文件改动需要重启才生效」。收口在这里后，视图/逻辑层只关心
 * 「是否脏、哪一组、哪些文件」，不直接发 fetch。
 */

import { isRecord } from "~/lib/is-record";
import { fetchWithTimeout } from "~/lib/network/fetch-with-timeout";

export type UpdateGroup = {
  dirty: boolean;
  /** 相对仓库根的文件路径（改动或删除） */
  files: Array<string>;
  hint: string;
  key: "restart" | "recompile";
  label: string;
};

export type UpdateCheckPayload = {
  /** 基线是否已建立；首轮请求前为 false（前端应跳过，不做任何提示） */
  armed: boolean;
  dirty: boolean;
  groups: Array<UpdateGroup>;
  ok: boolean;
};

const EMPTY: UpdateCheckPayload = {
  ok: false,
  armed: false,
  dirty: false,
  groups: [],
};

/* 只确认「是数组」这一层运行期判据（条目形状由路由写入端保证），
 * 替代无运行期校验的类型断言。 */
function isUpdateGroupList(v: unknown): v is Array<UpdateGroup> {
  return Array.isArray(v);
}

/** 拉一次更新检测；`fresh` 为显式手动检测（绕过服务端 3s 指纹缓存）。
 *  请求失败（路由不可达等）返回空态便于降级静默。 */
export async function fetchUpdateCheck(fresh = false): Promise<UpdateCheckPayload> {
  try {
    const url = fresh ? "/api/update-check?fresh=1" : "/api/update-check";
    const res = await fetchWithTimeout(url, { cache: "no-store" });
    if (!res.ok) {
      return EMPTY;
    }
    const data: unknown = await res.json();
    if (!isRecord(data)) {
      return EMPTY;
    }
    const groups = data["groups"];
    return {
      ok: true,
      armed: data["armed"] === true,
      dirty: data["dirty"] === true,
      groups: isUpdateGroupList(groups) ? groups : [],
    };
  } catch {
    return EMPTY;
  }
}
