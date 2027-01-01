/**
 * 回收站的**清理读数**（进程内一份）：最近一次自动清理跑了什么。
 *
 * 为什么单独一层：它被两侧读 —— 清理循环（`trash-clean.server`）写、状态出口
 * （`trash-store.server` 的 `trashStatus`）读。放在任何一个实现体内都会让那两个
 * 文件互相 import（环），而它自己没有别的责任，正好一层。
 */
import "server-only";

/** 一次自动清理的结果（进日志与设置页的「最近一次清理」读数）。 */
export type TrashCleanReport = {
  at: string;
  evicted: Array<string>;
  removedBytes: number;
};

let lastCleanReportState: TrashCleanReport | null = null;

/** 最近一次自动清理的结果（设置页读数用；进程内一份）。 */
export function lastTrashCleanReport(): TrashCleanReport | null {
  return lastCleanReportState;
}

/** 记下一次清理的结果（清理循环与手动清理共用这一处写入）。 */
export function noteTrashCleanReport(report: TrashCleanReport): void {
  lastCleanReportState = report;
}

/** 测试用：清掉进程内的读数（生产路径一次也不调）。 */
export function resetTrashCleanReportForTests(): void {
  lastCleanReportState = null;
}
