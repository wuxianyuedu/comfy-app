"use client";

import { formatLocalStamp } from "~/lib/time-format";
import type { WorkflowRow } from "../workflow-library-config";
import type { MetaEditorController } from "../hooks/use-workflow-library-detail";

/** 详情里的文件名：只取路径末段（完整路径走 Hint）。列表不再显示这三项（相关记录），
 *  改为点开工作流后在详情里如实呈现。 */
export function fileNameOf(sourcePath: string | null | undefined): string | null {
  if (typeof sourcePath !== "string" || sourcePath.trim() === "") {
    return null;
  }
  return sourcePath.replaceAll("\\", "/").split("/").filter(Boolean).at(-1) ?? null;
}

/** 详情里的修改时间：走展示时间格式化的唯一出口。 */
export function mtimeOf(sec: number | null | undefined): string | null {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) {
    return null;
  }
  const date = new Date(sec * 1000);
  return Number.isNaN(date.getTime()) ? null : formatLocalStamp(date);
}

export type DetailHeaderProps = {
  /** 「存为官方版」进行中（本条工作流的转换请求在飞）。 */
  busyConvertOfficial: boolean;
  busyDownload: boolean;
  /** 「转本地」进行中（本条工作流的导出请求在飞，相关记录）。 */
  busyExport: boolean;
  busyPublish: boolean;
  busyResync: boolean;
  /** 启用开关进行中（写库请求在飞，相关记录）。 */
  busyToggleEnabled: boolean;
  /** 「从 JSON 更新」进行中（仅在线工作流有该入口）。 */
  busyUpdateJson: boolean;
  /** 仅磁盘工作流可存为官方版；在线 / 未载入占位行不渲染。 */
  canConvertOfficial: boolean;
  /** 在线行一键转本地编辑副本（相关记录）：复制语义，仅在线行。 */
  canExportLocal: boolean;
  /** 存为在线稳定版（相关记录 / 相关记录）：复制语义，同域仅本地行。 */
  canPublish: boolean;
  canResync: boolean;
  /** 开发版本机覆盖入口（相关记录）：仅 dev 由详情 controller 提供；正式版缺省。
   *  `currentMs` 是本机库里的值（null = 没覆盖，实际用固件值）。 */
  devTimeout?:
    | {
        currentMs: number | null;
        patch: (ms: number) => Promise<void>;
      }
    | undefined;
  /** 工作流是否启用（相关记录）：关闭后所有选用界面都拿不到它。 */
  enabled: boolean;
  isTechnical: boolean;
  /** 类型 / 模型编辑器（含多模式与模型标签），渲染在头部内。 */
  meta: MetaEditorController;
  missing: boolean;
  onConvertOfficial: () => void;
  onDelete: () => void;
  onDownload: () => void;
  onEdit: () => void;
  /** 在线行一键转本地编辑副本（相关记录）：复制语义，仅在线行。 */
  onExportForLocalEdit: () => void;
  /** 打开本机下载目录（相关记录）：下载是我们发起的，用户看不到浏览器那条下载记录，
   *  所以「下到哪儿了」要给得出来、也要到得了。 */
  onOpenDownloadDir: () => void;
  onPublish: () => void;
  onResync: () => void;
  /** 「测试」：打开「测试模型」页并选中这条工作流（相关记录）。 */
  onTest: () => void;
  /** 切换启用态（相关记录）：禁用后本工作流在所有选用界面消失。 */
  onToggleEnabled: (enabled: boolean) => void;
  onUpdateJson: () => void;
  /** 仅云端 / 官方工作流显示「更新」入口（磁盘工作流走「同步」）。 */
  showUpdateJson: boolean;
  usable: boolean;
  workflow: WorkflowRow;
};
