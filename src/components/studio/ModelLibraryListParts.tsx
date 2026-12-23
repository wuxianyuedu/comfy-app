"use client";

// #6444 拆件：模型库的**列表侧子组件**（目录导航 / 列表骨架 / 列表 / 行）与行高常量、
// 行动作类型。从 ModelLibrary.tsx 搬出，依赖详情件，方向单一。

import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Copy, FolderOpen, LocateFixed } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "~/components/ui/context-menu";
import { simpleKeyHandler } from "~/components/ui/simple-key-handler";
import { Skeleton } from "~/components/ui/skeleton";
import { TruncatedText } from "~/components/ui/truncated-text";
import { Hint } from "~/components/ui/hint";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { cn } from "~/lib/utils";

import type { ModelFolder, ModelRow } from "./model-library-config";
import { fmtSize } from "./model-library-config";

export const ModelFolderNav = ({
  folders,
  activeFolder,
  onSelect,
}: {
  activeFolder: string | null;
  folders: Array<ModelFolder>;
  onSelect: (folder: string) => void;
}) => {
  return (
    <nav
      aria-label="模型目录"
      className={`custom-scrollbar w-44 shrink-0 overflow-y-auto pb-2 ${EMBEDDED_SCROLL_MAX_HEIGHT}`}
    >
      <div className="flex flex-col gap-0.5">
        {folders.map((folder) => {
          const active = folder.type === activeFolder;
          return (
            <Button
              aria-current={active ? "true" : undefined}
              className={cn(
                "h-auto w-full justify-between gap-2 rounded-lg px-3 py-1.5 text-sm font-medium",
                active ? "u-selection text-ink hover:bg-subtle" : "text-ink-muted hover:text-ink",
              )}
              key={folder.type}
              onClick={() => {
                onSelect(folder.type);
              }}
              size="sm"
              variant="ghost"
            >
              <TruncatedText className="truncate">{folder.label}</TruncatedText>
              <span className="text-ink-faint shrink-0 text-xs tabular-nums">{folder.count}</span>
            </Button>
          );
        })}
      </div>
    </nav>
  );
};

export const MODEL_ROW_H = 29;

export const ModelListSkeleton = ({ rows = 8 }: { rows?: number }) => {
  return (
    <div
      aria-label="正在加载模型列表"
      className={`border-border-subtle bg-card ${EMBEDDED_SCROLL_MAX_HEIGHT} overflow-auto rounded-xl border`}
      role="status"
    >
      {Array.from({ length: rows }, (_, i) => (
        <div
          className={`flex items-center gap-3 px-3 py-1.5 ${
            i === rows - 1 ? "" : "border-border-subtle border-b"
          }`}
          key={i}
        >
          <Skeleton className="h-4 flex-1" style={{ maxWidth: `${64 - i * 5}%` }} />
          <Skeleton className="h-3 w-12 shrink-0" />
        </div>
      ))}
    </div>
  );
};

/** 行动作包（#5817）：复制 / 打开目录 / 定位文件；行本身只负责选中。 */
export type ModelRowActions = {
  onCopyFileName: (model: ModelRow) => void;
  onCopyPath: (model: ModelRow) => void;
  onOpenFolder: (model: ModelRow) => void;
  onRevealFile: (model: ModelRow) => void;
};

