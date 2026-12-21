"use client";

// #6444 拆件：模型库的**详情面板**（ModelDetailPanel / ModelDetailRow）。
// 从 ModelLibrary.tsx 搬出，列表件从这里导入它，方向单一、无环。

import type { ReactNode } from "react";
import { Copy, FolderOpen, LocateFixed, Trash2, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";

import { TruncatedText } from "~/components/ui/truncated-text";
import { displayValue } from "~/lib/display-value";
import { formatClock, formatDate } from "~/lib/time-format";
import { folderMeta } from "~/lib/model-types";

import type { ModelRow } from "./model-library-config";
import { fmtSize } from "./model-library-config";

export const ModelDetailRow = ({ children, label }: { children: ReactNode; label: string }) => {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-ink-faint text-2xs">{label}</span>
      <div className="text-ink-muted text-xs">{children}</div>
    </div>
  );
};

export const ModelDetailPanel = ({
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
}) => {
  const path = model.filePath ?? "";
  const hasPath = path !== "";
  const scanSource = model.scannedAt ?? null;
  // scannedAt 来自磁盘扫描的外部数据，可能为 null；`?? null` 之后 `=== null` 是真分支。
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
  const hasScan = scanSource === null || scanSource === undefined;
  const scanText = displayValue(
    hasScan ? null : `${formatDate(scanSource)} ${formatClock(scanSource)}`,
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
};
