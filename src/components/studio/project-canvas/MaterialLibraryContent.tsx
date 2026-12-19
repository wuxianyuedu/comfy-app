"use client";

/**
 * 素材库面板的「内容区」拆分件（§17.12 视图二次拆分：只动 JSX 位置，不动行为）：
 * 骨架 / 空态 / 条目网格与列表 / 分类四态；分类识别色与文件夹装饰色随迁（只剩本文件
 * 消费，§3.6.1 的 p71-allow 例外块照原文保留）。数据与动作经 `c` 注入，本组件零 IO。
 */
import {
  ChevronRight,
  Download,
  FileText,
  Folder,
  Image as ImageIcon,
  Music,
  Plus,
  Trash2,
  Video,
} from "lucide-react";

import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail as MediaThumb } from "~/components/ui/media-thumbnail";
import { mediaDragSourceProps } from "~/components/ui/media-drag-source";
import { fmtBytes } from "~/lib/format-bytes";
import { Skeleton } from "~/components/ui/skeleton";
import { TruncatedText } from "~/components/ui/truncated-text";
import { displayValue } from "~/lib/display-value";
import type { MaterialItem } from "~/lib/media/materials-client";
import type { MaterialLibraryController } from "./hooks/use-material-library";

// p71-allow:start 媒体分类识别色 + 文件夹装饰色——§3.6.1 文档化例外，颜色本身即语义
const KIND_STYLE: Record<string, string> = {
  image: "bg-violet-500/10 text-violet-700 dark:text-violet-400",
  video: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  audio: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  doc: "bg-subtle text-ink-soft",
};

/** 文件夹图标块（列表 / 网格两处都用；容器边长/圆角由调用方加）。 */
const FOLDER_ICON_TINT =
  "bg-linear-to-br from-yellow-500/20 to-orange-500/10 text-yellow-700/90 dark:text-yellow-400/80";
// p71-allow:end

const KindIcon = ({ kind }: { kind: string }) => {
  if (kind === "image") {
    return <ImageIcon size={16} />;
  }
  if (kind === "video") {
    return <Video size={16} />;
  }
  if (kind === "audio") {
    return <Music size={16} />;
  }
  return <FileText size={16} />;
};

