"use client";

import { useMemo, useState } from "react";
import { LOG_MODAL_MAX_ROWS, tailWindow } from "~/lib/page-window";
import { displayValue } from "~/lib/display-value";
import { matchesLogQuery } from "~/components/studio/logs/log-search";
import { modalWidth } from "~/components/ui/dialog-width";
import { useWidePanel } from "~/components/ui/wide-panel";
import { listCachedTaskIds } from "../step-log-cache";
import { useActiveTaskId } from "../active-task";
import { useCanvasSettings } from "../../canvas/hooks/use-canvas-settings";
import { useCancelTask } from "./use-cancel-task";
import { useTaskStepLogStream } from "./use-task-step-log-stream";

type Level = "all" | "error" | "warn" | "success" | "progress" | "info";

const EXEC_LOG_WIDTH = modalWidth("w-5xl");

export function useGlobalStepLogPanelState() {
  const { settings } = useCanvasSettings();
  const debugMode = settings.debugMode;
  const activeTaskId = useActiveTaskId();

  /* 弹窗打开状态 —— 开关只露出触发按钮；
   * 点它才打开弹窗。新任务开始不再自动弹窗，避免打断画布
   * 操作；日志仍由本面板托管，用户随时可点「执行日志」进入查看。 */
  const [open, setOpen] = useState(false);

  const [viewTaskId, setViewTaskId] = useState<string | null>(null);
  /* 过滤改为单选（与应用日志同款交互），默认「全部」。 */
  const [filter, setFilter] = useState<Level | "all">("all");
  const [query, setQuery] = useState("");
  /* 加宽档与它的记忆收在`~/components/ui/wide-panel`（规范 16 §16.2.4.18）：
   * 默认档见`EXEC_LOG_WIDTH`，加宽档贴视线两边 —— 与`LogPanel` 此前是
   * 两份同形实现，且都没有持久化。 */
  const panel = useWidePanel("exec-log", EXEC_LOG_WIDTH);
  const [autoscroll, setAutoscroll] = useState(true);

  /* 首个非空活跃任务「钉住」成显式选择：渲染期同组件 setState 是 React 官方文档的
   * 「由 props 派生 state」形态（重渲染立刻发生，不落第二帧），而写在 effect 里会让
   * `react/set-state-in-effect` 判成级联渲染（本仓已把它清零，见 ZERO_RULES）。 */
  if (viewTaskId === null && activeTaskId !== null && activeTaskId !== "") {
    setViewTaskId(activeTaskId);
  }
  const taskId = viewTaskId ?? activeTaskId;

  /* 监听该任务的执行日志流：SSE 建连 / 帧解析 / 关流 / 播种 / 空闲卡住检测
   * 全收在 `hooks/use-task-step-log-stream`，视图零 IO（规范 17 / 硬规则 10）。 */
  const { logs, validationErrors, status, progress, error, connected, setError, clear } =
    useTaskStepLogStream(taskId);

  /* 从面板内部取消当前查看的任务。
   * 「取消中…」态与失败文案都在 useCancelTask 里（视图零 IO）。 */
  const { cancelling: cancellingFromPanel, cancel: cancelFromPanel } = useCancelTask({
    taskId,
    onFailed: setError,
  });
  const onCancelFromPanel = () => {
    // 无任务时按钮本就禁用（下方 disabled），这里只是防重复点击的兜底。
    if (taskId === null) {
      return;
    }
    return cancelFromPanel();
  };

  /* 自动滚到底部：贴底与「用户有没有接管滚动」的判据收在
   *`ui/use-scroll-follow`（规范 16 §16.2.4.24）—— 收口前这里是手写的
   *`scrollTop = scrollHeight`，且**用户上滚不会退出跟随**（会被按回底部，
   * 读不到上面的步骤）。checkbox 保留为「跟随」的显式开关。 */
  const cachedIds = useMemo(
    /* 数据源是模块级 Map（`stepLogCache`），静态推不出何时该重算；三条各对应一次缓存
     * 写入（taskId 换 = 新任务进缓存、logs 追加、validationErrors 更新）。这里把三者
     * 作为「本轮快照」交给取数函数 —— 判据因此看得见它们参与了本次计算，删掉任何一条，
     * 面板会停在旧清单上（原先靠 `oxlint-disable` 声明这条「重算触发器」）。 */
    () => listCachedTaskIds({ logs, taskId, validationErrors }),
    [logs, validationErrors, taskId],
  );

  /* 把每个已缓存的 taskId 映射回画布节点短序号 (#1, #2…)。
   * 映射来源：运行开始时 setActiveTaskId(taskId, nodeId) 写进 activeTask，
   * 随后通过 patchStepLogMeta 持久化到 stepLogCache。 */

  const visibleAll = tailWindow(logs, LOG_MODAL_MAX_ROWS);
  const matchedAll =
    query.trim() === "" ? visibleAll : visibleAll.filter((log) => matchesLogQuery(log, query));
  const visible = filter === "all" ? matchedAll : matchedAll.filter((log) => log.level === filter);
  const noMatches = visibleAll.length > 0 && visible.length === 0;
  const valErrs = validationErrors ?? [];
  const statusLabel =
    status === "SUCCEEDED"
      ? "完成"
      : status === "TIMEOUT"
        ? "超时"
        : status === "FAILED"
          ? "失败"
          : status === "CANCELLED"
            ? "已取消"
            : status === "RUNNING"
              ? `运行中 ${progress}%`
              : displayValue(status);
  const errorCount = visibleAll.filter((l) => l.level === "error").length;
  const onClear = () => {
    clear();
  };
  const hidden = !debugMode && !open;

  return {
    autoscroll,
    cachedIds,
    cancellingFromPanel,
    clear,
    connected,
    error,
    errorCount,
    filter,
    hidden,
    logs,
    matchedAll,
    noMatches,
    onCancelFromPanel,
    onClear,
    open,
    panel,
    query,
    setAutoscroll,
    setError,
    setFilter,
    setOpen,
    setQuery,
    setViewTaskId,
    status,
    statusLabel,
    taskId,
    valErrs,
    validationErrors,
    viewTaskId,
    visible,
    visibleAll,
  };
}
