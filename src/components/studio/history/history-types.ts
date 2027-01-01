import type { StatusDotState } from "~/components/ui/status-dot";
import type { ValidationError } from "~/lib/comfyui/validation";
import type { RouterOutputs } from "~/trpc/react";

export type TaskItem = {
  /** 最近活动时刻：终态任务取完成时刻，老行回落领取 / 提交时刻（#5076）。 */
  claimedAt?: string | null;
  cover: string | null;
  /** 产物行落库的封面高度（执行收口时随产物写入）；老行 / 非图像类为 null。 */
  coverHeight?: number | null;
  coverIsCover?: boolean | undefined;
  /** 产物行落库的封面宽度；卡片优先读它，null 时退回前端解码探针。 */
  coverWidth?: number | null;

  createdAt: string;
  /** 视频时长短标签（如 `6s` / `150 帧`）—— task.list 与 `task-card-meta` 同一派生；
   *  没记时长时为 null，卡片不显示这一格，不臆造。 */
  durationText?: string | null;
  error?: string | null;
  finishedAt?: string | null;
  id: string;
  /** 产物类型（列表投影；老数据没有该字段时按封面扩展名推断）。 */
  mediaType?: "image" | "video" | "audio" | undefined;
  /** 模型名称（ISSUE #4619）：任务所用工作流上挂的模型标签，服务端随
   *  task.list 批量解析；工作流没挂标签 / 模板引用缺失时为 null（前端回落
   *  工作流名，行上仍能认出这是哪次提交）。 */
  modelName?: string | null;
  negativePrompt?: string | null;
  /** 产物数量（#5702）：来自列表已装载的 `task.images` 行数，不新增查询。 */
  outputCount?: number | undefined;
  params?: Record<string, unknown> | null;
  prompt: string;
  /** 本次任务实际用到的参考图文件名（去重保序），与详情弹窗同一份派生。 */
  referenceImages?: Array<string> | null;
  retriedAt?: string | null;
  retriedTaskId?: string | null;
  /** 尺寸短标签（如 `1:1 · 1MP` / `1920×1080`），读不到为 null。 */
  sizeText?: string | null;
  status: string;
  type: string;
  /** 结构化的 ComfyUI /prompt 校验错误，
   *  在 FAILED 任务上存在，好让卡片显示逐字段清单。 */
  validationErrors?: Array<ValidationError> | null;
  workflowName: string;
};

export type FilterKey = "ALL" | "SUCCEEDED" | "RUNNING" | "FAILED" | "CANCELLED" | "QUEUED";

/**
 * 历史页的取数口径：**只取终态任务**（已完成 / 失败（含超时） / 已取消）。
 * 排队中 / 进行中的任务不是「生成好的内容」，不进历史——它们在「队列」页
 * （QueueMonitor）看。ISSUE #5009 现场反馈：批量生图的一千条排队任务把
 * 历史页糊满「无图待生成」卡片，历史页因此只应呈现终态。
 */
export const HISTORY_TASK_STATUSES = "SUCCEEDED,FAILED,TIMEOUT,CANCELLED";

export type SortKey = "newest" | "oldest";

/** 历史页日期范围筛选（#5706）：按最近活动时刻，预设档；`all` = 不限。 */
export type HistoryDateRange = "all" | "today" | "7d" | "30d";

/** 历史页媒体类型筛选（#5706）：与 task.list 的 media 入参同一词表。 */
export type HistoryMediaFilter = "all" | "image" | "video" | "audio";

/**
 * 历史卡片「每行显示几个任务」的显示偏好。
 * `auto` 保持按可用宽度的旧口径（宽屏两列 / 窄屏一列）；固定档在窄屏
 * 由 `resolveHistoryGridColumns` 收敛到放得下的上限，避免挤成不可读。
 */
export type HistoryColumnPreference = "auto" | 1 | 2 | 3 | 4;

/** 每行列数的取值范围（滑动条的 min / max，步长 1）。列数控件的档位点也从这组值派生。 */
export const HISTORY_COLUMN_MIN = 1;
export const HISTORY_COLUMN_MAX = 4;

/** 卡片网格的列间距（px）：列数收敛（`resolveHistoryGridColumns`）与真实 CSS gap
 *  同源，避免「算列数用的 gap」和「铺列用的 gap」两处漂移。 */
export const HISTORY_GRID_GAP_PX = 12;

/** 单卡最小可读宽度（px）：缩略图 96 + 间距 12 + 提示词框下限 ~114 + 卡内边距 ~28。
 *  固定列数按「能放下几张这样宽的卡」收敛，而不是拍一组与容器无关的断点 ——
 *  历史页 `wide` 容器上限 1200px（内宽约 1136），旧断点要求 4 列 ≥1280 永远达不到。 */
export const HISTORY_MIN_CARD_WIDTH_PX = 250;

/** 任务详情（来自 tRPC task.detail 的完整输出）。 */
export type TaskDetail = NonNullable<RouterOutputs["task"]["detail"]>;

export type FilterDef = {
  key: FilterKey;
  label: string;
  /** 这一枚筛选的状态语义（ALL 不给圆点）。此前存 Tailwind 类名字面量
   *（"bg-success-strong" 等），配置模块直接持样式字符串、且 bg-gray-400 绕过语义 token；
   * 现在只给语义键，由 ui/status-dot 的 StatusDotState 唯一翻译成颜色。 */
  tone?: StatusDotState;
};

export const FILTERS: Array<FilterDef> = [
  { key: "ALL", label: "全部" },
  { key: "SUCCEEDED", label: "已完成", tone: "up" },
  { key: "FAILED", label: "失败", tone: "down" },
  { key: "CANCELLED", label: "已取消", tone: "busy" },
];
