import { useState } from "react";

import { useInterval } from "~/components/ui/use-interval";
import { adviseWithFallback } from "~/lib/comfyui/error-advice";
import { formatDate } from "~/lib/time-format";
import { isVideo } from "~/lib/media/media";

import type { TaskItem } from "./history-types";

export type StatusStyle = {
  // 失败错误转修复建议
  failureSuggestion?: (err?: string | null) => string;
  isActive: boolean;
  label: string;
  showProgress: boolean;
  /**
   * 状态语义色（**文字档**，#5698）：卡上那枚可见状态文字用它。
   * 左缘色条只是**辅助**线索 —— 只靠颜色传达状态违反 WCAG 2.1 SC 1.4.1
   * （色觉障碍用户读不出「已完成 / 失败 / 已取消」），所以状态必须有一份
   * 不依赖颜色的可见线索（这里就是状态文字本身）。两档色都取语义 token，
   * 明暗两态各自达标，不另写一色。
   */
  textCls: string;
  /** 状态语义色（bg 档）：左缘短条与头像状态角标共用同一出处（状态 → 配色单点） */
  toneCls: string;
};

/** 任务状态 → 角标 / 左缘短条样式（**状态语义**，全部走语义 token）。
 *  §4.11.1 + P71：`--color-destructive` / `--color-success` / `--color-primary`
 *  / `--color-info` 等 token 内部已含浅/深两态，不再写 `dark:` 手写档；这也让
 *  状态色与其他域（log 徽标 / status-badge / alert）同源，改主题一处生效全站。 */
/* 排队态单独具名：它是「状态键对不上时」的兜底样式，调用点因此可以写
 * `STATUS_STYLE[x] ?? QUEUED_STATUS_STYLE` 而不必再补 `!`（表是索引签名，
 * 连 `STATUS_STYLE.QUEUED` 本身也是 `StatusStyle | undefined`）。 */
export const QUEUED_STATUS_STYLE: StatusStyle = {
  label: "排队中",
  toneCls: "bg-info",
  textCls: "text-info-strong",
  isActive: true,
  showProgress: false,
};

export const STATUS_STYLE: Record<string, StatusStyle> = {
  QUEUED: QUEUED_STATUS_STYLE,
  RUNNING: {
    label: "生成中",
    toneCls: "bg-primary",
    textCls: "text-primary-strong",
    isActive: true,
    showProgress: true,
  },
  SUCCEEDED: {
    label: "已完成",
    toneCls: "bg-success",
    textCls: "text-success-strong",
    isActive: false,
    showProgress: false,
  },
  FAILED: {
    label: "失败",
    toneCls: "bg-destructive",
    textCls: "text-danger-strong",
    isActive: false,
    showProgress: false,
    failureSuggestion: (err) => suggestFix(err),
  },
  TIMEOUT: {
    label: "超时",
    toneCls: "bg-destructive",
    textCls: "text-danger-strong",
    isActive: false,
    showProgress: false,
    failureSuggestion: (err) => suggestFix(err),
  },
  CANCELLED: {
    label: "已取消",
    toneCls: "bg-gray-500",
    textCls: "text-ink-faint",
    isActive: false,
    showProgress: false,
  },
};

/** 失败原因 → 一行可行动建议。规则表收在 ~/lib/comfyui/error-advice ——
 * 收口前这里与画布节点错误面板各写词表，同一报错两处建议不同（out of memory 一处「拆批次」一处「降分辨率」），
 * 且两边词表互相漏项。
 * 用 adviseWithFallback 而非 adviseOnError：建议是失败原因下方位置固定的一行，给不出就会跳布局。 */
export function suggestFix(err?: string | null): string {
  return `建议：${adviseWithFallback(err)}`;
}

/** 把 ISO 时间归到日期桶：今天 / 昨天 / yyyy-mm-dd */
export function dateBucket(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const startOfDay = (inputDate: Date) => {
    const result = new Date(inputDate);
    result.setHours(0, 0, 0, 0);
    return result;
  };
  const today = startOfDay(now).getTime();
  const task = startOfDay(date).getTime();
  if (task === today) {
    return "今天";
  }
  if (task === today - 86_400_000) {
    return "昨天";
  }
  return formatDate(date);
}

