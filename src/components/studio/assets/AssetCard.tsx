"use client";

/**
 * `AssetCard` — 资产库网格里的单张资产卡（ISSUE #4868 建卡；#4943 加「移动」）：
 * 方形缩略图 + 类型 / 归属徽标 + 名称 + 分类 · 目录 + 参数完整度，操作是
 * 「查看参数 / 移动目录 / 删除」三件（重生成走详情里的「用此参数生成」）。
 * 纯展示组件：数据与回调都由 AssetLibrary 注入（规范 17 §17.2 第③层）。
 */
import { memo, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { Check, FileText, FolderInput, Music, Settings2, Trash2 } from "lucide-react";

import { Button } from "~/components/ui/button";
import { simpleKeyHandler } from "~/components/ui/simple-key-handler";
import { ViewableVideo } from "~/components/ui/video-viewer";
import { SpriteCardCover } from "~/components/studio/effects/SpriteSheetPreview";
import { TruncatedText } from "~/components/ui/truncated-text";
import { cn } from "~/lib/utils";

import { assetCategoryLabel, assetScopeLabel } from "./asset-categories";
import type { AssetListItem } from "./hooks/use-asset-library";

export type AssetCardProps = {
  asset: AssetListItem & { createdAt: string };
  /** 拖动卡片：多选时由外层把整组 id 写进 dataTransfer（#5811）。 */
  onDragStart?: (event: DragEvent<HTMLDivElement>, id: string) => void;
  /** 移动到其他目录（可选；目录树改版 #4943 起提供）。 */
  onMove?: ((id: string) => void) | undefined;
  onOpenDetail: (id: string) => void;
  onRemove: (id: string) => void;
  /** 多选切换：点卡片或左上勾选框；Shift 由外层做连选。 */
  onToggleSelect?: (asset: AssetListItem & { createdAt: string }, shift: boolean) => void;
  selected?: boolean;
};

/** 类型徽标的文案（mediaType → 短名）。 */
function mediaTypeLabel(mediaType: string): string {
  switch (mediaType) {
    case "video": {
      return "视频";
    }
    case "audio": {
      return "音乐";
    }
    case "document": {
      return "文档";
    }
    default: {
      return "图片";
    }
  }
}

export const AssetCard = memo(
  ({
    asset,
    onDragStart,
    onMove,
    onOpenDetail,
    onRemove,
    onToggleSelect,
    selected = false,
  }: AssetCardProps) => {
    const isVideo = asset.mediaType === "video";
    const selectable = onToggleSelect !== undefined;
    /* 键盘动作走统一出口（键名归一 / preventDefault / repeat 都由它决定）；卡片里的
     * 按钮自己处理按键时事件会冒泡上来，用 target 判定把它挡掉。 */
    const selectionKeys = simpleKeyHandler(["Space", "Enter"], () => {
      onToggleSelect?.(asset, false);
    });
    /* 可选中的卡片整体就是一个 checkbox（点击任意非按钮区域切换选择）；
     * 不可选中时一个交互属性都不挂，避免静态容器带监听器 (#5811)。 */
    const selectionProps = selectable
      ? {
          "aria-checked": selected,
          "aria-label": `选择资产 ${asset.name}`,
          onClick: (event: MouseEvent<HTMLDivElement>) => {
            if (event.target instanceof HTMLElement && event.target.closest("button,a,input")) {
              return;
            }
            onToggleSelect(asset, event.shiftKey);
          },
          onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
            if (event.target !== event.currentTarget) {
              return;
            }
            selectionKeys.onKeyDown(event);
          },
          role: "checkbox" as const,
          tabIndex: 0,
        }
      : {};
    return (
      <div
        className={cn(
          "group bg-card border-border-subtle relative flex flex-col overflow-hidden rounded-xl border transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-lg hover:shadow-black/5 dark:hover:shadow-black/25",
          "focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:outline-none",
          selected && "border-primary/60 ring-primary/30 ring-2",
        )}
        data-asset-id={asset.id}
        data-asset-selected={selected ? "true" : undefined}
        draggable={onDragStart !== undefined}
        onDragStart={(event) => {
          onDragStart?.(event, asset.id);
        }}
        {...selectionProps}
      >
        {/* ── 方形缩略图（设计稿定稿：图占主体、正方形）── */}
        <div className="bg-panel-deep relative aspect-square w-full overflow-hidden">
          {selectable && (
            <span
              aria-hidden
              className={cn(
                "absolute top-2 left-2 z-base flex size-4 items-center justify-center rounded-xs border shadow-sm transition-colors",
                selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-ink/50 bg-panel/90 dark:border-ink/40",
              )}
              data-asset-checkbox
            >
              {selected && <Check className="size-3" />}
            </span>
          )}
          {asset.localPath === "" ? (
            <span className="text-ink-fainter flex size-full items-center justify-center text-xs">
              无预览
            </span>
          ) : isVideo ? (
            <ViewableVideo
              alt={asset.name}
              className="h-full w-full object-cover"
              label={asset.name}
              src={asset.localPath}
            />
          ) : asset.mediaType === "image" ? (
            /* 封面走 `SpriteCardCover`（ISSUE #6623）：投影给得出 `spriteFrame` 就只露第 0 帧，
             * 给不出（旧资产 / 非序列）按普通图片铺满 —— 与历史卡同一件、同一口径。 */
            <SpriteCardCover
              alt={asset.name}
              label={asset.name}
              spriteFrame={asset.spriteFrame}
              src={asset.localPath}
            />
          ) : (
            /* 音频 / 文档：没有可预览的画面，给占位图形 */
            <span className="text-ink-fainter flex size-full items-center justify-center">
              {asset.mediaType === "audio" ? (
                <Music aria-hidden className="size-10" />
              ) : (
                <FileText aria-hidden className="size-10" />
              )}
            </span>
          )}
          {/* 类型徽标（左上）+ 归属徽标（右上）：与设计稿一致。 */}
          <span className="text-2xs absolute bottom-2 left-2 rounded-full bg-black/55 px-2 py-0.5 font-medium text-white">
            {mediaTypeLabel(asset.mediaType)}
          </span>
          <span
            className={cn(
              "text-2xs absolute top-2 right-2 rounded-full px-2 py-0.5 font-medium",
              asset.scope === "public"
                ? "bg-primary-soft text-primary-strong"
                : "bg-black/55 text-white",
            )}
          >
            {assetScopeLabel(asset.scope)}
          </span>
        </div>

        {/* ── 信息区：名称 + 分类 · 子目录 + 参数完整度 + 操作 ── */}
        <div className="flex flex-col gap-1.5 p-3">
          <TruncatedText className="text-ink-strong truncate text-sm font-medium">
            {asset.name}
          </TruncatedText>
          <TruncatedText className="text-ink-fainter text-2xs truncate">
            {asset.subdir !== null && asset.subdir !== ""
              ? `${assetCategoryLabel(asset.category)} · ${asset.subdir}`
              : assetCategoryLabel(asset.category)}
          </TruncatedText>
          <div className="flex items-center gap-2">
            {asset.hasParams ? (
              <span className="text-success-strong text-2xs font-medium">● 参数完整</span>
            ) : (
              <span className="text-warning-strong text-2xs font-medium">● 缺生成参数</span>
            )}
            <div className="ml-auto flex items-center gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
              <Button
                aria-label={`查看 ${asset.name} 的生成参数`}
                className="text-ink-faint hover:text-primary-strong size-7 rounded-md"
                onClick={() => {
                  onOpenDetail(asset.id);
                }}
                size="icon-xs"
                variant="ghost"
              >
                {/* 「参数」语义的图标：这里打开的是详情弹窗（生成参数表 +
                  「用此参数生成」），不是放大——看大图点图片本身
                  （ViewableImage）。此前用 Maximize2 被读成冗余的放大按钮。 */}
                <Settings2 aria-hidden className="size-4" data-icon="inline-start" />
              </Button>
              {onMove !== undefined && (
                <Button
                  aria-label={`移动 ${asset.name} 到其他目录`}
                  className="text-ink-faint hover:text-primary-strong size-7 rounded-md"
                  onClick={() => {
                    onMove(asset.id);
                  }}
                  size="icon-xs"
                  variant="ghost"
                >
                  <FolderInput aria-hidden className="size-4" data-icon="inline-start" />
                </Button>
              )}
              <Button
                aria-label={`删除资产 ${asset.name}`}
                className="text-ink-faint hover:text-danger-strong size-7 rounded-md"
                onClick={() => {
                  onRemove(asset.id);
                }}
                size="icon-xs"
                variant="ghost"
              >
                <Trash2 aria-hidden className="size-4" data-icon="inline-start" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  },
);
AssetCard.displayName = "AssetCard";
