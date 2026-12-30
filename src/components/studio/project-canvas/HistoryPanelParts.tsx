"use client";

/** 画布历史面板的纯展示分区：头部、作用域页签、类型筛选、错误条、内容区与
 *  网格 / 列表条目。只吃 props 与回调，取数与状态仍留在 `useHistoryPanel`。 */

import { Download, Image as ImageIcon, Music, Plus, RefreshCw, Video, X } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Skeleton } from "~/components/ui/skeleton";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { SelectChip } from "~/components/ui/select-chip";
import { TruncatedText } from "~/components/ui/truncated-text";
import { DisplayDensityToggle } from "~/components/ui/display-density-toggle";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { mediaDragSourceProps } from "~/components/ui/media-drag-source";
import {
  FILTER_TABS,
  KIND_STYLE,
  STATUS_PILL,
  isDraggableCover,
  timeAgo,
  titleOf,
  type DisplayMode,
  type HistoryFilter,
  type HistoryScope,
  type HistoryTaskRow,
  type TaskMediaType,
} from "~/lib/project-canvas/history-panel-types";

/** 作用域白名单：`Tabs` 的 `onValueChange` 给的是 `string`，收窄回联合类型。 */
const HISTORY_SCOPE_VALUES: ReadonlyArray<string> = ["project", "all"];

function isHistoryScope(value: unknown): value is HistoryScope {
  return typeof value === "string" && HISTORY_SCOPE_VALUES.includes(value);
}

const KindIcon = ({ kind }: { kind: TaskMediaType }) => {
  if (kind === "video") {
    return <Video size={16} />;
  }
  if (kind === "audio") {
    return <Music size={16} />;
  }
  return <ImageIcon size={16} />;
};

export type HistoryUseTask = { cover: string; id: string; mediaType: TaskMediaType };

export const HistoryPanelHeader = ({
  activeCount,
  display,
  onClose,
  onDisplayChange,
  onRefresh,
}: {
  activeCount: number;
  display: DisplayMode;
  onClose: () => void;
  onDisplayChange: (display: DisplayMode) => void;
  onRefresh: () => void;
}) => {
  return (
    <div className="border-border-strong flex items-center gap-2 border-b px-4 py-3">
      <h2 className="text-ink-bright flex-1 text-sm font-semibold">历史记录</h2>
      {activeCount > 0 && (
        <Badge size="pill-sm" tone="primary">
          {activeCount} 进行中
        </Badge>
      )}
      <Hint accessibleName label="刷新">
        <Button
          className="text-ink-muted hover:bg-subtle hover:text-ink-soft rounded-md"
          onClick={onRefresh}
          size="icon-xs"
          variant="ghost"
        >
          <RefreshCw data-icon="inline-start" size={13} />
        </Button>
      </Hint>
      {/* 显示密度切换 —— 三处逐字相同的孪生对已收口到基元。 */}
      <DisplayDensityToggle onChange={onDisplayChange} value={display} />
      <Hint accessibleName label="关闭">
        <Button
          className="text-ink-muted hover:bg-subtle hover:text-ink-soft rounded-md"
          onClick={onClose}
          size="icon-xs"
          variant="ghost"
        >
          <X data-icon="inline-start" size={14} />
        </Button>
      </Hint>
    </div>
  );
};

