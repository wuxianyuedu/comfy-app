"use client";

import { useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Copy, FolderOpen, LocateFixed, Trash2, X } from "lucide-react";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { textHandler } from "~/lib/form-props";
import { Icon } from "~/components/ui/icon";
import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { Button, ButtonLink } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "~/components/ui/context-menu";
import { SelectMenu } from "~/components/ui/select-menu";
import { simpleKeyHandler } from "~/components/ui/simple-key-handler";
import { Spinner } from "~/components/ui/spinner";
import { EmptyState } from "~/components/ui/empty-state";
import { PageHeader } from "~/components/ui/page-header";
import { TruncatedText } from "~/components/ui/truncated-text";
import { Skeleton } from "~/components/ui/skeleton";
import { pageHeaderTitle } from "./NavItems";
import { cn } from "~/lib/utils";
import { copyFailureText, useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { displayValue } from "~/lib/display-value";
import { formatClock, formatDate } from "~/lib/time-format";
import { folderMeta } from "~/lib/model-types";

import { DocumentFrame } from "./ViewContainer";
import { ViewActions } from "./ViewActions";
import { useModelLibrary } from "./hooks/use-model-library";
import {
  MODEL_SORTS,
  type ModelFolder,
  type ModelRow,
  isModelSortKey,
  fmtSize,
} from "./model-library-config";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { Hint } from "~/components/ui/hint";
import { useToast } from "./ToastProvider";

/**
 * 工作室模型库 —— 视图层（规范 17 §17.2 第③层）。
 * 列表拉取与目录选择在 hooks/use-model-library.ts，派生计算与常量在
 * model-library-config.ts。本文件只渲染；对外导出名与 props 保持不变。
 *
 * 布局（ISSUE #3368）：左侧一列目录、右侧是该目录的紧凑模型列表。
 * 所有 ComfyUI 目录默认启用，不再提供「模型目录配置」与类型筛选 chip。
 * #5817 起：行可选中并打开右侧详情（完整路径 / 体积 / 类型 / 可用性 / 最近扫描 /
 * 工作流引用），右键菜单提供复制与文件管理器动作；排序档在顶栏。
 */
export function ModelLibrary() {
  const c = useModelLibrary();
  const toast = useToast();
  const copy = useCopyFeedback({
    onFailure: () => {
      toast.error(copyFailureText());
    },
    onSuccess: () => {
      toast.success("已复制");
    },
  });
  const [deleteTarget, setDeleteTarget] = useState<ModelRow | null>(null);

  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="wide"
    >
      <PageHeader srTitle={pageHeaderTitle("models")} />

      <ViewActions>
        <InputGroup className="w-40 shrink-0 sm:w-56">
          <InputGroupAddon>
            <Icon aria-hidden className="opacity-60" name="search" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="搜索模型名称"
            onChange={textHandler(c.setQ)}
            placeholder="搜索模型名称…"
            value={c.q}
          />
        </InputGroup>
        <SelectMenu
          aria-label="模型排序"
          className="w-24 shrink-0"
          labels={Object.fromEntries(MODEL_SORTS.map((item) => [item.key, item.label]))}
          onChange={(value) => {
            if (isModelSortKey(value)) {
              c.setSort(value);
            }
          }}
          options={MODEL_SORTS.map((item) => item.key)}
          value={c.sort}
        />
        {!c.loading && c.refreshing && (
          <span className="text-ink-faint flex items-center gap-1.5 text-xs">
            <Spinner className="size-3.5" />
            同步中…
          </span>
        )}
      </ViewActions>

      {c.loading ? (
        <ModelListSkeleton />
      ) : c.loadError === null ? (
        c.models.length === 0 ? (
          <EmptyState
            action={
              c.comfyuiPathConfigured ? (
                <Button disabled={c.refreshing} onClick={c.rescan} size="sm" variant="outline">
                  重新扫描
                </Button>
              ) : (
                <ButtonLink
                  className="h-auto gap-1.5 px-4 py-2"
                  href="/settings"
                  variant="primary-solid"
                >
                  <Icon data-icon="inline-start" name="settings" size={16} />
                  去设置
                </ButtonLink>
              )
            }
            description={
              c.comfyuiPathConfigured
                ? "把模型文件放进 ComfyUI 的模型目录后，重新扫描即可在此查看。"
                : "还没有配置 ComfyUI 安装路径。在「设置」里填写路径后，模型库会自动扫描所有目录。"
            }
            minHeightClass="min-h-75"
            title={c.comfyuiPathConfigured ? "模型库里还没有模型" : "ComfyUI 还没有配置"}
          />
        ) : (
          <div className="flex gap-4">
            <ModelFolderNav
              activeFolder={c.activeFolder}
              folders={c.folders}
              onSelect={c.setActiveFolder}
            />
            <div className="min-w-0 flex-1">
              {c.filtered.length === 0 ? (
                <EmptyState
                  action={
                    <Button
                      onClick={() => {
                        c.setQ("");
                      }}
                      size="sm"
                      variant="outline"
                    >
                      清空搜索
                    </Button>
                  }
                  description={`当前目录里没有匹配「${c.q}」的模型。`}
                  minHeightClass="min-h-40"
                  title="没有匹配的模型"
                />
              ) : (
                <ModelList
                  items={c.filtered}
                  onCopyFileName={(model) => {
                    copy(model.fileName);
                  }}
                  onCopyPath={(model) => {
                    copy(model.filePath ?? "");
                  }}
                  onOpenFolder={(model) => {
                    c.revealPath(model.folderPath ?? "", "模型所在目录");
                  }}
                  onRevealFile={(model) => {
                    c.revealPath(model.filePath ?? "", "模型文件");
                  }}
                  onSelect={c.selectModel}
                  selectedId={c.selectedModel?.id ?? null}
                />
              )}
            </div>
            {c.selectedModel !== null && (
              <ModelDetailPanel
                model={c.selectedModel}
                onClose={() => {
                  c.selectModel(null);
                }}
                onCopyFileName={() => {
                  copy(c.selectedModel?.fileName ?? "");
                }}
                onCopyPath={() => {
                  copy(c.selectedModel?.filePath ?? "");
                }}
                onOpenFolder={() => {
                  c.revealPath(c.selectedModel?.folderPath ?? "", "模型所在目录");
                }}
                onRequestDelete={() => {
                  if (c.selectedModel !== null) {
                    setDeleteTarget(c.selectedModel);
                  }
                }}
                onRetryReferences={c.retryReferences}
                onRevealFile={() => {
                  c.revealPath(c.selectedModel?.filePath ?? "", "模型文件");
                }}
                references={c.references}
                referencesError={c.referencesError}
                referencesLoading={c.referencesLoading}
                referencesUnknown={c.referencesUnknown}
                removing={c.removing}
              />
            )}
          </div>
        )
      ) : (
        <div className="flex min-h-75 flex-col items-center justify-center gap-3">
          <p className="text-ink-strong text-sm">{c.loadError}</p>
          <Button onClick={c.retry} variant="outline">
            重试
          </Button>
        </div>
      )}

      <ConfirmDialog
        cancelLabel="取消"
        confirmLabel="删除模型"
        danger
        description={
          deleteTarget === null
            ? ""
            : `将永久删除「${deleteTarget.fileName}」${deleteTarget.filePath === null ? "" : `（${deleteTarget.filePath}）`}。\n该操作不可撤销，磁盘上的模型文件会一并删除。`
        }
        initialFocus="cancel"
        onClose={() => {
          setDeleteTarget(null);
        }}
        onConfirm={() => {
          if (deleteTarget !== null) {
            c.removeModel(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
        open={deleteTarget !== null}
        pending={c.removing}
        title="删除模型"
      />
    </DocumentFrame>
  );
}

function ModelFolderNav({
  folders,
  activeFolder,
  onSelect,
}: {
  activeFolder: string | null;
  folders: Array<ModelFolder>;
  onSelect: (folder: string) => void;
}) {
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
}

const MODEL_ROW_H = 29;

function ModelListSkeleton({ rows = 8 }: { rows?: number }) {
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
}

/** 行动作包（#5817）：复制 / 打开目录 / 定位文件；行本身只负责选中。 */
type ModelRowActions = {
  onCopyFileName: (model: ModelRow) => void;
  onCopyPath: (model: ModelRow) => void;
  onOpenFolder: (model: ModelRow) => void;
  onRevealFile: (model: ModelRow) => void;
};

function ModelList({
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
}) {
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  // oxlint-disable-next-line react/incompatible-library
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
}

function ModelRowLine({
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
}) {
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
}

/** 右侧详情（#5817）：元数据 + 文件动作 + 引用清单 + 删除入口。 */
function ModelDetailPanel({
  model,
  onClose,
  onCopyFileName,
  onCopyPath,
  onOpenFolder,
  onRequestDelete,
  onRetryReferences,
  onRevealFile,
  references,
  referencesError,
  referencesLoading,
  referencesUnknown,
  removing,
}: {
  model: ModelRow;
  onClose: () => void;
  onCopyFileName: () => void;
  onCopyPath: () => void;
  onOpenFolder: () => void;
  onRequestDelete: () => void;
  onRetryReferences: () => void;
  onRevealFile: () => void;
  references: Array<{ id: string; name: string }>;
  referencesError: string | null;
  referencesLoading: boolean;
  referencesUnknown: boolean;
  removing: boolean;
}) {
  const path = model.filePath ?? "";
  const hasPath = path !== "";
  const scanSource = model.scannedAt ?? null;
  const scanText = displayValue(
    scanSource === null || scanSource === undefined
      ? null
      : `${formatDate(scanSource)} ${formatClock(scanSource)}`,
  );
  const showReferenceCount = referencesError === null && referencesLoading === false;
  return (
    <aside
      aria-label="模型详情"
      className="border-border-subtle bg-card flex w-80 shrink-0 flex-col overflow-y-auto rounded-xl border"
    >
      <div className="border-border-subtle flex items-start gap-2 border-b p-3">
        <div className="min-w-0 flex-1">
          <TruncatedText className="text-ink-strong block truncate text-sm font-semibold">
            {model.name}
          </TruncatedText>
          <p className="text-ink-faint text-3xs mt-0.5 font-mono break-all">{model.fileName}</p>
        </div>
        <Button
          aria-label="关闭模型详情"
          className="text-ink-faint hover:text-ink shrink-0"
          onClick={onClose}
          size="icon-xs"
          variant="ghost"
        >
          <X className="size-4" data-icon="inline-start" />
        </Button>
      </div>

      <div className="flex flex-col gap-2 p-3">
        <ModelDetailRow label="完整路径">
          {hasPath ? (
            <span className="text-ink-muted text-2xs font-mono break-all">{path}</span>
          ) : (
            <span className="text-ink-faint text-2xs">未找到文件（可能来自未声明的共享目录）</span>
          )}
        </ModelDetailRow>
        <ModelDetailRow label="大小">{fmtSize(model.fileSize)}</ModelDetailRow>
        <ModelDetailRow label="类型">{folderMeta(model.type).label}</ModelDetailRow>
        <ModelDetailRow label="可用性">
          {model.isAvailable ? (
            <span className="text-success-strong">可用</span>
          ) : (
            <span className="text-warning-strong">不可用</span>
          )}
        </ModelDetailRow>
        <ModelDetailRow label="最近扫描">{scanText}</ModelDetailRow>
      </div>

      <div className="flex flex-wrap gap-1.5 px-3 pb-3">
        <Button onClick={onCopyFileName} size="xs" variant="outline">
          <Copy className="size-3.5" data-icon="inline-start" />
          复制文件名
        </Button>
        <Button disabled={!hasPath} onClick={onCopyPath} size="xs" variant="outline">
          <Copy className="size-3.5" data-icon="inline-start" />
          复制路径
        </Button>
        <Button disabled={!hasPath} onClick={onOpenFolder} size="xs" variant="outline">
          <FolderOpen className="size-3.5" data-icon="inline-start" />
          打开目录
        </Button>
        <Button disabled={!hasPath} onClick={onRevealFile} size="xs" variant="outline">
          <LocateFixed className="size-3.5" data-icon="inline-start" />
          定位文件
        </Button>
      </div>

      <div className="border-border-subtle mt-auto border-t p-3">
        <div className="mb-1.5 flex items-center gap-1.5">
          <span className="text-ink-strong text-xs font-medium">工作流引用</span>
          {referencesLoading && <Spinner className="size-3" />}
          {showReferenceCount ? (
            <span className="text-ink-faint text-2xs tabular-nums">{references.length}</span>
          ) : null}
        </div>
        {referencesError === null ? (
          referencesLoading ? (
            <p className="text-ink-faint text-2xs">正在读取引用…</p>
          ) : references.length === 0 ? (
            <p className="text-ink-faint text-2xs">没有被工作流引用。</p>
          ) : (
            <ul className="flex max-h-28 flex-col gap-1 overflow-y-auto">
              {references.map((reference) => (
                <li className="text-ink-muted text-2xs" key={reference.id}>
                  <TruncatedText className="block truncate">{reference.name}</TruncatedText>
                </li>
              ))}
            </ul>
          )
        ) : (
          <div className="flex items-center gap-2">
            <p className="text-danger-strong text-2xs min-w-0 flex-1">{referencesError}</p>
            <Button onClick={onRetryReferences} size="xs" variant="outline">
              重试
            </Button>
          </div>
        )}
        {referencesUnknown ? (
          <p className="text-warning-strong text-2xs mt-2">引用状态没读到，先重试。</p>
        ) : references.length > 0 ? (
          <p className="text-warning-strong text-2xs mt-2">
            该模型被 {references.length} 个工作流引用，先解除引用再删除。
          </p>
        ) : null}
        <Button
          className="mt-2 w-full"
          disabled={references.length > 0 || referencesUnknown || removing}
          onClick={onRequestDelete}
          size="xs"
          variant="outline"
        >
          {removing ? (
            <Spinner className="size-3.5" data-icon="inline-start" />
          ) : (
            <Trash2 className="size-3.5" data-icon="inline-start" />
          )}
          删除模型
        </Button>
      </div>
    </aside>
  );
}

function ModelDetailRow({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-ink-faint text-2xs">{label}</span>
      <div className="text-ink-muted text-xs">{children}</div>
    </div>
  );
}
