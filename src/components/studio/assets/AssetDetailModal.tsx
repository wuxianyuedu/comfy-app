"use client";

/**
 * `AssetDetailModal` — 资产详情弹窗（ISSUE #4868）：左侧方形预览 +
 * 右侧「完整生成参数」表。参数随资产入库时快照（`asset.params`），
 * 保证任何时候都能按原样重新生成；「复制参数」把同一份 JSON 送进剪贴板
 * （与历史页「复制去重投」同一落点语义）。
 *
 * 视图三态互斥（#5982 P0 / P2-a，§3.16.2 第 8 条）：
 *   ① `detailError !== null` → 错误条 + 重试（照 HistoryDetailModal 的形状，
 *      「读取失败 ≠ 停在读取中」）；
 *   ② `asset === null` 且非错误 → 与真实内容同形的骨架，不再是一行居中文字；
 *   ③ asset 到位 → 左右两列。
 * 两枚复制按钮的成功与失败都就地给行内 `role="alert"`（#5982 P1-a），
 * 剪贴板被拒不再静默；徽标 / 表格 / 尾注共用同一个 `hasParams` 口径
 * （#5982 P1-b），不再同屏给出「参数完整」与「没有保存生成参数」两个相反结论。
 */
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { ViewableImage } from "~/components/ui/image-viewer";
import { Skeleton } from "~/components/ui/skeleton";
import { ViewableVideo } from "~/components/ui/video-viewer";
import { SpriteSequenceView } from "~/components/studio/effects/SpriteSheetPreview";
import { readSpriteSheetParams } from "~/lib/media/sprite-sheet-params";
import { cn } from "~/lib/utils";

import type { AssetRegeneratePlan, AssetRegeneratePrefill } from "~/lib/workshop/asset-regenerate";

import { assetCategoryLabel, assetScopeLabel, deriveAssetParamRows } from "./asset-categories";
import { AssetDetailParamsPanel } from "./AssetDetailParamsPanel";
import type { AssetDetail } from "./hooks/use-asset-library";

const AssetPreviewMedia = ({ asset }: { asset: AssetDetail }) => {
  if (asset.mediaType === "video") {
    return (
      <ViewableVideo
        alt={asset.name}
        className="h-full w-full object-cover"
        label={asset.name}
        src={asset.localPath}
      />
    );
  }
  if (asset.mediaType === "image") {
    return (
      <ViewableImage
        alt={asset.name}
        className="h-full w-full object-cover"
        label={asset.name}
        src={asset.localPath}
      />
    );
  }
  return (
    <span className="text-ink-fainter flex size-full items-center justify-center text-sm">
      {asset.mediaType === "audio" ? "音频资产" : "文档资产"}
    </span>
  );
};

function detailHeaderDescription(asset: AssetDetail | null, detailError: string | null): string {
  if (detailError !== null) {
    return "读取失败";
  }
  if (asset === null) {
    return "正在读取资产…";
  }
  return `${assetCategoryLabel(asset.category)} · ${assetScopeLabel(asset.scope)}`;
}

const AssetDetailSkeleton = () => (
  /* 加载态与真实两列布局同形：不再一行居中文字冒充整个视图。 */
  <div className="flex min-w-0 flex-col gap-5 sm:flex-row">
    <div className="flex w-full shrink-0 flex-col gap-2 sm:w-2/5">
      <Skeleton className="aspect-square w-full rounded-xl" />
      <Skeleton className="h-4 w-3/5" />
      <Skeleton className="h-3 w-2/5" />
    </div>
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      <Skeleton className="h-4 w-40" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-4/6" />
      </div>
    </div>
  </div>
);

const AssetDetailErrorState = ({
  detailError,
  onClose,
  onRetry,
}: {
  detailError: string;
  onClose: () => void;
  onRetry?: (() => void) | undefined;
}) => (
  /* 读取失败 ≠ 停在「读取中…」：错误就地给「为什么 + 怎么重试」，
     重试入口透传 `onRetry`（hook 侧 `detailQ.refetch`）。 */
  <div className="flex flex-col items-start gap-3" data-testid="asset-detail-error">
    <div>
      <p className="text-ink-strong text-sm font-medium">读取资产详情失败</p>
      <p className="text-ink-muted mt-1 text-sm">
        资产仍在库里，只是这一份详情没能取回；可点「重试」再取一次。
      </p>
      <p className="text-ink-faint text-2xs mt-1">（{detailError}）</p>
    </div>
    <div className="flex items-center gap-2">
      {onRetry !== undefined && (
        <Button onClick={onRetry} size="sm" variant="outline">
          重试
        </Button>
      )}
      <Button onClick={onClose} size="sm" variant="ghost">
        关闭
      </Button>
    </div>
  </div>
);

function paramBadgeClass(hasParams: boolean, regenerateBlocked: boolean): string {
  return hasParams && !regenerateBlocked
    ? "bg-success/15 text-success-strong"
    : "bg-warning-soft text-warning-strong";
}

function paramBadgeLabel(hasParams: boolean, regenerateBlocked: boolean): string {
  if (!hasParams) {
    return "● 缺生成参数";
  }
  return regenerateBlocked ? "● 参数完整 · 不可直接复现" : "● 参数完整 · 可复现";
}

