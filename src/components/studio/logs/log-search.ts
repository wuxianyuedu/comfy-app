/** 执行日志搜索的纯判据：正文与来源匹配、大小写不敏感。
 *
 *  归一化 / 命中比较统一走 `~/lib/list-filter`（规范 16 §16.2.4.16）——
 *  「可搜哪些字段」是本域的决定，归一化不是。 */
import { matchesNeedle, normalizeNeedle } from "~/lib/list-filter";

/** 执行日志一行里可参与搜索的字段（TaskLogEntry / StepLogEntry 的共同形状）。 */
export type SearchableTaskLog = {
  msg: string;
  src?: string;
};

/** 一条日志是否命中搜索词；空白搜索恒命中（不搜 = 全留）。 */
export function matchesLogQuery(log: SearchableTaskLog, query: string): boolean {
  const needle = normalizeNeedle(query);
  if (!needle) {
    return true;
  }
  return matchesNeedle(needle, log.msg) || matchesNeedle(needle, log.src ?? "");
}
