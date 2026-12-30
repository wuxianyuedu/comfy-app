"use client";

// ── 读取失败的错误态（ISSUE #6096）─────────────────────────────────────
// 全仓一类同形缺陷：hook 从查询结果只取 `data ?? []` / `?? 0`、从不读 `query.error`，
// 于是「服务读失败」与「真的没有数据」在界面上是同一句话，用户据此去翻目录 / 重新导入 /
// 重新上传，做的是与根因无关的修复。这一格把「空 / 错 / 载三句话」里的「错」那一档
// 落成统一组件：`EmptyState variant="error"`（原因 + 重试动作），规范 §3.16.2 第 8 条
// 要求错误说清「发生了什么 + 为什么 + 怎么重试」。
//
// 与各视图的关系：视图层在「没数据」的分支前先判 `error !== null`（且尚无已加载内容时
// 走整屏错误态；有旧数据则在错误态之外保留列表，见各视图）。数据折算成 `[]` / `0` 不再
// 被当成有效读数。

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { Icon } from "~/components/ui/icon";

/**
 * 读取失败整屏错误态。
 *
 * @param description 失败原因（hook 里 `errorText(query.error, "…读取失败")` 的结果）；
 *                     空 / undefined 时只说「服务读取失败」，不留空白。
 * @param icon        各屏语义图标（沿用其空态同款），失败时叠警告色由 EmptyState 负责。
 * @param minHeightClass 与其它 EmptyState 调用点同档，避免形态跳变。
 * @param onRetry     重试动作（一般是 `query.refetch`）；缺省不渲染重试按钮。
 * @param secondary   与「重试」并列的次级出口（如「去设置 → 远程模型」），万一根因不在服务侧
 *                    时用户仍有一条正常路径可走；缺省不渲染。
 * @param title       主文案，默认「读取失败」。个别屏想更具体（如「ComfyUI 状态读取失败」）可覆盖。
 */
export const ReadErrorState = ({
  description,
  icon,
  minHeightClass = "min-h-55",
  onRetry,
  secondary,
  title = "读取失败",
}: {
  description?: string | null | undefined;
  icon?: LucideIcon;
  minHeightClass?: string;
  onRetry?: () => void;
  secondary?: ReactNode;
  title?: string;
}) => {
  const hasSecondary = secondary !== undefined && secondary !== null;
  return (
    <EmptyState
      action={
        onRetry === undefined && !hasSecondary ? undefined : (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {onRetry === undefined ? null : (
              <Button onClick={onRetry} size="sm" variant="outline">
                <Icon data-icon="inline-start" name="refresh-cw" size={16} />
                重试
              </Button>
            )}
            {hasSecondary ? secondary : null}
          </div>
        )
      }
      description={description ?? "服务读取失败，请重试。"}
      icon={icon}
      minHeightClass={minHeightClass}
      role="alert"
      title={title}
      variant="error"
    />
  );
};