export const HistoryPanelScopeTabs = ({
  scope,
  onScopeChange,
}: {
  onScopeChange: (scope: HistoryScope) => void;
  scope: HistoryScope;
}) => {
  return (
    /* 作用域切换（仅在有项目时出现）：原手搓下划线页签未选中档没有 border-b-2，
     *  整枚矮 2px，切来切去基线上下跳。改用 ui/tabs `line` 档（全库实现，
     *  选中态由 data-active 驱动字色 / 下划线）。 */
    <Tabs
      className="gap-0"
      onValueChange={(value) => {
        if (isHistoryScope(value)) {
          onScopeChange(value);
        }
      }}
      value={scope}
    >
      <TabsList
        className="border-border-strong line-tab-list w-full justify-start gap-4 rounded-none border-b px-4 pt-2"
        variant="line"
      >
        {[
          {
            /* SAFETY: 类型断言已复核 */
            id: "project" as HistoryScope,
            label: "本项目",
          },
          {
            /* SAFETY: 类型断言已复核 */
            id: "all" as HistoryScope,
            label: "全部",
          },
        ].map((scopeItem) => (
          <TabsTrigger
            className="line-tab-trigger-on-rule flex-none rounded-none px-0 pb-2.5 text-sm font-medium"
            key={scopeItem.id}
            value={scopeItem.id}
          >
            {scopeItem.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
};

export const HistoryPanelFilterBar = ({
  filter,
  onFilterChange,
}: {
  filter: HistoryFilter;
  onFilterChange: (filter: HistoryFilter) => void;
}) => {
  return (
    /* 类型筛选（pill）：原手搓按钮选中档未钉字重 / 悬停，改走 ui/select-chip
     *  （「一排里选一个」的全库实现），语义为 radiogroup + radio。 */
    <div aria-label="按类型筛选生成记录" className="flex gap-1.5 px-4 py-3" role="radiogroup">
      {FILTER_TABS.map((filterTab) => (
        <SelectChip
          key={filterTab.id}
          onClick={() => {
            onFilterChange(filterTab.id);
          }}
          selected={filter === filterTab.id}
        >
          {filterTab.label}
        </SelectChip>
      ))}
    </div>
  );
};

export const HistoryPanelErrorBanner = ({
  error,
  onRetry,
}: {
  error: string;
  onRetry: () => void;
}) => {
  return (
    <div className="border-destructive/30 bg-destructive/10 mx-4 mb-2 flex items-start gap-2 rounded-lg border px-3 py-2">
      <span className="text-destructive text-2xs min-w-0 flex-1 wrap-break-word">{error}</span>
      <Button
        className="text-destructive text-2xs shrink-0 underline hover:bg-transparent"
        onClick={onRetry}
        size="xs"
        variant="ghost"
      >
        重试
      </Button>
    </div>
  );
};

const HistoryGridCard = ({
  onUse,
  task,
}: {
  onUse?: ((task: HistoryUseTask) => void) | undefined;
  task: HistoryTaskRow;
}) => {
  const pill = STATUS_PILL[task.status];
  /* `task.cover` 收成局部变量：闭包（onClick）里 TS 不再保留外层
   * `task.cover && …` 的收窄，在原地补 `!` 等于把「上面判过」这件事写成注释。 */
  const cover = task.cover;
  return (
    <div
      {...mediaDragSourceProps({
        url: task.cover,
        kind: task.mediaType,
        canDrag: isDraggableCover(task),
        className:
          "group border-border-strong bg-subtle relative overflow-hidden rounded-lg border",
      })}
    >
      <div className="bg-canvas-deep flex aspect-square items-center justify-center overflow-hidden">
        {task.cover !== null && task.cover !== "" ? (
          <MediaThumbnail
            alt={titleOf(task)}
            className="h-full w-full object-cover"
            src={task.cover}
          />
        ) : (
          <div
            className={`flex size-12 items-center justify-center rounded-lg ${KIND_STYLE[task.mediaType]}`}
          >
            <KindIcon kind={task.mediaType} />
          </div>
        )}
      </div>
      {pill && (
        <span className={`text-4xs absolute top-1.5 left-1.5 rounded px-1.5 py-0.5 ${pill.cls}`}>
          {pill.label}
        </span>
      )}
      <p className="text-ink-soft text-2xs px-2 py-1.5">
        <TruncatedText className="block truncate">{titleOf(task)}</TruncatedText>
      </p>
      {onUse && cover !== null && cover !== "" && (
        <Hint accessibleName label="加入画布">
          <Button
            className="pointer-events-none absolute top-1 right-1 flex rounded bg-black/70 text-white/90 opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 hover:bg-black/80 hover:text-white focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100"
            onClick={() => {
              onUse({
                id: task.id,
                cover,
                mediaType: task.mediaType,
              });
            }}
            size="icon-xs"
            variant="ghost"
          >
            <Plus data-icon="inline-start" size={12} strokeWidth={2.5} />
          </Button>
        </Hint>
      )}
    </div>
  );
};

const HistoryListRow = ({
  onUse,
  task,
}: {
  onUse?: ((task: HistoryUseTask) => void) | undefined;
  task: HistoryTaskRow;
}) => {
  const pill = STATUS_PILL[task.status];
  /* 同网格卡片：闭包里不保留外层收窄，先收成局部变量。 */
  const cover = task.cover;
  return (
    <div
      {...mediaDragSourceProps({
        url: task.cover,
        kind: task.mediaType,
        canDrag: isDraggableCover(task),
        className:
          "hover:bg-subtle group flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors",
      })}
    >
      {/* 缩略图 / 类型占位 */}
      {task.cover !== null && task.cover !== "" ? (
        <div className="bg-canvas-deep size-10 shrink-0 overflow-hidden rounded-md">
          <MediaThumbnail
            alt={titleOf(task)}
            className="h-full w-full object-cover"
            src={task.cover}
          />
        </div>
      ) : (
        <div
          className={`flex size-10 shrink-0 items-center justify-center rounded-md ${KIND_STYLE[task.mediaType]}`}
        >
          <KindIcon kind={task.mediaType} />
        </div>
      )}

      <div className="min-w-0 flex-1">
        <p className="text-ink-bright text-sm">
          <TruncatedText className="block truncate">{titleOf(task)}</TruncatedText>
        </p>
        <div className="mt-0.5 flex items-center gap-1.5">
          <span className="text-ink-fainter text-2xs">{timeAgo(task.createdAt)}</span>
          {pill && (
            <span className={`text-4xs rounded px-1.5 py-0.5 ${pill.cls}`}>{pill.label}</span>
          )}
          {(task.status === "FAILED" || task.status === "TIMEOUT") &&
            task.error !== null &&
            task.error !== "" && (
              <Hint label={task.error}>
                <span className="text-destructive/80 text-3xs min-w-0 truncate">{task.error}</span>
              </Hint>
            )}
        </div>
      </div>

      <div className="pointer-events-none flex shrink-0 items-center gap-1 pr-1 opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100">
        {onUse && cover !== null && cover !== "" && (
          <Hint accessibleName label="加入画布">
            <Button
              className="text-ink-muted hover:bg-subtle hover:text-ink-bright rounded-md"
              onClick={() => {
                onUse({
                  id: task.id,
                  cover,
                  mediaType: task.mediaType,
                });
              }}
              size="icon-sm"
              variant="ghost"
            >
              <Plus data-icon="inline-start" size={13} strokeWidth={2.5} />
            </Button>
          </Hint>
        )}
        {task.cover !== null && task.cover !== "" && (
          <Hint label="下载">
            <a
              className="text-ink-muted hover:bg-subtle hover:text-ink-bright flex size-7 items-center justify-center rounded-md transition-colors"
              download
              draggable={false}
              href={task.cover}
            >
              <Download size={13} />
            </a>
          </Hint>
        )}
      </div>
    </div>
  );
};

export const HistoryPanelContent = ({
  display,
  globalCount,
  loading,
  onScopeChange,
  onUse,
  scope,
  tasks,
}: {
  display: DisplayMode;
  globalCount: number | null;
  loading: boolean;
  onScopeChange: (scope: HistoryScope) => void;
  onUse?: ((task: HistoryUseTask) => void) | undefined;
  scope: HistoryScope;
  tasks: Array<HistoryTaskRow>;
}) => {
  if (loading) {
    return (
      <div className="flex-col gap-1 px-2 pt-1">
        {Array.from({ length: 5 }).map((_, i) => (
          <div className="flex items-center gap-3 py-2" key={`skeleton-${i}`}>
            <Skeleton className="bg-subtle size-10 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className="bg-subtle h-3 w-3/4 rounded" />
              <Skeleton className="bg-subtle h-2 w-1/3 rounded" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (tasks.length === 0) {
    return (
      <div className="px-4 py-12 text-center">
        <p className="text-ink-fainter text-xs">
          {scope === "project" ? "本项目还没有生成记录" : "暂无历史记录"}
        </p>
        {scope === "project" && globalCount !== null && globalCount > 0 && (
          <Button
            className="border-border-strong text-ink-soft hover:bg-subtle hover:text-ink-bright text-2xs mt-3 h-auto rounded-lg px-3 py-1.5"
            onClick={() => {
              onScopeChange("all");
            }}
            variant="outline"
          >
            查看全部记录
          </Button>
        )}
      </div>
    );
  }
  if (display === "grid") {
    return (
      /* 网格视图 */
      <div className="grid grid-cols-2 gap-2 px-1 pt-1">
        {tasks.map((task) => (
          <HistoryGridCard key={task.id} onUse={onUse} task={task} />
        ))}
      </div>
    );
  }
  return (
    /* 列表视图 */
    <div className="flex flex-col gap-0.5">
      {tasks.map((task) => (
        <HistoryListRow key={task.id} onUse={onUse} task={task} />
      ))}
    </div>
  );
};
