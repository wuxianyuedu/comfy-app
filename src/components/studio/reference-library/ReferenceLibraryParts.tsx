"use client";

/** 参考素材库的展示子组件：分类筛选、素材网格 / 空态 / 分页、三槽配方栏与预览弹窗。 */
import { Copy, Download, FolderOpen, RefreshCcw, RotateCcw } from "lucide-react";

import { downloadUrl } from "~/lib/browser-io";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { ReadErrorState } from "~/components/ui/read-error-state";
import { Input } from "~/components/ui/input";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { Skeleton } from "~/components/ui/skeleton";
import { TruncatedText } from "~/components/ui/truncated-text";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { SelectChip } from "~/components/ui/select-chip";
import type { ReferenceRole, ReferenceSlot } from "~/components/studio/assets/reference-recipe";

import type { ReferenceItem, ReferenceKind } from "./hooks/use-reference-library";

const SLOT_LABEL: Record<ReferenceRole, string> = {
  portrait: "人像",
  costume: "服装",
  pose: "姿势",
  extra: "附加参考",
};

const SLOT_ROLES = ["portrait", "costume", "pose"] as const;

/** 顶部分类切换 + 搜索框。 */
export const ReferenceKindFilter = ({
  kind,
  kinds,
  onKindChange,
  onQueryChange,
  q,
}: {
  kind: ReferenceKind;
  kinds: ReadonlyArray<{ key: ReferenceKind; label: string }>;
  onKindChange: (kind: ReferenceKind) => void;
  onQueryChange: (q: string) => void;
  q: string;
}) => (
  <>
    <div aria-label="参考素材库分类" className="mb-3 flex flex-wrap gap-2" role="radiogroup">
      {kinds.map((k) => (
        <SelectChip
          key={k.key}
          onClick={() => {
            onKindChange(k.key);
          }}
          selected={kind === k.key}
          shape="pill"
        >
          {k.label}
        </SelectChip>
      ))}
    </div>
    <Input
      aria-label="搜索参考素材"
      className="mb-3"
      onChange={(e) => {
        onQueryChange(e.target.value);
      }}
      placeholder="搜索姿势 / 服装 / 人像名称…"
      value={q}
    />
  </>
);

