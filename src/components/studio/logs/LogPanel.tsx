"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */

import { emitAppEvent } from "~/lib/app-events";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { countAfterPage } from "~/lib/page-window";
import { FileText } from "lucide-react";
import {
  dedupeRepeats,
  selectFirstPageWindow,
  selectNewLogCount,
  selectPageLogs,
  selectShouldPinToLatest,
  type LogEntry,
  type LogPanelState,
} from "./log-store";
import { useLogPanel } from "./LogProvider";
import { useLogCategoryStore } from "./log-category-store";
import { FILTER_LABELS } from "./LogFilterBar";
import { ORIGIN_TEXT } from "./LogPanelOriginSelect";
import { useLogPanelPin } from "./use-log-panel-pin";
import { LogPanelHeader } from "./LogPanelHeader";
import { LogPanelFooter } from "./LogPanelFooter";
import {
  LOG_MESSAGE_OVERHEAD,
  UNMEASURED_WINDOW_ROWS,
  layoutRows,
  rowHeightFor,
  scrollHeightOf,
  visibleRange,
  type LogDensity,
} from "./log-virtual";
import {
  useLogDisplayPrefs,
  setLogDensity,
  setLogFontSize,
  setLogColumns,
  type LogFontSize,
} from "./log-display-prefs";
import { EmptyState } from "~/components/ui/empty-state";
import { Button } from "~/components/ui/button";
import { useWidePanel } from "~/components/ui/wide-panel";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { modalWidth } from "~/components/ui/dialog-width";
import { useElementBox } from "~/components/ui/use-element-box";
import { LogRow } from "./LogRow";
import { stripCategoryPrefixes } from "./log-row-style";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { useFlashState } from "~/components/ui/use-flash-state";
import { useExpansionSet } from "~/components/ui/expansion-set";
import { isCliJsonLine } from "~/lib/log/log-cli-json";

/**
 * 页脚的一行摘要：说清「现在看的是哪一段、还有多少」。
 * 搜索词会收窄结果，因此它出现在数字里是必要的（否则「共 12 条」会被读成全部）；
 * 用「命中」与计数徽标的「筛选命中」同口径。
 */
/** 行位置表 + 视口窗口（纯派生，§17.1：删掉 JSX 也能测）：可展开的原始输出行
 *  折叠态强制单行、展开态用行高常量；判据走共享 `isCliJsonLine`，与 `LogRow` 同口径。
 *  量不到视口高度（jsdom / 首帧）就整页渲染：虚拟化是优化，不该变成「内容看不见」。 */
