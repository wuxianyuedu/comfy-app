"use client";

import type { DetailTab } from "../workflow-library-detail-config";
import type { ModelTagSummary } from "~/lib/workflow/workflow-list-types";

export type WorkflowLibraryDetailActions = {
  /** 磁盘转云端（原「转为在线」，相关记录）。 */
  convert: () => void;
  /** 磁盘转官方（相关记录）。 */
  convertOfficial: () => void;
  download: () => void;
  edit: () => void;
  exportLocal: () => void;
  /** 打开本机下载目录（相关记录）。 */
  openDownloadDir: () => void;
  publish: () => void;
  remove: () => void;
  resync: () => void;
  /** 切换当前工作流的启用态（相关记录）。 */
  toggleEnabled: (enabled: boolean) => void;
};

/** 类型 / 模型编辑器的派生数据与动作（规范 17 §17.2 第②层）。 */
export type MetaEditorController = {
  /** 全部可选模型标签（含模式占用明细，相关记录）。 */
  allModelTags: Array<ModelTagSummary>;
  busy: boolean;
  defaultMode: string;
  /** 已绑定的模型标签名（至多一个；历史数据可能残留多个，展示侧收敛为首项）。 */
  modelTags: Array<string>;
  /** 当前生效的 mode 集合（缺省回退 [taskType]，兼容旧行）。 */
  modes: Array<string>;
  /** 绑定模型标签。返回 `null` = 成功；否则为失败文案（唯一性冲突原因，
   *  相关记录），弹窗就地展示。 */
  patchModelTags: (names: Array<string>) => Promise<string | null>;
  patchModes: (modes: Array<string>, defaultMode: string) => Promise<void>;
  /** 持久化对外参数落点（预览面板拖圆点改落点 / 断开 / 恢复默认）。
   *  整列写回 `paramMap.source.mode:<模式>`，与编辑器画布同一份形状。 */
  patchParamMap: (next: Record<string, unknown>) => Promise<void>;
  /** 持久化某个 IO 参数的 seed「控件后行为」（fixed/increment/decrement/random）。
   *  写进 workflowIO 条目并整体落库，预览面板与画布运行时共用。 */
  patchSeedMode: (ioKey: string, mode: string) => Promise<void>;
};

/** 画布那份常驻实例是否该挂载（相关记录第 1 条）。
 *
 *  两个条件或起来：① **当前正停在画布页签**（canvas / use）—— 视图此刻就要显示它，
 *  无论 `canvasVisitedFor` 记的是谁；② 这条工作流此前访问过画布页签 —— 切回其它页签
 *  也不卸载，保住表单值 / 运行态。
 *
 *  此前只有条件②，切换工作流时 `activeTab` 不重置（仍停在画布页签），但新工作流的 id
 *  不等于 `canvasVisitedFor` 记的旧 id → 判成不挂载 → 常驻容器被卸载而其它页签又不匹配
 *  当前 tab → 整块内容空白，只有切回被记住的那条才显示。加上条件① 后：正显示的页签
 *  必然有内容，且 `key={workflow.id}` 保证换工作流时画布实例重建、不残留上一条的状态。 */
export function resolveCanvasMounted(
  activeTab: DetailTab,
  canvasVisitedFor: string | null,
  workflowId: string | null,
): boolean {
  if (workflowId === null || workflowId === "") {
    return false;
  }
  const isCanvasTab = activeTab === "canvas" || activeTab === "use";
  return isCanvasTab || canvasVisitedFor === workflowId;
}
