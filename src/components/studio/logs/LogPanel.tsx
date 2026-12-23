"use client";

import { emitAppEvent } from "~/lib/app-events";
import { useCallback } from "react";
import { selectNewLogCount, selectShouldPinToLatest, type LogPanelState } from "./log-store";
import { useLogPanel } from "./LogProvider";
import { FILTER_LABELS } from "./LogFilterBar";
import { ORIGIN_TEXT } from "./LogPanelOriginSelect";
import { useLogPanelPin } from "./use-log-panel-pin";
import { LogPanelHeader } from "./LogPanelHeader";
import { LogPanelFooter } from "./LogPanelFooter";
import { LogPanelBody } from "./LogPanelBody";
import { useLogPanelPage } from "./use-log-panel-page";
import { useLogPanelState } from "./use-log-panel-state";
import { setLogDensity, setLogFontSize, setLogColumns } from "./log-display-prefs";
import { Dialog, DialogContent } from "~/components/ui/dialog";

export const LogPanel = () => {
  const state = useLogPanelState();
  const page = useLogPanelPage({
    anchorId: state.anchorId,
    bodyRef: state.bodyRef,
    density: state.displayPrefs.density,
    expansionMap: state.expansion.map,
    filteredLogs: state.filteredLogs,
    fontSize: state.displayPrefs.fontSize,
    isOpen: state.isOpen,
    page: state.page,
    pageSize: state.pageSize,
    setPage: state.setPage,
    showDetails: state.showDetails,
    viewportHeight: state.bodyBox?.clientHeight ?? 0,
    viewportWidth: state.bodyBox?.clientWidth ?? 0,
    wrap: state.wrap,
  });
  /* 贴底只追到「基线」——沉在 use-log-panel-pin。refs（基线 / 上次落位 /
   * 上次写入的 scrollTop）随 hook 走。 */
  const { onScroll } = useLogPanelPin({
    isOpen: state.isOpen,
    autoScroll: state.autoScroll,
    safePage: page.safePage,
    followResetAt: state.followResetAt,
    revision: state.revision,
    visibleLogs: page.visibleLogs,
    rows: page.rows,
    bodyRef: state.bodyRef,
    setScrollTop: page.setScrollTop,
    setFollowBottom: state.setFollowBottom,
  });
  const shouldPin = selectShouldPinToLatest(page.safePage, state.autoScroll);
  const newLogCount = useLogPanel(
    useCallback(
      (s: LogPanelState) =>
        selectNewLogCount({
          unseenAfterView: page.unseenAfterView,
          baselineAfterView: state.viewBaselineAfter,
          page: s.page,
          autoScroll: state.autoScroll,
        }),
      [state.autoScroll, page.unseenAfterView, state.viewBaselineAfter],
    ),
  );

  const jumpToLatest = () => {
    state.storeJumpToLatest();
    state.setPage(1);
  };

  const total = state.filteredLogs.length;
  const originCounts = state.countsByOrigin[state.origin];
  /* 「现在复制/下载的是哪一类」——与页脚的筛选摘要同口径，导出前一眼可见。 */
  const scopeLabel = [
    ORIGIN_TEXT[state.origin],
    FILTER_LABELS.find((item) => item.value === state.filter)?.label ?? "全部",
    state.search.trim() ? `搜索「${state.search.trim()}」` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const isFilteredEmpty = total === 0 && state.rawLogCount > 0;
  const emptyDescription =
    total === 0
      ? state.rawLogCount === 0
        ? "当前还没有采集到应用日志。去 ComfyUI 页跑一条任务，或启动一次服务后再回来。"
        : `当前范围：${scopeLabel}。换来源 / 级别或清空搜索再试。`
      : undefined;

  const clearFilters = () => {
    state.setFilter("all");
    state.setOrigin("all");
    state.setSearch("");
  };
  if (!state.isOpen) {
    return null;
  }

  /* 关闭语义（Esc / 点遮罩 / 焦点锁与归还）交给 `ui/dialog`：层级仍由刻度表
     给出（`ui/dialog` 的遮罩取 `Z.modal`），面板内的弹层继续取 `Z.popup`。 */
  return (
    /* 非模态：base-ui 的模态弹窗会把 portal 以外的整页设 inert/aria-hidden，令窗口标题行
     * 里的「应用页签」tablist 在面板打开时从无障碍树消失。日志面板本就是「开着还能
     * 继续用页签」的非阻塞工具窗，用非模态正好。关闭路径不变（Esc + onOpenChange +
     * 快捷键 + 关闭按钮）。 */
    <Dialog
      modal={false}
      onOpenChange={(next) => {
        if (!next) {
          state.setIsOpen(false);
        }
      }}
      open
    >
      <DialogContent
        aria-label="应用日志"
        className="bg-transparent p-0 ring-0"
        popupClassName={state.panel.widthClass}
        showCloseButton={false}
      >
        {/* 宽度只由弹窗外壳给一次（`popupClassName`）：内层面板若再带宽度类，会比被基类
            `max-w-[calc(100%-2rem)]` 封顶的外壳宽出 16px、在 LTR 下向右溢出——加宽后
            右侧留白被吃掉而左侧照旧。面板作为外壳唯一的 grid 子项，自动撑满外壳的实际宽度。 */}
        <div className="border-border-strong bg-panel flex h-[85vh] flex-col overflow-hidden rounded-2xl border shadow-2xl shadow-black/25 dark:shadow-black/60">
          <LogPanelHeader
            clear={state.clear}
            columns={state.displayPrefs.columns}
            copyAllAction={state.copy.copyAllAction}
            copyDone={state.copy.copyDone}
            copyFailed={state.copy.copyFailed}
            countsByOrigin={state.countsByOrigin}
            density={state.displayPrefs.density}
            download={state.download}
            fontSize={state.displayPrefs.fontSize}
            onColumnsChange={setLogColumns}
            onDensityChange={setLogDensity}
            onFontSizeChange={setLogFontSize}
            origin={state.origin}
            originCounts={originCounts}
            panel={state.panel}
            scopeLabel={scopeLabel}
            setIsOpen={state.setIsOpen}
            setOrigin={state.setOrigin}
            setWrap={state.setWrap}
            total={total}
            wrap={state.wrap}
          />
          {/* Body */}
          <LogPanelBody
            bodyBoxRef={state.bodyBoxRef}
            bodyRef={state.bodyRef}
            density={state.displayPrefs.density}
            emptyDescription={emptyDescription}
            expansion={state.expansion}
            fontSize={state.displayPrefs.fontSize}
            isFilteredEmpty={isFilteredEmpty}
            measureRow={page.measureRow}
            onClearFilters={clearFilters}
            onOpenComfyui={() => {
              emitAppEvent("workspace:navigate", { view: "comfyui" });
              state.setIsOpen(false);
            }}
            onScroll={onScroll}
            pageLogs={page.pageLogs}
            rawLogCount={state.rawLogCount}
            rows={page.rows}
            rowWindow={page.rowWindow}
            scrollHeight={page.scrollHeight}
            search={state.search}
            setScrollTop={page.setScrollTop}
            showDetails={state.showDetails}
            total={total}
            wrap={state.wrap}
          />
          {/* Footer：分页 + 「回到最新」出口。
            时间线有内存上限（LOG_STORE_MAX=5000）：更旧的会被折叠，droppedTotal
            累计并在下方提示「更早 N 条已折叠」，完整历史仍在磁盘日志文件里。
            同时显示多少条由每页 ≤ LOG_PAGE_SIZE 兜住。 */}
          <LogPanelFooter
            bootId={state.bootId}
            droppedTotal={state.droppedTotal}
            filter={state.filter}
            jumpToLatest={jumpToLatest}
            newLogCount={newLogCount}
            origin={state.origin}
            pageSize={state.pageSize}
            safePage={page.safePage}
            search={state.search}
            setFilter={state.setFilter}
            setOrigin={state.setOrigin}
            setPage={state.setPage}
            setSearch={state.setSearch}
            shouldPin={shouldPin}
            total={total}
            totalAll={state.counts.all}
            totalPages={page.totalPages}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
};