function useVirtualWindow(input: {
  density: LogDensity;
  expansionMap: Record<string, boolean>;
  fontSize: LogFontSize;
  pageLogs: Array<LogEntry>;
  scrollTop: number;
  /** 精简列档：行首类别前缀一并隐藏（ISSUE #4717），估高与实测都按剥掉前缀后的正文算。 */
  stripPrefixes: boolean;
  viewportHeight: number;
  viewportWidth: number;
  wrap: boolean;
}) {
  const {
    density,
    expansionMap,
    fontSize,
    pageLogs,
    scrollTop,
    viewportHeight,
    viewportWidth,
    wrap,
    stripPrefixes,
  } = input;
  const cliJsonIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of pageLogs) {
      if (isCliJsonLine(entry.message)) {
        ids.add(entry.id);
      }
    }
    return ids;
  }, [pageLogs]);
  const expandedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const key of Object.keys(expansionMap)) {
      if (expansionMap[key] === true) {
        ids.add(key);
      }
    }
    return ids;
  }, [expansionMap]);
  /* 精简列档下的**显示正文**：估高、实测、渲染三处都用它，口径才一致。 */
  const displayMessageOf = useCallback(
    (entry: LogEntry) => (stripPrefixes ? stripCategoryPrefixes(entry.message) : entry.message),
    [stripPrefixes],
  );
  /* 软换行估高用的是**正文列**可用宽度，不是整面板宽：时刻/级别/来源/复制这几列
   * 占了约 `LOG_MESSAGE_OVERHEAD` px，直接拿整宽会低估行数、把多行正文裁掉。 */
  const messageWidth = Math.max(200, viewportWidth - LOG_MESSAGE_OVERHEAD);
  /* 实测高度校正表（ISSUE #4618 的机制，#4715 起双向）：估高的字符宽度系数只能取均值，
   * 行盒用 minHeight 渲染、内容实测后回填，位置表以实测为准——多行不截断、
   * 估多了的空行收掉。键带上面板宽度：同一消息在不同宽度下折行数不同，
   * 宽度变了旧实测自然失效（不用再开一个 effect 去清）。 */
  const [heightOverrides, setHeightOverrides] = useState<ReadonlyMap<string, number>>(new Map());
  const heightOf = useCallback(
    (message: string) => heightOverrides.get(`${viewportWidth}:${message}`),
    [heightOverrides, viewportWidth],
  );
  const { rows, totalSize } = useMemo(
    () =>
      layoutRows(
        pageLogs.map((entry) => ({ id: entry.id, message: displayMessageOf(entry) })),
        wrap,
        wrap ? messageWidth : 0,
        {
          expandedIds,
          singleLineIds: cliJsonIds,
          density,
          fontSize,
          heightOf,
        },
      ),
    [
      pageLogs,
      displayMessageOf,
      wrap,
      messageWidth,
      expandedIds,
      cliJsonIds,
      density,
      fontSize,
      heightOf,
    ],
  );
  const { height: scrollHeight } = scrollHeightOf(totalSize);
  const rowWindow = useMemo(() => {
    if (viewportHeight <= 0) {
      /* 未量到视口（打开面板的首帧；jsdom 也在此）**不再整页渲染**：2000 行
       * ≈ 1.5 万节点一次性挂载，真机打开冻结数秒（#4361）。改渲染**贴底的
       * 最后一段**——页 1 贴底语义下用户此刻看到的就是这段；量测到位后由
       * 虚拟窗口接管。 */
      const start = Math.max(0, pageLogs.length - UNMEASURED_WINDOW_ROWS);
      return { start, end: pageLogs.length, entries: pageLogs.slice(start) };
    }
    const range = visibleRange(rows, scrollTop, viewportHeight);
    return {
      start: range.start,
      end: range.end,
      entries: pageLogs.slice(range.start, range.end),
    };
  }, [rows, scrollTop, viewportHeight, pageLogs]);
  /* 行盒挂载 / 重渲染时实测一次**内容**高度（ref 回调，提交阶段元素已在树上）：
   * 与位置表差超过 1px 才记（含变矮——估高偏保守多出的空行，ISSUE #4715），
   * 实测 == 记录值后不再写入，循环自然收敛。jsdom 里 offsetHeight 恒 0，不触发。
   * 展开行的高度是常量（LOG_ROW_EXPANDED），不参与实测。 */
  const measureRow = useCallback(
    (el: HTMLElement | null) => {
      if (el === null) {
        return;
      }
      const index = Number(el.dataset.logIndex);
      const entry = pageLogs[index];
      if (entry === undefined || expandedIds.has(entry.id)) {
        return;
      }
      const content = el.firstElementChild;
      const actual = content instanceof HTMLElement ? content.offsetHeight : 0;
      if (actual <= 0) {
        return;
      }
      const key = `${viewportWidth}:${displayMessageOf(entry)}`;
      const estimated = rows[index]?.size ?? 0;
      if (Math.abs(actual - estimated) > 1 && heightOverrides.get(key) !== actual) {
        const next = new Map(heightOverrides);
        next.set(key, actual);
        setHeightOverrides(next);
      }
    },
    [pageLogs, expandedIds, displayMessageOf, viewportWidth, rows, heightOverrides],
  );
  return { rows, scrollHeight, rowWindow, measureRow };
}
/* 面板的宽度档：默认 6xl —— 行是「时刻 + 级别 + 正文 + 来源」四列，比执行日志
 * 多一列，默认就该更宽；加宽档统一贴视线两边。宽度写 `w-*` 而不是 `max-w-*`
 * 的理由见 `~/components/ui/dialog-width` 的文件头（ISSUE #720：同族的两个
 * max-w 谁赢由 Tailwind 输出顺序决定，加宽按钮因此一直没生效）。 */
