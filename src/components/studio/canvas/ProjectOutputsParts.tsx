"use client";

import { FolderOpen } from "lucide-react";
import { taskStatusLabel } from "~/lib/task-state";
import { useCallback, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useElementBox } from "~/components/ui/use-element-box";
import { virtualRowOffset } from "~/components/ui/virtual-row-offset";
import { Skeleton } from "~/components/ui/skeleton";
import { Badge } from "~/components/ui/badge";
import { PageHeader } from "~/components/ui/page-header";
import { SelectMenu } from "~/components/ui/select-menu";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { DocumentFrame } from "~/components/studio/shell/ViewContainer";
import { Icon } from "~/components/ui/icon";
import { displayValue, EMPTY_PLACEHOLDER } from "~/lib/display-value";
import { TimeAgo } from "~/components/ui/time-ago";
import { StatusBadge } from "~/components/ui/status-badge";
import { TYPE_CHIP } from "./ProjectOutputsMetadataSheet";
import type { ProjectOutputItem, ProjectOutputImage } from "../hooks/use-project-outputs";

/** 单张产出卡（从 `outputs.map` 里原样提出 —— 虚拟化只改「哪几行在场」，
 * 不改卡本身的任何形态/行为）。 */
export const OutputCard = ({
  output,
  active,
  onSelect,
}: {
  active: boolean;
  onSelect: (id: string) => void;
  output: ProjectOutputItem;
}) => {
  const c = taskCover(output.images);
  const isVideoOut = c?.mediaType === "video";
  return (
    <Button
      className={`group relative h-auto overflow-hidden rounded-2xl border text-left font-normal transition-[border-color,box-shadow] hover:shadow-lg hover:shadow-black/6 dark:shadow-black/30 ${
        active
          ? "border-primary-500/70 ring-primary-500/40 ring-1"
          : "border-border-strong hover:border-ink-fainter"
      } bg-subtle`}
      onClick={() => {
        onSelect(output.id);
      }}
      variant="ghost"
    >
      <div className="bg-canvas-deep relative aspect-square w-full">
        {c ? (
          <MediaThumbnail
            alt=""
            autoPlay
            className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
            loop
            src={c.localPath}
          />
        ) : (
          <div className="text-ink-fainter grid h-full place-items-center text-xs">
            {output.status === "FAILED"
              ? "生成失败"
              : output.status === "TIMEOUT"
                ? "生成超时"
                : "无预览"}
          </div>
        )}

        {isVideoOut && (
          <span className="ring-border-strong bg-primary/90 absolute top-1/2 left-1/2 flex size-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full ring-2">
            <Icon className="text-white" name="play" size={20} />
          </span>
        )}
        {isVideoOut && (
          <span className="text-3xs bg-accent/90 absolute top-2 right-2 rounded-md px-1.5 py-0.5 font-semibold text-white">
            视频
          </span>
        )}
        <StatusBadge
          className="text-2xs absolute top-2 left-2 px-2 py-0.5"
          dot={false}
          label={taskStatusLabel(output.status)}
          status={output.status}
        />
      </div>
      <div className="p-3">
        <p className="text-ink-soft line-clamp-1 text-xs font-medium">
          {TYPE_CHIP[output.type] ?? output.type} ·{displayValue(output.seed)}
        </p>
        <p className="text-ink-fainter text-2xs mt-1">
          <TimeAgo fallback={EMPTY_PLACEHOLDER} value={output.createdAt} />
        </p>
      </div>
    </Button>
  );
};

/**
 * 产出网格的**行级虚拟化**（audit §C.1 F4a / 相关记录）：产出数只增不减、每卡挂媒体缩略图（视频那支还 `autoPlay`），全量 `map` 的首屏挂载成本与 DOM 规模线性上涨，而一屏看得见的只有个位数张。虚拟项 = **一行 2~4 张卡**（多列 grid 不能照抄 ModelLibrary 的单列行虚拟器），列数按 `useElementBox` 的 `ResizeObserver` 宽度推（旧断点 2 / ≥640 3 / ≥1024 4）。
 * 滚动容器不是 window：`closest()` 找到 `DocumentFrame` 的 `[data-document-scroll]` 交给 `useVirtualizer`，`scrollMargin` 用列表相对该锚的 `offsetTop`（锚自带 `position: relative`）；未量测（jsdom 尺寸恒 0）回退全量渲染。
 * 固有取舍：视频缩略图滚出视口即卸载、滚回来重新起播 —— 这正是虚拟化换来的「不挂载」，不在视图层另加缓存绕它（§12.12 / 硬规则 20）。
 */
