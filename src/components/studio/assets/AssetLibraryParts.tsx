"use client";

import { History, Upload } from "lucide-react";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { ReadErrorState } from "~/components/ui/read-error-state";

/** 移动弹窗的请求：单卡与多选批量共用（ids 长度 1 = 单卡）。 */
export type MoveRequest = {
  count: number;
  currentPath: string | null;
  ids: Array<string>;
  label: string;
};

/** 列表刷新失败但旧数据仍在时的非阻塞错误条 + 重试。 */
export const AssetListErrorBar = ({ error, onRetry }: { error: string; onRetry: () => void }) => {
  return (
    <div
      className="border-destructive/30 bg-subtle text-ink-muted mb-3 flex items-center gap-2 rounded-md border px-3 py-2 text-xs"
      role="alert"
    >
      <span className="min-w-0 flex-1">刷新资产列表失败（当前显示的是上一次的结果）：{error}</span>
      <Button onClick={onRetry} size="xs" variant="ghost">
        重试
      </Button>
    </div>
  );
};

/** 项目档尚未选择项目时的提示（不显示任何项目资产，）。 */
export const AssetProjectRequiredState = () => {
  return (
    <EmptyState
      description="项目资产按项目隔离：在工具栏的「选择项目」里挑一个项目后再查看或上传。"
      icon={<History className="size-8" />}
      minHeightClass="min-h-75"
      title="请先选择所属项目"
    />
  );
};

/** 资产列表读取失败的整屏错误态（相关记录）：抽出来让 `AssetLibrary` 主体保持在 400 行硬闸内。 */
export const AssetListErrorState = ({ error, onRetry }: { error: string; onRetry: () => void }) => {
  return (
    <ReadErrorState
      description={error}
      minHeightClass="min-h-75"
      onRetry={onRetry}
      title="资产列表读取失败"
    />
  );
};

/** 资产列表「无数据」那一格的两档（相关记录）：错误优先，回落到既有空态。 */
export const AssetListStates = ({
  empty,
  error,
  onOpenHistory,
  onRetry,
  onUpload,
}: {
  empty: { hint: string; title: string };
  error: string | null;
  onOpenHistory?: (() => void) | undefined;
  onRetry: () => void;
  onUpload: () => void;
}) => {
  if (error !== null) {
    return <AssetListErrorState error={error} onRetry={onRetry} />;
  }
  return (
    <EmptyState
      action={
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button onClick={onUpload} size="sm" type="button">
            <Upload className="size-4" data-icon="inline-start" />
            上传文件
          </Button>
          {onOpenHistory !== undefined && (
            <Button onClick={onOpenHistory} size="sm" type="button" variant="outline">
              去历史页挑结果
            </Button>
          )}
        </div>
      }
      description={empty.hint}
      icon={<History className="size-8" />}
      minHeightClass="min-h-75"
      title={empty.title}
    />
  );
};