const PANEL_WIDTH = modalWidth("w-6xl");

/* 面板关闭时喂给分页/布局 memo 的稳定空数组（引用恒定，memo 据此不随
 * header.filteredLogs 每 2s 变化而重算整页前缀和）。 */
const NO_LOG_ENTRIES: Array<LogEntry> = [];

/** 日志面板的空态（#6104）：三种「为什么空」各配一个出口；抽出来避免函数体超 400 行。 */
const LogEmptyState = ({
  description,
  isFilteredEmpty,
  onClearFilters,
  onOpenComfyui,
  rawLogCount,
  total,
}: {
  description: string | undefined;
  isFilteredEmpty: boolean;
  onClearFilters: () => void;
  onOpenComfyui: () => void;
  rawLogCount: number;
  total: number;
}) => {
  return (
    <EmptyState
      action={
        isFilteredEmpty ? (
          <Button onClick={onClearFilters} size="sm" variant="outline">
            清空筛选
          </Button>
        ) : rawLogCount === 0 ? (
          <Button onClick={onOpenComfyui} size="sm" variant="outline">
            去 ComfyUI 页
          </Button>
        ) : undefined
      }
      description={description}
      icon={FileText}
      title={total === 0 ? (rawLogCount === 0 ? "暂无日志" : "没有匹配的日志") : "本页无内容"}
      variant="panel"
    />
  );
};

