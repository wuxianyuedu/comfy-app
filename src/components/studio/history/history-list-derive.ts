// ── 历史记录列表：派生计算（规范 17 §17.2 第①层：纯函数，无 React）──────────
// 筛选 / 状态计数 / 日期分组 / 分页裁剪——纯函数、可直接单测，这四条规则是
// 「历史记录怎么看」的全部业务。排序不在这里（#5701）：它必须与分页 cursor
// 在同一服务端 ORDER BY 上，前端只消费已排好的行。

import { formatDurationMs } from "~/lib/time-format";
import { getWorkflowType } from "~/lib/workflow/workflow-types";

import { taskDurationMs } from "../queue/queue-monitor-config";
import {
  HISTORY_GRID_GAP_PX,
  HISTORY_MIN_CARD_WIDTH_PX,
  type FilterKey,
  type HistoryColumnPreference,
  type HistoryDateRange,
  type TaskItem,
} from "./history-types";
import { dateBucket } from "./history-utils";
import { getOrCreate } from "~/lib/collections";

/**
 * 详情弹窗头部的状态徽标（设计稿 #4710）：语义底 + 同色圆点，键是任务状态原值，
 * 未登记的状态由调用方回落一档中性底色。
 *
 * 放在派生层而不是弹窗里：它是一张纯查表（§17 第①层），视图只负责挑一个键。
 */
export const STATUS_BADGE_CLASS: Record<string, string> = {
  SUCCEEDED: "bg-success/10 text-success-strong",
  FAILED: "bg-destructive/10 text-destructive",
  TIMEOUT: "bg-destructive/10 text-destructive",
  RUNNING: "bg-info/10 text-info-strong",
  CANCELLED: "bg-warning/10 text-warning-strong",
};

/**
 * 模式名称（ISSUE #4619）：任务类型码 → 工作流类型表的中文标签
 * （T2I → 文生图、I2V → 单图生视频…）。表里没有的码（历史遗留 / 新增未登记）
 * 如实回落原码，不编一个假名字。
 */
export function modeLabelOf(type: string): string {
  return getWorkflowType(type)?.label ?? type;
}

/**
 * 展示用模型名（ISSUE #4619）：优先任务行上解析到的模型标签
 * （工作流库给工作流挂的模型名）；没挂标签时回落工作流名 —— 行上仍要能
 * 认出这是哪次提交，不为了「不显示工作流名」而留空白。
 */
export function modelLabelOf(task: Pick<TaskItem, "modelName" | "workflowName">): string {
  const model = task.modelName?.trim();
  return model !== undefined && model !== "" ? model : task.workflowName;
}

/** 还有进行中（QUEUED / RUNNING）的任务吗——轮询与进行中 UI 的判据。 */
export function hasActiveTasks(tasks: ReadonlyArray<Pick<TaskItem, "status">>): boolean {
  return tasks.some((task) => task.status === "QUEUED" || task.status === "RUNNING");
}

/**
 * 历史卡片网格的实际列数。
 *
 * `auto` 沿用旧口径（≥1024 两列、否则一列）；固定档按「可用宽度能放下几张
 * `HISTORY_MIN_CARD_WIDTH_PX` 宽的卡」收敛，而不是拍一组与容器无关的断点：
 * 历史页的 `wide` 容器上限 1200px（内宽约 1136），旧断点要求 4 列 ≥1280 ——
 * 永远达不到，选了「每行 4」也只出 3（用户反馈）。改成按卡宽推算后 4 列在真实
 * 容器内就能成立；宽度越窄自动降到放得下的列数。未量测（width ≤ 0）按一列占位。
 */
export function resolveHistoryGridColumns(
  preference: HistoryColumnPreference,
  width: number,
): number {
  if (preference === "auto") {
    return width >= 1024 ? 2 : 1;
  }
  if (width <= 0) {
    return 1;
  }
  const maxByWidth = Math.max(
    1,
    Math.floor((width + HISTORY_GRID_GAP_PX) / (HISTORY_MIN_CARD_WIDTH_PX + HISTORY_GRID_GAP_PX)),
  );
  return Math.min(preference, maxByWidth);
}

export type TaskGroup = {
  items: Array<TaskItem>;
  /** 日期桶标题（今天 / 昨天 / yyyy-mm-dd）。 */
  key: string;
};

/** 筛选：ALL 表示不过滤；失败档同时覆盖显式 TIMEOUT 终态。 */
export function filterTasks(tasks: Array<TaskItem>, filter: FilterKey): Array<TaskItem> {
  if (filter === "ALL") {
    return tasks;
  }
  if (filter === "FAILED") {
    return tasks.filter((task) => task.status === "FAILED" || task.status === "TIMEOUT");
  }
  return tasks.filter((task) => task.status === filter);
}

/**
 * 最近活动时刻（#5076）：终态任务以完成时刻为准 —— 用户持续生图时，卡片
 * 不该停在「提交 6 小时前」。老行没有 finishedAt 时回落 claimedAt，再回落
 * createdAt。返回 ISO 字符串，与 TaskItem 的其它时间字段同形。
 */
export function activityAtOf(task: TaskItem): string {
  return task.finishedAt ?? task.claimedAt ?? task.createdAt;
}