const AssetDetailContent = ({
  asset,
  hasParams,
  onRegenerate,
  paramRows,
  params,
  regenerateBlocked,
  regenerateError = null,
  regenerateLoading = false,
  regeneratePlan = null,
  sprite,
  retryRegenerate,
}: {
  asset: AssetDetail;
  hasParams: boolean;
  onRegenerate?: ((payload: AssetRegeneratePrefill) => void) | undefined;
  paramRows: ReturnType<typeof deriveAssetParamRows>;
  params: unknown;
  regenerateBlocked: boolean;
  regenerateError?: string | null;
  regenerateLoading?: boolean;
  regeneratePlan?: AssetRegeneratePlan | null;
  retryRegenerate?: (() => void) | undefined;
  sprite: ReturnType<typeof readSpriteSheetParams>;
}) => (
  <div className="flex min-w-0 flex-col gap-5 sm:flex-row">
    {/* ── 左列：方形预览 + 名称与归属 ── */}
    <div className="flex w-full shrink-0 flex-col gap-2 sm:w-2/5">
      <div className="bg-panel-deep aspect-square w-full overflow-hidden rounded-xl">
        <AssetPreviewMedia asset={asset} />
      </div>
      {/* 精灵图序列：特效资产就是一张精灵图，方形预览只看得到
          整张网格，这里按特效那样播 / 逐帧；上面的预览保留，仍可点开看原图。 */}
      {sprite !== null && asset.mediaType === "image" && (
        <SpriteSequenceView name={asset.name} sprite={sprite} src={asset.localPath} />
      )}
      <p className="text-ink-strong text-sm font-semibold">{asset.name}</p>
      <p className="text-ink-fainter text-xs">
        {assetCategoryLabel(asset.category)}
        {asset.subdir !== null && asset.subdir !== "" ? ` · ${asset.subdir}` : ""} ·{" "}
        {assetScopeLabel(asset.scope)}
      </p>
      <span
        className={cn(
          "text-2xs w-fit rounded-full px-2 py-0.5 font-medium",
          paramBadgeClass(hasParams, regenerateBlocked),
        )}
      >
        {paramBadgeLabel(hasParams, regenerateBlocked)}
      </span>
    </div>
    {/* ── 右列：完整生成参数 / 重生成 / 参考素材配方 ── */}
    <AssetDetailParamsPanel
      hasParams={hasParams}
      onRegenerate={onRegenerate}
      onRetryRegenerate={retryRegenerate}
      paramRows={paramRows}
      params={params}
      regenerateError={regenerateError}
      regenerateLoading={regenerateLoading}
      regeneratePlan={regeneratePlan}
    />
  </div>
);

export const AssetDetailModal = ({
  asset,
  detailError = null,
  onClose,
  onRegenerate,
  onRetry,
  open,
  regenerateError = null,
  regenerateLoading = false,
  regeneratePlan = null,
  retryRegenerate,
}: {
  asset: AssetDetail | null;
  /** 详情读取失败的原因（#5982 P0）：非 null 时正文换错误态并给重试出口。 */
  detailError?: string | null;
  onClose: () => void;
  /** 把同参数 / 换种子预填载荷送入「测试模型」页；不传则重生成按钮禁用。 */
  onRegenerate?: ((payload: AssetRegeneratePrefill) => void) | undefined;
  /** 重试详情查询（#5982 P0）：由 hook 侧调 `detailQ.refetch`；不传则不渲染重试钮。 */
  onRetry?: (() => void) | undefined;
  /** 弹层开关：详情 id 非空才开——查询的 pending 态不能当开关（未点开时
   *  React Query 的 disabled 查询恒为 pending，按它算会把弹窗永开）。 */
  open: boolean;
  /** 重生成计划读取失败原因；null = 无失败。 */
  regenerateError?: string | null;
  regenerateLoading?: boolean;
  /** 服务端按快照 + 当前工作流算出的重生成计划（逐字段对照 + 预填载荷）。 */
  regeneratePlan?: AssetRegeneratePlan | null;
  /** 重试读取重生成计划。 */
  retryRegenerate?: (() => void) | undefined;
}) => {
  const params = asset?.params ?? null;
  /* 精灵图序列（ISSUE #6613）：资产继承任务 `params`，所以特效微调出来的资产
   * 带着 `params.sprite`；读得出才播，读不出照旧当普通图片。 */
  const sprite = readSpriteSheetParams(params);
  const paramRows = deriveAssetParamRows(params, { workflowName: asset?.workflowName ?? null });
  /* 徽标 / 表格 / 尾注共用同一个口径（#5982 P1-b）：只看 `deriveAssetParamRows` 的
     实际行数，而不是 `asset.params !== null` —— 后者对 `{}` 或只含空串值的 params
     也判「参数完整」，与右侧「没有保存生成参数」同时出现就是相反结论。 */
  const hasParams = paramRows.length > 0;
  /* 重生成计划明确判不可重生成时，徽标不能继续承诺「可复现」；
   * 计划尚未到位（null）时保持原措辞。 */
  const regenerateBlocked = hasParams && regeneratePlan !== null && !regeneratePlan.canRegenerate;
  const headerDescription = detailHeaderDescription(asset, detailError);

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-3xl overflow-x-hidden overflow-y-auto">
        <DialogHeader>
          <DialogTitle>资产详情</DialogTitle>
          <DialogDescription>{headerDescription}</DialogDescription>
        </DialogHeader>
        {detailError === null ? (
          asset === null ? (
            <AssetDetailSkeleton />
          ) : (
            <AssetDetailContent
              asset={asset}
              hasParams={hasParams}
              onRegenerate={onRegenerate}
              paramRows={paramRows}
              params={params}
              regenerateBlocked={regenerateBlocked}
              regenerateError={regenerateError}
              regenerateLoading={regenerateLoading}
              regeneratePlan={regeneratePlan}
              retryRegenerate={retryRegenerate}
              sprite={sprite}
            />
          )
        ) : (
          <AssetDetailErrorState detailError={detailError} onClose={onClose} onRetry={onRetry} />
        )}
      </DialogContent>
    </Dialog>
  );
};