export const LogPanel = () => {
  const {
    filteredLogs,
    filter,
    origin,
    search,
    isOpen,
    counts,
    countsByOrigin,
    page,
    pageSize,
    bootId,
    autoScroll,
    anchorId,
    viewBaselineAfter,
  } = useLogPanel((state) => state.header);
  /* 计数一律看**当前来源**：「全部来源」下是全局数，选了某个来源就是该来源自己
   * 的数——级别按钮与来源下拉共用同一份，两边永远对得上（ISSUE #360）。 */
  const originCounts = countsByOrigin[origin];
  const revision = useLogPanel((state) => state.revision);
  /* `total` 是筛选后的条数，不能用它判断「是否采集过日志」：原始时间线非空但被
   * 来源 / 级别 / 搜索筛空是另一状态，文案与恢复动作都不同（ISSUE #5975）。 */
  const rawLogCount = useLogPanel((state) => state.logs.length);
  const droppedTotal = useLogPanel((state) => state.droppedTotal);
  /* 「用户有没有主动要求回到最新」的生成号：它一变，贴底就升级为「一路追到
   * 最新」（见 log-store 的 followResetAt）。视图不自己去猜这件事，否则
   * store 与视图会各存一份贴底状态，出现「面板说不自动滚动、却仍在滚」。 */
  const followResetAt = useLogPanel((state) => state.followResetAt);
  const setFilter = useLogPanel((state) => state.setFilter);
  const setOrigin = useLogPanel((state) => state.setOrigin);
  const setSearch = useLogPanel((state) => state.setSearch);
  const setPage = useLogPanel((state) => state.setPage);
  const setFollowBottom = useLogPanel((state) => state.setFollowBottom);
  const storeJumpToLatest = useLogPanel((state) => state.jumpToLatest);
  const setIsOpen = useLogPanel((state) => state.setIsOpen);
  const clear = useLogPanel((state) => state.clear);
  const copyAllRaw = useLogPanel((state) => state.copyAll);
  const download = useLogPanel((state) => state.download);

  /* 「复制 / 下载」两枚工具按钮的成败反馈（规范 16 §16.2.4.43）：此前这一段
   * 完全没有出口 —— `copyAll` 把剪贴板结果吞掉，按钮上也没有任何状态，于是
   * 「复制失败」在这块界面上不可见（用户以为拿到了，贴出来是空的）。
   * 成功亮一下（`useFlashState`）、失败原地换文案并说清怎么自救。 */
  const copyOutcome = useFlashState(1500);
  const [copyFailed, setCopyFailed] = useState(false);
  const copyAll = useCopyFeedback({
    onSuccess: () => {
      setCopyFailed(false);
      copyOutcome.flash();
    },
    onFailure: () => {
      setCopyFailed(true);
    },
  });

  /* 「复制全部」的文本要到点击那一刻才从 store 取（当前筛选 × 所有页），
   * 所以走出口的**现算**形态。 */
  const copyAllAction = useCallback(() => {
    copyAll(() => copyAllRaw());
  }, [copyAll, copyAllRaw]);

  const bodyRef = useRef<HTMLDivElement>(null);
  /* 滚动视口**元素本身**进 state：量测 effect 必须等它真的挂上。改用 `ui/dialog` 后
   * 内容经 Portal 晚一个提交挂载，只按 `[isOpen]` 触发会让唯一一次量测算在 ref 为 null 时，
   * 之后不再重测，虚拟化静默退化成整页渲染。依赖「元素出现」而非「面板开了」。 */
  /* 视口量测收在 `~/components/ui/use-element-box`（规范 16 §16.2.4.41）。
   * ⚠️ 量测必须晚于元素挂载：改 `ui/dialog` 后内容经 Portal 晚一个提交；按 `[isOpen]` 触发
   * 会让量测落在 ref 为 null 时且不再重测，虚拟化静默退化成整页渲染——回调 ref 以「元素出现」为触发点。 */
  const [bodyBoxRef, bodyBox] = useElementBox();
  /* 贴底基线（= 用户已看过的最新一条在页面里的序号）：贴底时只滚到这里，新日志在
   * 下面累积，不再每两秒整体上移（「刚选中就被刷新冲掉」，ISSUE #262 复审）。
   * 「打开面板 / 滚回底部 / 换页」时重取；点「回到最新」后 followResetAt 变化，升级为追最新。 */
  const [wrap, setWrap] = useState(true);
  /* comfy-cli 原始输出行的展开集合：状态走唯一出口 `useExpansionSet`
   * （规范 16 §16.2.4.17），高度由 `log-virtual` 按 **id** 给常量（展开态
   * `LOG_ROW_EXPANDED`、折叠态强制单行）。状态挂面板而不是行内，行滚出窗口
   * 卸载后回来仍是同一行、同一展开态。 */
  const expansion = useExpansionSet();
  /* 显示偏好（ISSUE #4567）：行密度（间隔大小）与精简列（隐藏时刻/级别/来源）。
   * 跨会话记忆在 `log-display-prefs`（localStorage），多实例共享同一份真相。 */
  const displayPrefs = useLogDisplayPrefs();
  /* 日志分类开关的持久化值在挂载后恢复（ISSUE #5011）：store 创建期不读
   * localStorage，否则「设置 → 日志」改过开关的用户会撞水合不匹配。本面板
   * 全局常驻，由它挂载时触发一次恢复。 */
  const hydrateCategories = useLogCategoryStore((state) => state.hydrate);
  useEffect(() => {
    hydrateCategories();
  }, [hydrateCategories]);
  /* 完整列（时刻 / 级别 / 来源）或精简正文：精简档下行首类别前缀一并隐藏（ISSUE #4717）。 */
  const showDetails = displayPrefs.columns === "full";
  /* 直接取 `toggle` 交给行：它的引用稳定（`useExpansionSet` 内 `useCallback([])`），
   * 因此 `LogRow` 的 memo 不会被每次展开 / 收起破坏。 */
  /* 加宽档与它的记忆收在 `~/components/ui/wide-panel`（规范 16 §16.2.4.18）：
   * 此前三个日志面板各写一份 `useState`，且**都没有持久化** ——
   * 用户加宽后关掉再打开又回到窄档。 */
  const panel = useWidePanel("app-log", PANEL_WIDTH);

  /* ── 虚拟窗口（ISSUE #609 八审：「切到 1000+ 的页签有明显卡顿」）：满页 2000 行一次性
   * 挂进 DOM 约 1.5 万节点，布局成本即卡顿；规范 02 §2.6 要求大列表虚拟滚动。
   * `viewport` / `scrollTop` / 行位置表驱动的是「怎么算」；`scrollTop` 必须进 state——
   * 窗口区间是渲染结果，放 ref 会「滚动 → 不重渲染 → 内容不更新」。 */
  /* 视口尺寸（高度 + 可视宽度）由 `useElementBox` 给；这里只保留派生的
   * 便捷视图，未量到时保持与收口前一致的 0（下面的窗口逻辑据此走整页渲染）。 */
  const viewport = {
    height: bodyBox?.clientHeight ?? 0,
    width: bodyBox?.clientWidth ?? 0,
  };
  const [scrollTop, setScrollTop] = useState(0);

  /* 关闭时把重活（分页切片 + 整页前缀和 + 折行估高）从数据流上摘掉：
   * 面板不可见却仍随 header.filteredLogs 每 2s 重算一次 2000 行是不必要的 CPU 税。
   * viewLogs 引用恒定（空数组常量），下面几个 memo 因此在关闭态整体短路。 */
  const viewLogs = isOpen ? filteredLogs : NO_LOG_ENTRIES;

  /* 分页在**过滤后的时间线**上做（时间倒序，第 1 页最新）。页码越界时钳回，
   * 并把 store 里的 page 一并归位，避免「看着第 1 页、state 里却是第 9 页」。 */
  const {
    entries: rawPageLogs,
    page: safePage,
    totalPages,
  } = useMemo(() => selectPageLogs(viewLogs, page, pageSize), [viewLogs, page, pageSize]);

  /* 第 1 页用**锚定**窗口（store 的 anchorId）：不锚定时窗口每来一条新日志就前移一格，
   * 首行节点被卸载、用户刚框住的选区当场消失（「刚选择就刷新把我的选择弄没了」）。
   * 锚定后窗口原地不动，新行列在其后；「后面还有多少条新的」由 `truncatedFromEnd` 给出。 */
  const anchored = useMemo(
    () => (safePage === 1 ? selectFirstPageWindow(viewLogs, anchorId, pageSize) : null),
    [safePage, viewLogs, anchorId, pageSize],
  );
  const visibleLogs = anchored ? anchored.entries : rawPageLogs;
  /* 当前窗口之后还有多少条更新的日志（锚定窗口直接给出；历史页则按页码算）。 */
  const unseenAfterView = anchored
    ? anchored.truncatedFromEnd
    : countAfterPage(viewLogs.length, safePage, pageSize);

  /* 连续重复行折叠只影响显示（见 log-store 的 dedupeRepeats），不改时间线。 */
  const pageLogs = useMemo(() => dedupeRepeats(visibleLogs), [visibleLogs]);

  /* ── 行位置表 + 视口窗口（纯派生，沉在 useVirtualWindow）─────────────
   * 位置表按**整页**算（单调前缀和）：`start[i]` 必须对得上前面所有行高之和，
   * 否则 `translateY` 与滚动条会各说各话。2000 行的乘法远低于一帧预算。
   * `viewport.width` 为 0（首帧未量到 / jsdom 不做布局）时 `layoutRows` 只按
   * 显式换行估高——宁可少估，也不瞎估。 */
  const { rows, scrollHeight, rowWindow, measureRow } = useVirtualWindow({
    pageLogs,
    wrap,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    scrollTop,
    expansionMap: expansion.map,
    density: displayPrefs.density,
    fontSize: displayPrefs.fontSize,
    stripPrefixes: !showDetails,
  });

  useEffect(() => {
    if (page !== safePage) {
      setPage(safePage);
    }
  }, [page, safePage, setPage]);

  /* 换页时把滚动位置收回头部并同步 `scrollTop`：虚拟化后「渲染哪一段」由 `scrollTop`
   * 算出，停在上一页纵深（如第 2 页 30000px 翻到只有 8 行的第 3 页）会让窗口滑到末尾，
   * 用户看到「翻页后内容跑到一半、顶部空着」。`safePage` 是钳过边界的真实页码。 */
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) {
      return;
    }
    el.scrollTop = 0;
    setScrollTop(0);
  }, [safePage]);

  /* 视口尺寸（滚动视口高度 + 可供正文使用的宽度）：高度决定渲染几行，宽度决定软换行
   * 估几行（见 log-virtual `countLines`）。两者都须重量（加宽按钮 / 窗口缩放 / 滚动条出现）。
   * 用 ResizeObserver 而非 window resize；观测不到（jsdom）时恒为 0，窗口逻辑走整页渲染。 */

  /* 贴底只追到「基线」——沉在 use-log-panel-pin（ISSUE #262 复审）。
   * refs（基线 / 上次落位 / 上次写入的 scrollTop）随 hook 走。 */
  const { onScroll } = useLogPanelPin({
    isOpen,
    autoScroll,
    safePage,
    followResetAt,
    revision,
    visibleLogs,
    rows,
    bodyRef,
    setScrollTop,
    setFollowBottom,
  });
  const shouldPin = selectShouldPinToLatest(safePage, autoScroll);
  const newLogCount = useLogPanel(
    useCallback(
      (state: LogPanelState) =>
        selectNewLogCount({
          unseenAfterView,
          baselineAfterView: viewBaselineAfter,
          page: state.page,
          autoScroll,
        }),
      [autoScroll, unseenAfterView, viewBaselineAfter],
    ),
  );

  const jumpToLatest = () => {
    storeJumpToLatest();
    setPage(1);
  };

  const total = filteredLogs.length;
  /* 「现在复制/下载的是哪一类」——与页脚的筛选摘要同口径，导出前一眼可见。 */
  const scopeLabel = [
    ORIGIN_TEXT[origin],
    FILTER_LABELS.find((item) => item.value === filter)?.label ?? "全部",
    search.trim() ? `搜索「${search.trim()}」` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const isFilteredEmpty = total === 0 && rawLogCount > 0;
  const emptyDescription =
    total === 0
      ? rawLogCount === 0
        ? "当前还没有采集到应用日志。去 ComfyUI 页跑一条任务，或启动一次服务后再回来。"
        : `当前范围：${scopeLabel}。换来源 / 级别或清空搜索再试。`
      : undefined;

  const clearFilters = () => {
    setFilter("all");
    setOrigin("all");
    setSearch("");
  };
  if (!isOpen) {
    return null;
  }

  /* 关闭语义（Esc / 点遮罩 / 焦点锁与归还）交给 `ui/dialog`：此前这里**既没接
     Esc、也没有遮罩点击关闭** —— 面板只能靠外壳的开关按钮关掉。层级仍由刻度表
     给出（`ui/dialog` 的遮罩取 `Z.modal`），面板内的弹层继续取 `Z.popup`
     （§16.2.5 的 `popup > modal` 判据不变）。 */
  return (
    /* 非模态：base-ui 的模态弹窗会把 portal 以外的整页设 inert/aria-hidden，令窗口标题行
     * 里的「应用页签」tablist 在面板打开时从无障碍树消失（ISSUE #310 的 e2e 断言页签在
     * 面板打开时仍可见可点，仅靠 z-index 只保住了鼠标命中、没保住 a11y 可见）。日志面板
     * 本就是「开着还能继续用页签」的非阻塞工具窗，用非模态正好。关闭路径不变（Esc +
     * onOpenChange + Ctrl+Shift+L + 关闭按钮）。 */
    <Dialog
      modal={false}
      onOpenChange={(next) => {
        if (!next) {
          setIsOpen(false);
        }
      }}
      open
    >
      <DialogContent
        aria-label="应用日志"
        className="bg-transparent p-0 ring-0"
        popupClassName={panel.widthClass}
        showCloseButton={false}
      >
        {/* 宽度只由弹窗外壳给一次（`popupClassName`）：内层面板若再带宽度类，会比被基类
            `max-w-[calc(100%-2rem)]` 封顶的外壳宽出 16px、在 LTR 下向右溢出——加宽后
            右侧留白被吃掉而左侧照旧（ISSUE #4709）。面板作为外壳唯一的 grid 子项，
            自动撑满外壳的实际宽度。 */}
        <div className="border-border-strong bg-panel flex h-[85vh] flex-col overflow-hidden rounded-2xl border shadow-2xl shadow-black/25 dark:shadow-black/60">
          <LogPanelHeader
            clear={clear}
            columns={displayPrefs.columns}
            copyAllAction={copyAllAction}
            copyDone={copyOutcome.on}
            copyFailed={copyFailed}
            countsByOrigin={countsByOrigin}
            density={displayPrefs.density}
            download={download}
            fontSize={displayPrefs.fontSize}
            onColumnsChange={setLogColumns}
            onDensityChange={setLogDensity}
            onFontSizeChange={setLogFontSize}
            origin={origin}
            originCounts={originCounts}
            panel={panel}
            scopeLabel={scopeLabel}
            setIsOpen={setIsOpen}
            setOrigin={setOrigin}
            setWrap={setWrap}
            total={total}
            wrap={wrap}
          />
          {/* Body */}
          <div
            className="custom-scrollbar bg-canvas-deep/60 flex-1 overflow-y-auto"
            onScroll={onScroll}
            ref={(el) => {
              bodyRef.current = el;
              bodyBoxRef(el);
              /* 量到之后把「滚动位置」一并同步一次：`useElementBox` 的观察者
               * 回调里 `scrollTop` 可能已经变了（面板加宽会让换行数变化、
               * 进而改变滚动范围），而出口只管盒子、不管滚动。这里在**回调
               * ref**（外部系统通知）里同步，而不是在 effect 体里 setState。 */
              setScrollTop(el?.scrollTop ?? 0);
            }}
          >
            {pageLogs.length === 0 ? (
              <LogEmptyState
                description={emptyDescription}
                isFilteredEmpty={isFilteredEmpty}
                onClearFilters={clearFilters}
                onOpenComfyui={() => {
                  emitAppEvent("workspace:navigate", { view: "comfyui" });
                  setIsOpen(false);
                }}
                rawLogCount={rawLogCount}
                total={total}
              />
            ) : (
              /* 虚拟窗口：外层撑出**估算总高**（滚动条长度与真实内容一致），
               内层 `translateY` 到当前窗口的起点——只挂视口内的行。 */
              <div className="relative w-full" style={{ height: `${scrollHeight}px` }}>
                <div
                  className="absolute top-0 left-0 w-full"
                  style={{
                    transform: `translateY(${rows[rowWindow.start]?.start ?? 0}px)`,
                  }}
                >
                  {/* `data-log-index`：这一行在**整页**里的绝对序号（不是它在
                    当前窗口里的第几个）。它同时是测试量「渲染了哪一段」的落点
                    （e2e 与 jsdom 单测都按它断言窗口位置），因此序号口径必须是
                    页内绝对的——窗口一变，同一个序号还得指着同一行。 */}
                  {rowWindow.entries.map((entry, offset) => {
                    const index = rowWindow.start + offset;
                    return (
                      <div
                        data-log-index={index}
                        key={entry.id}
                        ref={measureRow}
                        /* 行盒 minHeight = 位置表的高度：实测前它是下限（多行内容撑得开，
                         * 不与后一行重叠，ISSUE #4618）；实测回填后它就是实际高度——估高
                         * 偏保守多出的那一行空白随之收掉（ISSUE #4715）。行自身不再写死
                         * height，按内容自然高度渲染（实测的正是这个自然高度）。 */
                        style={{
                          minHeight: `${rows[index]?.size ?? rowHeightFor(displayPrefs.density, displayPrefs.fontSize)}px`,
                        }}
                      >
                        <LogRow
                          density={displayPrefs.density}
                          entry={entry}
                          expanded={expansion.isExpanded(entry.id)}
                          fontSize={displayPrefs.fontSize}
                          keyword={search}
                          onToggleExpand={expansion.toggle}
                          showDetails={showDetails}
                          wrap={wrap}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
          {/* Footer：分页 + 「回到最新」出口。
            时间线有内存上限（LOG_STORE_MAX=5000）：更旧的会被折叠，droppedTotal
            累计并在下方提示「更早 N 条已折叠」，完整历史仍在磁盘日志文件里。
            同时显示多少条由每页 ≤ LOG_PAGE_SIZE 兜住。 */}
          <LogPanelFooter
            bootId={bootId}
            droppedTotal={droppedTotal}
            filter={filter}
            jumpToLatest={jumpToLatest}
            newLogCount={newLogCount}
            origin={origin}
            pageSize={pageSize}
            safePage={safePage}
            search={search}
            setFilter={setFilter}
            setOrigin={setOrigin}
            setPage={setPage}
            setSearch={setSearch}
            shouldPin={shouldPin}
            total={total}
            totalAll={counts.all}
            totalPages={totalPages}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
};