export const ModelRowLine = ({
  model,
  isLast,
  selected,
  onSelect,
  actions,
  style,
}: {
  actions: ModelRowActions;
  isLast: boolean;
  model: ModelRow;
  onSelect: (id: string) => void;
  selected: boolean;
  style?: CSSProperties;
}) => {
  const keys = simpleKeyHandler(["Space", "Enter"], () => {
    onSelect(model.id);
  });
  return (
    <ContextMenu>
      <ContextMenuTrigger
        aria-selected={selected}
        className={cn(
          "group flex items-center gap-3 px-3 py-1.5 text-left transition-colors",
          isLast ? "" : "border-border-subtle border-b",
          selected ? "u-selection" : "hover:bg-subtle",
          "focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:outline-none",
        )}
        data-model-id={model.id}
        onClick={() => {
          onSelect(model.id);
        }}
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          if (event.target !== event.currentTarget) {
            return;
          }
          keys.onKeyDown(event);
        }}
        role="option"
        style={style}
        tabIndex={0}
      >
        <Hint label={model.fileName}>
          <span className="text-ink-bright min-w-0 flex-1 truncate font-mono text-xs font-medium">
            {model.fileName}
          </span>
        </Hint>
        {!model.isAvailable && (
          <Hint label="当前未在 ComfyUI 扫描结果中">
            <span className="bg-surface-2 text-ink-faint text-3xs shrink-0 rounded-md px-1.5 py-0.5">
              不可用
            </span>
          </Hint>
        )}
        <Hint label="文件大小">
          <span className="text-ink-muted text-2xs shrink-0 tabular-nums">
            {fmtSize(model.fileSize)}
          </span>
        </Hint>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ContextMenuItem
          onClick={() => {
            actions.onCopyFileName(model);
          }}
        >
          <Copy className="size-4" />
          复制文件名
        </ContextMenuItem>
        <ContextMenuItem
          disabled={model.filePath === null || model.filePath === undefined}
          onClick={() => {
            actions.onCopyPath(model);
          }}
        >
          <Copy className="size-4" />
          复制完整路径
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={model.folderPath === null || model.folderPath === undefined}
          onClick={() => {
            actions.onOpenFolder(model);
          }}
        >
          <FolderOpen className="size-4" />
          打开所在目录
        </ContextMenuItem>
        <ContextMenuItem
          disabled={model.filePath === null || model.filePath === undefined}
          onClick={() => {
            actions.onRevealFile(model);
          }}
        >
          <LocateFixed className="size-4" />
          在文件管理器里定位
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
};

/** 右侧详情（#5817）：元数据 + 文件动作 + 引用清单 + 删除入口。 */

export const ModelList = ({
  items,
  onCopyFileName,
  onCopyPath,
  onOpenFolder,
  onRevealFile,
  onSelect,
  selectedId,
}: {
  items: Array<ModelRow>;
  onCopyFileName: (model: ModelRow) => void;
  onCopyPath: (model: ModelRow) => void;
  onOpenFolder: (model: ModelRow) => void;
  onRevealFile: (model: ModelRow) => void;
  onSelect: (id: string) => void;
  selectedId: string | null;
}) => {
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  // oxlint-disable-next-line react/incompatible-library -- 库返回可变对象且只在渲染期只读，此调用刻意豁免
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollEl,
    estimateSize: () => MODEL_ROW_H,
    overscan: 12,
  });
  const measured = (scrollEl?.clientHeight ?? 0) > 0;

  return (
    <div
      aria-label="模型文件列表"
      className={`border-border-subtle bg-card ${EMBEDDED_SCROLL_MAX_HEIGHT} overflow-auto rounded-xl border`}
      ref={setScrollEl}
      role="listbox"
    >
      {measured ? (
        <div
          style={{
            height: virtualizer.getTotalSize(),
            position: "relative",
            width: "100%",
          }}
        >
          {virtualizer.getVirtualItems().map((vi) => {
            const m = items[vi.index];
            if (!m) {
              return null;
            }
            return (
              <ModelRowLine
                actions={{ onCopyFileName, onCopyPath, onOpenFolder, onRevealFile }}
                isLast={vi.index === items.length - 1}
                key={vi.key}
                model={m}
                onSelect={onSelect}
                selected={m.id === selectedId}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: vi.size,
                  transform: `translateY(${vi.start}px)`,
                }}
              />
            );
          })}
        </div>
      ) : (
        items.map((m, idx) => (
          <ModelRowLine
            actions={{ onCopyFileName, onCopyPath, onOpenFolder, onRevealFile }}
            isLast={idx === items.length - 1}
            key={m.id}
            model={m}
            onSelect={onSelect}
            selected={m.id === selectedId}
          />
        ))
      )}
    </div>
  );
};
