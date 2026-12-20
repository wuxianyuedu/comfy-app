"use client";

import { formatClock, formatDate } from "~/lib/time-format";
import type { CharacterDetail, CharacterHistoryRow } from "./hooks/use-character-library";

export type CharacterDetailModalProps = {
  /** 该角色的取消动作进行中（按钮禁用，防连点）。 */
  cancellingGeneration?: boolean;
  character: CharacterDetail | null;
  /** 删除勾选候选进行中（按钮禁用）。 */
  deletingPortraits: boolean;
  /** 当前角色的全部生成历史（null = 未取到）。 */
  history: Array<CharacterHistoryRow> | null;
  /** 生成历史读取失败的原因（相关记录 P1-b）：非 null 时历史区换错误态 + 重试，不再冒充「暂无」。 */
  historyError?: string | null;
  historyLoading: boolean;
  onCancelGeneration?: (id: string) => void;
  onClose: () => void;
  /** 视图只上报「用户确认删」，请求由 controller 收口。 */
  onDeleteSelectedPortraits: () => void;
  onEdit: (id: string) => void;
  onRegenerate: (id: string) => void;
  onRemove: (id: string) => void;
  /** 重取生成历史（相关记录 P1-b）：错误态的「重试」出口。 */
  onRetryHistory?: () => void;
  onScore: (id: string) => void;
  onTogglePortraitSelection: (url: string) => void;
  /** 弹层开关：详情 id 非空才开——查询的 pending 态不能当开关。 */
  open: boolean;
  regenerating: boolean;
  scoring: boolean;
  /** 勾选待删的候选立绘 url。 */
  selectedPortraitUrls: Array<string>;
};

/** 历史时间统一成可读文案（createdAt 是 epoch 毫秒）：日期走统一出口，避免宿主区域设置漂移。 */
export function historyTime(createdAt: number): string {
  return `${formatDate(createdAt)} ${formatClock(createdAt)}`;
}