const ReferenceGridSkeleton = () => {
  return (
    <div
      aria-label="正在加载参考素材"
      className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4"
      role="status"
    >
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <div
          className="border-border bg-subtle flex flex-col gap-1 rounded-xl border p-1.5"
          key={i}
        >
          <Skeleton className="aspect-square rounded-lg" />
          <Skeleton className="h-3 w-3/4" />
          <div className="flex gap-1">
            {[0, 1, 2].map((j) => (
              <Skeleton className="h-6 flex-1 rounded-md" key={j} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

const ReferenceCard = ({
  item,
  onAssign,
}: {
  item: ReferenceItem;
  onAssign: (role: ReferenceRole, item: ReferenceItem) => void;
}) => (
  <div className="border-border bg-subtle flex flex-col gap-1 rounded-xl border p-1.5">
    <div className="bg-panel-deep aspect-square overflow-hidden rounded-lg">
      <MediaThumbnail alt={item.name} className="size-full object-cover" src={item.localPath} />
    </div>
    {/* 素材名是这张卡唯一的身份文本，按「本屏主角」给档
        （14px + strong + medium，与资产库同类卡一致）；
        下方槽位按钮保持 text-2xs，形成字号阶梯。 */}
    <TruncatedText className="text-ink-strong truncate text-sm font-medium">
      {item.name}
    </TruncatedText>
    <div className="flex gap-1">
      {SLOT_ROLES.map((role) => (
        <Button
          className="text-2xs px-1.5"
          key={role}
          onClick={() => {
            onAssign(role, item);
          }}
          size="xs"
          variant="outline"
        >
          {SLOT_LABEL[role]}
        </Button>
      ))}
    </div>
  </div>
);

/** 素材网格：骨架 / 读取失败 / 空态 / 结果四态 + 分页。 */
export const ReferenceGallery = ({
  empty,
  error,
  hasMore,
  items,
  loading,
  onAssign,
  onClearSearch,
  onNextPage,
  onPrevPage,
  onRefresh,
  onRevealDataDir,
  page,
  q,
  revealing,
  total,
  totalPages,
}: {
  empty: { hint: string; title: string };
  error: string | null;
  hasMore: boolean;
  items: Array<ReferenceItem>;
  loading: boolean;
  onAssign: (role: ReferenceRole, item: ReferenceItem) => void;
  onClearSearch: () => void;
  onNextPage: () => void;
  onPrevPage: () => void;
  onRefresh: () => void;
  onRevealDataDir: () => void;
  page: number;
  q: string;
  revealing: boolean;
  total: number;
  totalPages: number;
}) => (
  <>
    {loading ? (
      <ReferenceGridSkeleton />
    ) : error !== null && items.length === 0 ? (
      /* 读失败 ≠ 还没导入数据：给原因 + 重试，不要把服务端异常说成「你的东西不在」。 */
      <ReadErrorState description={error} minHeightClass="min-h-40" onRetry={onRefresh} />
    ) : items.length === 0 ? (
      <EmptyState
        action={
          q.trim() === "" ? (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button onClick={onRefresh} size="sm" variant="outline">
                <RefreshCcw className="size-4" data-icon="inline-start" />
                刷新
              </Button>
              <Button disabled={revealing} onClick={onRevealDataDir} size="sm" variant="outline">
                <FolderOpen className="size-4" data-icon="inline-start" />
                {revealing ? "打开中…" : "打开数据目录"}
              </Button>
            </div>
          ) : (
            <Button onClick={onClearSearch} size="sm" variant="outline">
              清空搜索
            </Button>
          )
        }
        className="py-8"
        description={empty.hint}
        minHeightClass="min-h-40"
        title={empty.title}
      />
    ) : (
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
        {items.map((item) => (
          <ReferenceCard item={item} key={item.id} onAssign={onAssign} />
        ))}
      </div>
    )}

    <div className="mt-4 flex items-center justify-center gap-2">
      <Button disabled={page === 0} onClick={onPrevPage} size="xs" variant="outline">
        上一页
      </Button>
      <span className="text-ink-faint text-xs">
        第 {page + 1} / {totalPages} 页 · 共 {total} 条
      </span>
      <Button disabled={!hasMore} onClick={onNextPage} size="xs" variant="outline">
        下一页
      </Button>
    </div>
  </>
);

const ReferenceSlotRow = ({
  onClear,
  onPreview,
  role,
  slot,
}: {
  onClear: (role: ReferenceRole) => void;
  onPreview: (preview: { label: string; path: string }) => void;
  role: ReferenceRole;
  slot: ReferenceSlot | undefined;
}) => (
  <div className="flex items-center gap-2">
    <span className="text-ink-faint w-10 text-xs">{SLOT_LABEL[role]}</span>
    {slot ? (
      <>
        <Button
          aria-label={`预览 ${slot.label}`}
          className="shrink-0 overflow-hidden rounded-lg"
          onClick={() => {
            onPreview({ label: slot.label, path: slot.localPath });
          }}
          size="icon-lg"
          type="button"
          variant="ghost"
        >
          <MediaThumbnail
            alt={slot.label}
            className="size-full object-cover"
            src={slot.localPath}
          />
        </Button>
        <TruncatedText className="text-ink-muted min-w-0 flex-1 truncate text-xs">
          {slot.label}
        </TruncatedText>
        <Button
          className="px-1.5"
          onClick={() => {
            onClear(role);
          }}
          size="xs"
          type="button"
          variant="ghost"
        >
          清除
        </Button>
      </>
    ) : (
      <span className="text-ink-fainter text-xs">未选择</span>
    )}
  </div>
);

/** 右栏：三槽配方编辑 + 组装提示词 + 生图结果。 */
export const ReferenceRecipePanel = ({
  generating,
  onClearAll,
  onClearSlot,
  onCopyRecipe,
  onGenerate,
  onOpenResultFolder,
  onPreview,
  recipeText,
  resultPath,
  slots,
}: {
  generating: boolean;
  onClearAll: () => void;
  onClearSlot: (role: ReferenceRole) => void;
  onCopyRecipe: () => void;
  onGenerate: () => void;
  onOpenResultFolder: () => void;
  onPreview: (preview: { label: string; path: string }) => void;
  recipeText: string;
  resultPath: string | null;
  slots: Partial<Record<ReferenceRole, ReferenceSlot>>;
}) => (
  <aside className="w-full shrink-0 lg:w-80">
    <div className="mb-2 flex items-center justify-between gap-2">
      <p className="text-ink-soft text-sm font-semibold">角色配方槽</p>
      <div className="flex items-center gap-1">
        <Button
          disabled={recipeText === ""}
          onClick={onCopyRecipe}
          size="xs"
          type="button"
          variant="ghost"
        >
          <Copy className="size-4" data-icon="inline-start" />
          复制提示词
        </Button>
        <Button
          disabled={Object.keys(slots).length === 0}
          onClick={onClearAll}
          size="xs"
          type="button"
          variant="ghost"
        >
          清空全部
        </Button>
      </div>
    </div>
    <div className="border-border flex flex-col gap-2 rounded-xl border p-3">
      {SLOT_ROLES.map((role) => (
        <ReferenceSlotRow
          key={role}
          onClear={onClearSlot}
          onPreview={onPreview}
          role={role}
          slot={slots[role]}
        />
      ))}
    </div>

    {recipeText !== "" && (
      <div className="border-border bg-subtle/40 mt-3 rounded-xl border p-3">
        <p className="text-ink-faint text-2xs">组装出的参考提示词</p>
        <p className="text-ink-muted mt-1 text-xs leading-relaxed">{recipeText}</p>
      </div>
    )}

    <Button className="mt-3 w-full" disabled={generating || recipeText === ""} onClick={onGenerate}>
      {generating ? "生成中…" : "按配方生图（本机 ComfyUI）"}
    </Button>

    {resultPath !== null && (
      <div className="border-border mt-3 overflow-hidden rounded-xl border">
        <MediaThumbnail alt="生成结果" className="w-full object-cover" src={resultPath} />
        <div className="flex flex-wrap items-center gap-1 p-1.5">
          <Button
            onClick={() => {
              downloadUrl(resultPath, `reference-${String(Date.now())}.png`);
            }}
            size="xs"
            type="button"
            variant="outline"
          >
            <Download className="size-4" data-icon="inline-start" />
            下载
          </Button>
          <Button onClick={onOpenResultFolder} size="xs" type="button" variant="outline">
            <FolderOpen className="size-4" data-icon="inline-start" />
            打开目录
          </Button>
          <Button
            disabled={generating || recipeText === ""}
            onClick={onGenerate}
            size="xs"
            type="button"
            variant="outline"
          >
            <RotateCcw className="size-4" data-icon="inline-start" />
            再生成
          </Button>
        </div>
      </div>
    )}
  </aside>
);

/** 槽内素材的大图预览弹窗。 */
export const ReferencePreviewDialog = ({
  onClose,
  preview,
}: {
  onClose: () => void;
  preview: { label: string; path: string } | null;
}) => {
  if (preview === null) {
    return null;
  }
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open
    >
      <DialogContent className="max-w-3xl">
        <DialogTitle>{preview.label}</DialogTitle>
        <MediaThumbnail
          alt={preview.label}
          className={`${EMBEDDED_SCROLL_MAX_HEIGHT} w-full object-contain`}
          src={preview.path}
        />
      </DialogContent>
    </Dialog>
  );
};
