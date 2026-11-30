"use client";

import { Badge } from "~/components/ui/badge";

/**
 * 工作流来源标签（#5394）：磁盘 / 官方 / 云端三种来源的薄封装
 * （`<Badge size="sm" variant="outline">`，规范 §16.2.3 / §12.18）。与
 * `task-type-chip` 的差异：这里不是媒体分类锚点，而是「这一条工作流的来源状态」，
 * 必须走语义 token（§4.11.1）。`local` 是磁盘的历史别名、`api` 等旧值归云端，
 * 让画廊 / 故事书里的既有用法不突然变成空标签。
 */
const OUTLINE_RESET = "border-transparent";

export function SourceTag({ source, local }: { local?: boolean | null; source?: string | null }) {
  const kind =
    local === true || source === "local" || source === "disk"
      ? "disk"
      : source === "official"
        ? "official"
        : "cloud";
  if (kind === "disk") {
    return (
      <Badge
        className={`${OUTLINE_RESET} bg-success/12 text-success-strong`}
        size="sm"
        title="磁盘工作流 · 已连接磁盘文件（临时版）"
        variant="outline"
      >
        磁盘
      </Badge>
    );
  }
  if (kind === "official") {
    return (
      <Badge
        className={`${OUTLINE_RESET} bg-info/12 text-info-strong`}
        size="sm"
        title="官方工作流 · 随应用预装、跟随仓库的固件"
        variant="outline"
      >
        官方
      </Badge>
    );
  }
  return (
    <Badge
      className={`${OUTLINE_RESET} bg-subtle text-ink-faint`}
      size="sm"
      title="云端工作流 · 保存在用户数据库"
      variant="outline"
    >
      云端
    </Badge>
  );
}