/** 简单的「看起来在跑」动效：递增到 95% 后封顶；任务结束时归 0。
 *  引用纪律（ISSUE #4559）：只有**真的有值变化**才换 `map` 的引用 ——
 *  RUNNING 卡封顶在 95% 之后每拍算出的还是 95，再每拍造新对象就会让
 *  整页卡片（哪怕已 memo）拿到一个「值没变、引用变了」的 props 源。 */
/** 无 RUNNING 时对外恒为这份空表：引用稳定，且不把上一轮的残留条目露出来。 */
const EMPTY_PROGRESS: Record<string, number> = {};

export function useSimulatedProgress(tasks: Array<TaskItem>) {
  const [map, setMap] = useState<Record<string, number>>({});
  /* 历史查询只取终态任务（SUCCEEDED / FAILED / CANCELLED），正常情况下永远没有
   * RUNNING —— 固定 1.5s 定时器只会遍历全量已加载任务空转（#5700）。`ms: null`
   * 时 `startPollTimer` 直接返回，不注册定时器；确有 RUNNING 才启动。 */
  const hasRunning = tasks.some((task) => task.status === "RUNNING");
  /* `useInterval` 的 `ms` 固定、回调放 ref —— 此前把 `tasks` 写进依赖数组，
   * 每次任务数组变化（轮询每次都会给新数组）都要重建定时器、把计时重置；
   * 现在定时器稳定，回调里读到的是最新的 `tasks`（规范 16 §16.2.4.15）。
   * `pauseWhenHidden` 用默认的 true：模拟进度是给人看的，页面不可见时照跑
   * 只会空转（与仓内其它轮询的可见性口径对齐，ISSUE #4559）。 */
  useInterval(
    () => {
      setMap((prev) => {
        const next = { ...prev };
        let dirty = false;
        for (const task of tasks) {
          if (task.status === "RUNNING") {
            const cur = prev[task.id] ?? 12 + Math.random() * 25;
            const nextValue = Math.min(95, cur + Math.random() * 5);
            if (nextValue !== cur) {
              next[task.id] = nextValue;
              dirty = true;
            }
          } else {
            // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
            if (prev[task.id] !== null && prev[task.id] !== undefined) {
              Reflect.deleteProperty(next, task.id);
              dirty = true;
            }
          }
        }
        return dirty ? next : prev;
      });
    },
    { ms: hasRunning ? 1500 : null, immediate: false },
  );
  return hasRunning ? map : EMPTY_PROGRESS;
}

/* 每页 100 条：历史会积累上千条（ISSUE #5009 现场一次批量就是 1000+），
 * 每页 8 条意味着滚动加载要打上百次请求才能看全——页太小，请求次数才是
 * 慢的主因。100 条一方面把请求数压到十几次，一方面单页负载仍可控
 * （task.list 的 take 上限是 200）。 */
export const PAGE_SIZE = 100;

/**
 * 产物数量角标的量词（ISSUE #5702 的读法）：视频 / 音频说「个」，图片说「张」。
 *
 * 从 `HistoryTaskCard` 搬进这一层，是为了让卡片只消费读数（与 `dateBucket` /
 * 状态样式表同处）：判定要看 `mediaType`，旧行没带时才从封面后缀猜。
 * @param task 只看 `cover` 与 `mediaType` 两枚
 * @returns {string} 「个」或「张」
 */
/** 从无限查询的分页数据里剔除指定任务（只改 tasks，其余页字段保留）。 */
export function withoutTaskInPages<T extends { tasks: Array<{ id: string }> }>(
  pages: Array<T>,
  id: string,
): Array<T> {
  return pages.map((page) => ({
    ...page,
    tasks: page.tasks.filter((task) => task.id !== id),
  }));
}

export function outputUnitOf(task: Pick<TaskItem, "cover" | "mediaType">): string {
  return task.mediaType === "video" ||
    task.mediaType === "audio" ||
    (task.mediaType === undefined && task.cover !== null && isVideo(task.cover))
    ? "个"
    : "张";
}