export const MaterialLibraryContent = ({
  c,
  display,
  onUse,
  onOpenUploadPicker,
  gridColsClass = "grid-cols-2",
  folderColsClass = "grid-cols-3",
}: {
  c: MaterialLibraryController;
  /** 显示密度（网格/列表）：纯视觉偏好，由父组件持有。 */
  display: "grid" | "list";
  /** 分类（文件夹）网格形态下的列数，同上。 */
  folderColsClass?: string;
  /**
   * 网格形态下的列数。**默认值是画布抽屉（360px 宽）的口径**——本组件因此
   * 在窄栏与整页两种容器里都能用，而条目 / 骨架 / 空态四态仍只有一份实现。
   * 传断点类（如 `grid-cols-2 sm:grid-cols-3 lg:grid-cols-5`）即可按容器拉宽。
   */
  gridColsClass?: string;
  onOpenUploadPicker: () => void;
  onUse?: (item: MaterialItem) => void;
}) => {
  const { folders, items, loading, showItems, searching, enterFolder, remove } = c;

  return (
    <div className="min-w-0 flex-1 overflow-y-auto px-2 pb-4">
      {loading ? (
        /* Skeleton：与真实内容同形；按 `display` 分网格/列表两支，复用 `gridColsClass`。 */
        display === "grid" ? (
          <div
            aria-label="加载素材"
            className={`grid ${gridColsClass} gap-2 px-1 pt-1`}
            role="status"
          >
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                className="border-border-strong bg-subtle rounded-lg border"
                key={`skeleton-${i}`}
              >
                <Skeleton className="aspect-square rounded-none" />
                <Skeleton className="mx-2 my-1.5 h-3 w-3/4" />
              </div>
            ))}
          </div>
        ) : (
          <div aria-label="加载素材" className="flex flex-col gap-0.5" role="status">
            {Array.from({ length: 6 }).map((_, i) => (
              <div className="flex items-center gap-3 rounded-lg px-2 py-2.5" key={`skeleton-${i}`}>
                <Skeleton className="size-9 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="mt-1 h-3 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        )
      ) : showItems ? (
        items.length === 0 ? (
          <EmptyState
            action={
              searching ? (
                <Button
                  onClick={() => {
                    c.setSearch("");
                  }}
                  size="sm"
                  variant="outline"
                >
                  清空搜索
                </Button>
              ) : (
                <Button onClick={onOpenUploadPicker} size="sm" variant="outline">
                  <Plus data-icon="inline-start" size={16} />
                  上传素材
                </Button>
              )
            }
            className="px-4 py-16"
            description={
              searching
                ? "试试更短的关键词，或清空搜索查看全部素材。"
                : "点击 + 或右键菜单创建内容；也可以从画布拖入素材保存到这里。"
            }
            icon={Folder}
            title={searching ? "没有匹配的素材" : "暂无内容"}
            variant="panel"
          />
        ) : display === "grid" ? (
          /* 网格视图 */
          <div className={`grid ${gridColsClass} gap-2 px-1 pt-1`}>
            {items.map((item) => (
              <div
                key={item.id}
                {...mediaDragSourceProps({
                  url: item.url,
                  displayName: item.name,
                  kind: item.kind,
                  className:
                    "group border-border-strong bg-subtle relative overflow-hidden rounded-lg border",
                })}
              >
                <div className="bg-canvas-deep flex aspect-square items-center justify-center overflow-hidden">
                  {item.kind === "image" || item.kind === "video" ? (
                    <MediaThumb
                      alt={item.name}
                      className="h-full w-full object-cover"
                      src={item.url}
                    />
                  ) : (
                    <div
                      className={`flex size-12 items-center justify-center rounded-lg ${KIND_STYLE[item.kind]}`}
                    >
                      <KindIcon kind={item.kind} />
                    </div>
                  )}
                </div>
                <p className="text-ink-soft text-2xs px-2 py-1.5">
                  <TruncatedText className="block truncate">{item.name}</TruncatedText>
                </p>
                {/* hover / 键盘聚焦 / 触屏都可达的条目操作 */}
                <div
                  className="pointer-events-none absolute top-1 right-1 flex gap-1 opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100"
                  data-material-actions="true"
                >
                  {onUse && (
                    <Hint accessibleName label="加入画布">
                      <Button
                        className="rounded bg-black/70 text-white/90 hover:bg-black/80 hover:text-white"
                        onClick={() => {
                          onUse(item);
                        }}
                        size="icon-xs"
                        variant="ghost"
                      >
                        <Plus data-icon="inline-start" size={16} />
                      </Button>
                    </Hint>
                  )}
                  <Hint accessibleName label="删除">
                    <Button
                      className="hover:text-destructive rounded bg-black/70 text-white/90 hover:bg-black/80"
                      onClick={() => {
                        void remove(item);
                      }}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <Trash2 data-icon="inline-start" size={16} />
                    </Button>
                  </Hint>
                </div>
              </div>
            ))}
          </div>
        ) : (
          /* 列表视图 */
          <div className="flex flex-col gap-0.5">
            {items.map((item) => (
              <div
                key={item.id}
                {...mediaDragSourceProps({
                  url: item.url,
                  displayName: item.name,
                  kind: item.kind,
                  className:
                    "hover:bg-subtle group flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors",
                })}
              >
                {item.kind === "image" || item.kind === "video" ? (
                  <div className="bg-canvas-deep size-9 shrink-0 overflow-hidden rounded-lg">
                    <MediaThumb
                      alt={item.name}
                      className="h-full w-full object-cover"
                      src={item.url}
                    />
                  </div>
                ) : (
                  <div
                    className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${KIND_STYLE[item.kind]}`}
                  >
                    <KindIcon kind={item.kind} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-ink-bright text-sm">
                    <TruncatedText className="block truncate">{item.name}</TruncatedText>
                  </p>
                  <p className="text-ink-fainter text-2xs mt-0.5">
                    {searching ? `${item.folderName} ·` : ""}
                    {displayValue(fmtBytes(item.size))}
                  </p>
                </div>
                <div
                  className="pointer-events-none flex shrink-0 items-center gap-1 pr-1 opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100"
                  data-material-actions="true"
                >
                  {onUse && (
                    <Hint accessibleName label="加入画布">
                      <Button
                        className="text-ink-muted hover:bg-subtle hover:text-ink-bright rounded-md"
                        onClick={() => {
                          onUse(item);
                        }}
                        size="icon-sm"
                        variant="ghost"
                      >
                        <Plus data-icon="inline-start" size={16} />
                      </Button>
                    </Hint>
                  )}
                  <Hint label="下载">
                    <a
                      aria-label="下载"
                      className="text-ink-muted hover:bg-subtle hover:text-ink-bright flex size-7 items-center justify-center rounded-md transition-colors"
                      download={item.name}
                      draggable={false}
                      href={item.url}
                    >
                      <Download size={16} />
                    </a>
                  </Hint>
                  <Hint accessibleName label="删除">
                    <Button
                      className="text-ink-muted hover:bg-subtle hover:text-destructive rounded-md"
                      onClick={() => {
                        void remove(item);
                      }}
                      size="icon-sm"
                      variant="ghost"
                    >
                      <Trash2 data-icon="inline-start" size={16} />
                    </Button>
                  </Hint>
                </div>
              </div>
            ))}
          </div>
        )
      ) : /* 分类列表 — 响应 display 网格/列表切换 */
      display === "grid" ? (
        <div className={`grid ${folderColsClass} gap-2 px-1 pt-1`}>
          {folders.map((folder) => (
            <Button
              className="border-border-strong bg-subtle hover:bg-surface-2 hover:border-ink-fainter group flex h-auto flex-col items-center gap-2 rounded-lg border py-4 font-normal transition-colors"
              key={folder.id}
              onClick={() => {
                enterFolder(folder.id);
              }}
              variant="ghost"
            >
              <div
                className={`flex size-12 items-center justify-center rounded-xl ${FOLDER_ICON_TINT}`}
              >
                <Folder size={24} />
              </div>
              <TruncatedText className="text-ink-soft min-w-0 truncate text-center text-xs">
                {folder.name}
              </TruncatedText>
              {folder.count > 0 && (
                <span className="text-ink-fainter text-3xs tabular-nums">{folder.count}</span>
              )}
            </Button>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-0.5">
          {folders.map((folder) => (
            <Button
              className="hover:bg-subtle group flex h-auto w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left font-normal transition-colors"
              key={folder.id}
              onClick={() => {
                enterFolder(folder.id);
              }}
              variant="ghost"
            >
              <div
                className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${FOLDER_ICON_TINT}`}
              >
                <Folder size={20} />
              </div>
              <TruncatedText className="text-ink-bright min-w-0 flex-1 truncate text-sm">
                {folder.name}
              </TruncatedText>
              <span className="text-ink-fainter text-2xs shrink-0 tabular-nums">
                {folder.count > 0 ? folder.count : ""}
              </span>
              <ChevronRight
                className="text-ink-fainter group-hover:text-ink-muted shrink-0"
                data-icon="inline-start"
                size={16}
              />
            </Button>
          ))}
        </div>
      )}
    </div>
  );
};
