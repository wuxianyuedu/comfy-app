"use client";

import { useEffect, useRef, useState } from "react";
import { useElementBox } from "~/components/ui/use-element-box";
import { useExpansionSet } from "~/components/ui/expansion-set";
import { useWidePanel } from "~/components/ui/wide-panel";
import { modalWidth } from "~/components/ui/dialog-width";
import { useLogPanel } from "./LogProvider";
import { useLogCategoryStore } from "./log-category-store";
import { useLogDisplayPrefs } from "./log-display-prefs";
import { useLogPanelCopyActions } from "./use-log-panel-copy";

/* 面板的宽度档：默认 6xl —— 行是「时刻 + 级别 + 正文 + 来源」四列，比执行日志
 * 多一列，默认就该更宽；加宽档统一贴视线两边。宽度写 `w-*` 而不是 `max-w-*`
 * 的理由见 `~/components/ui/dialog-width` 的文件头（同族的两个 max-w 谁赢由
 * Tailwind 输出顺序决定，加宽按钮因此一直没生效）。 */
const PANEL_WIDTH = modalWidth("w-6xl");

/**
 * 日志面板的 store 接线与本地 UI 状态（显隐、展开集合、显示偏好、加宽档、
 * 视口量测、复制反馈）。分页与虚拟窗口在 `use-log-panel-page`。
 */
export function useLogPanelState() {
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
  const revision = useLogPanel((state) => state.revision);
  const rawLogCount = useLogPanel((state) => state.logs.length);
  const droppedTotal = useLogPanel((state) => state.droppedTotal);
  const followResetAt = useLogPanel((state) => state.followResetAt);
  const setFilter = useLogPanel((state) => state.setFilter);
  const setOrigin = useLogPanel((state) => state.setOrigin);
  const setSearch = useLogPanel((state) => state.setSearch);
  const setPage = useLogPanel((state) => state.setPage);
  const setFollowBottom = useLogPanel((state) => state.setFollowBottom);
  const storeJumpToLatest = useLogPanel((state) => state.jumpToLatest);
  const setIsOpen = useLogPanel((state) => state.setIsOpen);
  const clear = useLogPanel((state) => state.clear);
  const download = useLogPanel((state) => state.download);

  const bodyRef = useRef<HTMLDivElement>(null);
  /* 量测必须晚于元素挂载：改 `ui/dialog` 后内容经 Portal 晚一个提交；按
   * `[isOpen]` 触发会让量测落在 ref 为 null 时且不再重测，虚拟化静默退化成
   * 整页渲染——回调 ref 以「元素出现」为触发点。 */
  const [bodyBoxRef, bodyBox] = useElementBox();
  const [wrap, setWrap] = useState(true);
  const expansion = useExpansionSet();
  const displayPrefs = useLogDisplayPrefs();
  /* 日志分类开关的持久化值在挂载后恢复：store 创建期不读 localStorage，
   * 否则改过开关的用户会撞水合不匹配。本面板全局常驻，由它触发一次恢复。 */
  const hydrateCategories = useLogCategoryStore((state) => state.hydrate);
  useEffect(() => {
    hydrateCategories();
  }, [hydrateCategories]);
  const showDetails = displayPrefs.columns === "full";
  const panel = useWidePanel("app-log", PANEL_WIDTH);
  const copy = useLogPanelCopyActions();

  return {
    anchorId,
    autoScroll,
    bodyBox,
    bodyBoxRef,
    bodyRef,
    bootId,
    clear,
    copy,
    counts,
    countsByOrigin,
    displayPrefs,
    download,
    droppedTotal,
    expansion,
    filter,
    filteredLogs,
    followResetAt,
    isOpen,
    origin,
    page,
    pageSize,
    panel,
    rawLogCount,
    revision,
    search,
    setFilter,
    setFollowBottom,
    setIsOpen,
    setOrigin,
    setPage,
    setSearch,
    setWrap,
    showDetails,
    storeJumpToLatest,
    viewBaselineAfter,
    wrap,
  };
}