/** 日期筛选起点（#5706）：按最近活动时刻；`all` 不限。`7d` / `30d` 含今天
 *  （今天 + 前 6 / 前 29 天），与服务端 `>= dateFrom` 的下界同一口径。 */
export function dateRangeStart(range: HistoryDateRange, now: Date = new Date()): string | null {
  if (range === "all") {
    return null;
  }
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (range === "7d") {
    start.setDate(start.getDate() - 6);
  } else if (range === "30d") {
    start.setDate(start.getDate() - 29);
  }
  return start.toISOString();
}

/**
 * 生成耗时读数（ISSUE #5115）：card 与详情共用同一个派生 + 同一个格式化出口，
 * 保证同一条任务两处读到的时长逐字一致。null = 没有终态时刻（未完 / 中断），
 * 界面据此不渲染空盒子。formatDurationMs 的 `s/m/h` 口径与队列页一致。
 */
export function taskDurationTextOf(task: {
  claimedAt?: Date | string | null;
  createdAt: Date | string;
  finishedAt?: Date | string | null;
}): string | null {
  return formatDurationMs(taskDurationMs(task));
}

/** 各状态计数：ALL 为总数，其余按 status 累加。 */ export function countByStatus(
  tasks: Array<TaskItem>,
): Record<string, number> {
  const countsMap: Record<string, number> = { ALL: tasks.length };
  for (const task of tasks) {
    countsMap[task.status] = (countsMap[task.status] ?? 0) + 1;
  }
  return countsMap;
}

/** 按日期分组（已排序的输入，保持组内顺序）。 */
export function groupByDate(tasks: Array<TaskItem>): Array<TaskGroup> {
  const bucketMap = new Map<string, Array<TaskItem>>();
  for (const task of tasks) {
    getOrCreate(bucketMap, dateBucket(activityAtOf(task)), () => []).push(task);
  }
  return [...bucketMap.entries()].map(([key, items]) => ({
    key,
    items,
  }));
}

/**
 * 分页裁剪：按分组顺序累计，超过 displayCount 的整组截断。
 * 注意 remaining 减的是**整组长度**而不是已切片长度——保证「日期分组」
 * 语义完整：一个分组要么整组可见，要么整组不展开。
 */
export function paginateGroups(
  groups: Array<TaskGroup>,
  displayCount: number,
): { canLoadMore: boolean; visibleGroups: Array<TaskGroup>; visibleTotal: number } {
  let remaining = displayCount;
  const visibleGroups: Array<TaskGroup> = [];
  for (const group of groups) {
    if (remaining <= 0) {
      break;
    }
    const sliced = group.items.slice(0, remaining);
    if (sliced.length > 0) {
      visibleGroups.push({ key: group.key, items: sliced });
    }
    remaining -= group.items.length;
  }
  const visibleTotal = visibleGroups.reduce((sum, group) => sum + group.items.length, 0);
  return {
    visibleGroups,
    visibleTotal,
    canLoadMore: visibleTotal < total(groups),
  };
}

function total(groups: Array<TaskGroup>): number {
  return groups.reduce((sum, group) => sum + group.items.length, 0);
}

/** 空状态文案：区分「一条都没有」与「当前筛选下没有」。 */
export function emptyStateText(
  filter: FilterKey,
  filterLabel: string,
): { hint: string; title: string } {
  if (filter === "ALL") {
    return {
      title: "暂无任务记录",
      hint: "在创作台生成内容后，历史记录会显示在这里。",
    };
  }
  return {
    title: `暂无${filterLabel}任务`,
    hint: "切换到「全部」可查看所有任务。",
  };
}

/**
 * 列表**读取失败**的文案（ISSUE #5697）：与「真的没有记录」分开。
 *
 * 此前失败与空记录落进同一个分支（`filteredCount === 0` ⇒ 「暂无任务记录」），
 * 用户分不清「没生成过」与「没读到」—— 前者不用管，后者得重试。现在失败有自己的
 * 一档文案与出口（重试），空态只留给「确实没有」。
 *
 * `unreachable` = 这次失败是**服务不可达**（本地服务退出 / 连接被拒），
 * 那一句要额外把出口指向「去 ComfyUI 页」（启动 / 关闭与运行状态都在那里）。
 */
export function listErrorText(unreachable: boolean): { hint: string; title: string } {
  if (unreachable) {
    return {
      title: "本地服务未响应，读不到任务记录",
      hint: "应用服务可能已退出或正在重启。恢复后点「重试」；要启动 / 检查后端，去「ComfyUI」页。",
    };
  }
  return {
    title: "读取任务记录失败",
    hint: "这次请求没成功。点「重试」再读一次；已读到的内容仍在下面。",
  };
}

/**
 * 详情**读取失败**的文案（ISSUE #5697）：失败 ≠ 不存在。
 *
 * 此前两者共用一句「未找到任务。」—— 请求失败也被说成「这条任务没了」，用户
 * 以为记录被删了。现在分开：失败给「重试」，确实不存在才说「不存在」。
 */
export function detailErrorText(missing: boolean): { hint: string; title: string } {
  if (missing) {
    return {
      title: "任务不存在",
      hint: "这条任务记录已被删除，或不属于当前用户。",
    };
  }
  return {
    title: "读取任务详情失败",
    hint: "这次请求没成功。点「重试」再读一次。",
  };
}