export const VirtualizedOutputGrid = ({
  loading,
  outputs,
  selectedId,
  onSelect,
}: {
  loading: boolean;
  onSelect: (id: string) => void;
  outputs: Array<ProjectOutputItem>;
  selectedId: string | null;
}) => {
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [boxRef, box] = useElementBox();

  /* 找文档型滚动锚（列表的祖先）。列表挂上后找一次即可 —— 锚不随滚动换。 */
  const setListEl = useCallback(
    (el: HTMLDivElement | null) => {
      listRef.current = el;
      boxRef(el);
      setScrollEl(el?.closest<HTMLElement>("[data-document-scroll]") ?? null);
    },
    [boxRef],
  );

  const width = box?.clientWidth ?? 0;
  const cols = width >= 1024 ? 4 : width >= 640 ? 3 : 2;
  const GAP = 16;
  const gridStyle = {
    display: "grid",
    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
    gap: GAP,
  } as const;
  /* 卡片文字区（p-3 + 两行文本 + 边框）的固定高度预算：卡片本体是
   * aspect-square，行高 = 卡宽 + 这一段 —— 量不出宽度时给个保守初值。 */
  const CARD_TEXT_H = 92;
  const cardW = width > 0 ? (width - GAP * (cols - 1)) / cols : 160;
  const rowH = cardW + CARD_TEXT_H;

  const rows = useMemo(() => {
    const out: Array<{ items: Array<ProjectOutputItem>; start: number }> = [];
    for (let i = 0; i < outputs.length; i += cols) {
      out.push({ start: i, items: outputs.slice(i, i + cols) });
    }
    return out;
  }, [outputs, cols]);

  const scrollMargin = listRef.current?.offsetTop ?? 0;
  // 与 ModelLibrary 同一条误报豁免：virtualizer 的读数只在本组件 render 内消费，
  // 不外传给被 memo 的子组件，不存在该规则担心的「跨组件陈旧 UI」风险。
  // oxlint-disable-next-line react/incompatible-library -- 库返回可变对象且只在渲染期只读，此调用刻意豁免
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollEl,
    estimateSize: () => rowH + GAP,
    overscan: 3,
    gap: GAP,
    scrollMargin,
  });
  /* 量测未就绪（挂载首帧 / ResizeObserver 不可用的 jsdom）⇒ 全量渲染兜底 ——
   * 与 ModelLibrary 的 `measured` 守卫同一条形状：虚拟器在无读数的环境里
   * `getVirtualItems()` 是空的，直接用会把网格渲染成一片空白。 */
  const measured = (scrollEl?.clientHeight ?? 0) > 0 && width > 0;

  /* 加载态与真实网格共用同一份列数与间距：骨架是 aspect-square + 文字区，
   * 载完切到真实卡不再跳版。 */
  if (loading) {
    return (
      <div
        aria-label="加载中"
        data-output-grid-skeleton=""
        ref={setListEl}
        role="status"
        style={gridStyle}
      >
        {Array.from({ length: cols * 2 }).map((_, index) => (
          <div
            className="border-border-strong bg-subtle overflow-hidden rounded-2xl border"
            key={`output-skeleton-${index}`}
          >
            <Skeleton className="aspect-square rounded-none" />
            <div className="p-3">
              <Skeleton className="h-3 w-3/5" />
              <Skeleton className="mt-2 h-2.5 w-2/5" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (!measured) {
    return (
      <div aria-label="项目产出" ref={setListEl} role="list" style={gridStyle}>
        {outputs.map((output) => (
          <OutputCard
            active={selectedId === output.id}
            key={output.id}
            onSelect={onSelect}
            output={output}
          />
        ))}
      </div>
    );
  }

  return (
    <div
      aria-label="项目产出"
      ref={setListEl}
      role="list"
      style={{
        position: "relative",
        height: virtualizer.getTotalSize(),
        width: "100%",
      }}
    >
      {virtualizer.getVirtualItems().map((vi) => {
        const row = rows[vi.index];
        if (!row) {
          return null;
        }
        return (
          <div
            data-index={vi.index}
            key={vi.key}
            ref={virtualizer.measureElement}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              display: "grid",
              gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
              gap: GAP,
              transform: `translateY(${virtualRowOffset(vi.start, scrollMargin)}px)`,
            }}
          >
            {row.items.map((output) => (
              <OutputCard
                active={selectedId === output.id}
                key={output.id}
                onSelect={onSelect}
                output={output}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
};

export function taskCover(images: Array<ProjectOutputImage>): ProjectOutputImage | null {
  const img = images.find((image) => image.mediaType === "image");
  if (img) {
    return img;
  }
  return images[0] ?? null;
}

/** 封面区：加载骨架 / 封面图 / 占位三态。 */
export const OutputsCoverBanner = ({
  cover,
  loading,
  name,
}: {
  cover: ProjectOutputImage | null;
  loading: boolean;
  name: string;
}) => {
  return (
    <div className="border-primary/20 relative mb-6 h-45 overflow-hidden rounded-2xl border">
      {loading ? (
        /* 加载期不打印成品态文案：封面区补 loading 档，与真实 `h-45` 封面同形。 */
        <Skeleton aria-label="加载封面" className="h-full w-full rounded-none" role="status" />
      ) : cover ? (
        <MediaThumbnail
          alt=""
          autoPlay
          className="h-full w-full object-cover"
          loop
          src={cover.localPath}
        />
      ) : (
        <div className="text-ink-muted from-primary/10 to-accent/20 grid h-full place-items-center bg-linear-to-br text-sm">
          生成结果将作为封面展示在这里
        </div>
      )}
      <div className="absolute inset-0 bg-linear-to-t from-black/80 via-black/30 to-transparent" />
      <div className="absolute bottom-3 left-4">
        <span className="text-2xs bg-primary/90 rounded-md px-2 py-0.5 font-semibold text-white">
          封面
        </span>
        <p className="font-title mt-1.5 text-lg font-bold text-white drop-shadow">
          {name} · 创作合集
        </p>
      </div>
    </div>
  );
};

/** 产出数量徽标文案：读失败且无内容时不说 0；命中上限时说明截断与总数。 */
export function outputsCountLabel(
  error: string | null,
  shown: number,
  hasMore: boolean,
  total: number,
): string {
  if (error !== null && shown === 0) {
    return "读取失败";
  }
  return hasMore ? `仅显示最近 ${shown} 条，共 ${total} 条` : `${total} 个产出`;
}

/** 命中服务端上限时的「加载更多」入口。 */
export const OutputsLoadMore = ({
  hasMore,
  onLoadMore,
  total,
}: {
  hasMore: boolean;
  onLoadMore: () => void;
  total: number;
}) => {
  if (!hasMore) {
    return null;
  }
  return (
    <div className="mt-4 flex justify-center">
      <Button onClick={onLoadMore} size="sm" variant="outline">
        加载更多（共 {total} 条）
      </Button>
    </div>
  );
};

/** 产出屏头部：项目切换器、刷新、数量徽标。 */
export const OutputsPageHeader = ({
  badge,
  name,
  onRefresh,
  onSelectProject,
  projectId,
  projects,
}: {
  badge: string;
  name: string;
  onRefresh: () => void;
  onSelectProject: (id: string) => void;
  projectId: string;
  projects: Array<{ id: string; name: string }>;
}) => {
  return (
    <PageHeader
      actions={
        <>
          <SelectMenu
            labels={Object.fromEntries(projects.map((p) => [p.id, p.name]))}
            onChange={onSelectProject}
            options={projects.map((p) => p.id)}
            value={projectId}
          />
          <Button
            className="border-border-strong text-ink-muted hover:text-ink h-auto rounded-lg px-3 py-2"
            onClick={onRefresh}
            size="sm"
            variant="outline"
          >
            <Icon data-icon="inline-start" name="refresh-cw" size={16} />
            刷新
          </Button>
        </>
      }
      className="mb-5"
      extra={
        <Badge className="mt-1" size="pill-md" tone="primary">
          {badge}
        </Badge>
      }
      title={name}
    />
  );
};

/** 未打开任何项目时的空态。 */
export const OutputsNoProjectState = ({ onGoCanvas }: { onGoCanvas: () => void }) => {
  return (
    <DocumentFrame backdrop={<AuroraBackdrop />} className="px-6 py-8" width="medium">
      <EmptyState
        action={
          <Button onClick={onGoCanvas} size="sm" variant="outline">
            <Icon data-icon="inline-start" name="play" size={16} />
            去画布新建或打开项目
          </Button>
        }
        description="请先在「画布」中创建或打开一个项目，生成结果会自动归档到项目目录并在这里展示。"
        icon={FolderOpen}
        minHeightClass="min-h-[60vh]"
        title="还没有打开任何画布项目"
      />
    </DocumentFrame>
  );
};
