// 工作流库左栏的「视图页签」口径（#6471，照测试模型 #6361/#6440）：
// 全部 / 最近使用 / 收藏 三个互斥视图。纯逻辑与文案收在这里，便于单测，也让
// WorkflowLibraryList 不因为新增视图顶到文件长度硬闸。

import { readStorageItem } from "~/lib/browser-storage";
import type { WorkflowBatchController } from "./hooks/use-workflow-batch";

/** 左栏视图页签 id。`all` = 完整分组树（置顶成组）；`recent` / `favorites` 各自独占一列；
 *  `pending`（#6551）= 磁盘扫到但还没载入的工作流，与最近使用 / 收藏同级。 */
export type WorkflowTreeViewId = "all" | "favorites" | "pending" | "recent";

/** 视图页签定义（顺序即页签顺序）。 */
export const WORKFLOW_TREE_VIEWS: ReadonlyArray<{ id: WorkflowTreeViewId; label: string }> = [
  { id: "all", label: "全部" },
  { id: "recent", label: "最近使用" },
  { id: "favorites", label: "收藏" },
  { id: "pending", label: "未载入" },
];

/** 视图偏好的本地持久化键（与布局键同风格；写不进退化为会话内记忆）。 */
export const VIEW_TAB_STORAGE_KEY = "comfyapp:workflow-library:tree-view";

export function readStoredView(): WorkflowTreeViewId {
  const raw = readStorageItem(VIEW_TAB_STORAGE_KEY);
  return WORKFLOW_TREE_VIEWS.find((view) => view.id === raw)?.id ?? "all";
}

/** 批量模式点行 = 勾选；普通模式 = 打开详情（#5733）。树行与快捷区共用同一判据。 */
export function pickWorkflowItem(
  id: string,
  batch: WorkflowBatchController | undefined,
  selectionMode: boolean,
  onSelect: (id: string) => void,
): void {
  if (selectionMode && batch !== undefined) {
    batch.toggleSelected(id);
    return;
  }
  onSelect(id);
}

/** 空态文案：最近使用 / 收藏 / 未载入各自说清「为什么这里是空的」（#6471 / #6551）。 */
export function emptyViewHint(view: WorkflowTreeViewId): string {
  if (view === "recent") {
    return "还没有最近使用的工作流 —— 打开一个工作流后，它会出现在这里。";
  }
  if (view === "favorites") {
    return "还没有收藏 —— 在工作流行上点星标，它就会单独收在这一列。";
  }
  if (view === "pending") {
    return "没有未载入的磁盘工作流 —— 已配置的本地工作流目录里的文件都已载入。";
  }
  return "";
}
