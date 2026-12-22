"use client";

import { HardDriveDownload } from "lucide-react";

import { LogExportActionButton } from "./LogExportActionButton";
import { useLogPanel } from "./LogProvider";

/**
 * 日志面板的「保存到本地」按钮（服务端落盘）：用户反馈「运行日志没看到本地有保存」，`<a download>`
 * 在 WebView2 里存不存由宿主决定。改为经 `POST /api/logs/export` 写进 `log/exports/` 并显示路径；
 * 反馈本地自持：成功「已保存」+ 路径、失败「保存失败」（不谎报）。回执 / 失败标记与
 * `DiagnosticsButton` 共用同一份实现（`LogExportActionButton`）。
 */
export const SaveExportButton = ({
  label,
  scopeLabel,
  total,
}: {
  /** 导出的来源标签（进文件名，服务端有白名单兜底）。 */
  label: string;
  /** 当前筛选的中文摘要（写进悬停提示，用户知道存下来的是哪一类）。 */
  scopeLabel: string;
  total: number;
}) => {
  const saveExport = useLogPanel((state) => state.saveExport);

  return (
    <LogExportActionButton
      ariaLabel="保存当前筛选的全部日志到本地文件"
      failedLabel="保存失败"
      hint={`保存当前筛选的全部日志到本机 log/exports/（${scopeLabel} · ${total} 条）`}
      icon={<HardDriveDownload size={16} />}
      onRun={() => saveExport(label)}
      savedVerb="已保存"
    />
  );
};
