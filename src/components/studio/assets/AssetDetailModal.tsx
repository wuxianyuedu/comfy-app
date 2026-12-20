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
import { useState } from "react";
import { Check, Copy } from "lucide-react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { KeyValueRows } from "~/components/ui/key-value-rows";
import { ViewableImage } from "~/components/ui/image-viewer";
import { Skeleton } from "~/components/ui/skeleton";
import { ViewableVideo } from "~/components/ui/video-viewer";
import { copyFailureText, useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { SpriteSequenceView } from "~/components/studio/effects/SpriteSheetPreview";
import { isPlainRecord } from "~/lib/is-record";
import { readSpriteSheetParams } from "~/lib/media/sprite-sheet-params";
import { cn } from "~/lib/utils";

import { assetCategoryLabel, assetScopeLabel, deriveAssetParamRows } from "./asset-categories";
import type { AssetDetail } from "./hooks/use-asset-library";
import { isReferenceRecipe, referencePromptOf, type ReferenceRecipe } from "./reference-recipe";

export const AssetDetailModal = ({
  asset,
  detailError = null,
  onClose,
  onRetry,
  open,
}: {
  asset: AssetDetail | null;
  /** 详情读取失败的原因（#5982 P0）：非 null 时正文换错误态并给重试出口。 */
  detailError?: string | null;
  onClose: () => void;
  /** 重试详情查询（#5982 P0）：由 hook 侧调 `detailQ.refetch`；不传则不渲染重试钮。 */
  onRetry?: () => void;
  /** 弹层开关：详情 id 非空才开——查询的 pending 态不能当开关（未点开时
   *  React Query 的 disabled 查询恒为 pending，按它算会把弹窗永开）。 */
  open: boolean;
}) => {
  const [paramCopied, setParamCopied] = useState(false);
  const [paramCopyFailed, setParamCopyFailed] = useState(false);
  const [recipeCopied, setRecipeCopied] = useState(false);
  const [recipeCopyFailed, setRecipeCopyFailed] = useState(false);
  /* 两枚复制各自接一份 useCopyFeedback：成功 / 失败都就地落到行内 alert，
     剪贴板被拒不再静默（#5982 P1-a）。 */
  const copyParam = useCopyFeedback({
    onFailure: () => {
      setParamCopied(false);
      setParamCopyFailed(true);
    },
    onSuccess: () => {
      setParamCopyFailed(false);
      setParamCopied(true);
    },
  });
  const copyRecipePrompt = useCopyFeedback({
    onFailure: () => {
      setRecipeCopied(false);
      setRecipeCopyFailed(true);
    },
    onSuccess: () => {
      setRecipeCopyFailed(false);
      setRecipeCopied(true);
    },
  });

  const params = asset?.params ?? null;
  /* 精灵图序列（ISSUE #6613）：资产继承任务 `params`，所以特效微调出来的资产
   * 带着 `params.sprite`；读得出才播，读不出照旧当普通图片。 */
  const sprite = readSpriteSheetParams(params);
  const paramRows = deriveAssetParamRows(params, { workflowName: asset?.workflowName ?? null });
  /* 徽标 / 表格 / 尾注共用同一个口径（#5982 P1-b）：只看 `deriveAssetParamRows` 的
     实际行数，而不是 `asset.params !== null` —— 后者对 `{}` 或只含空串值的 params
     也判「参数完整」，与右侧「没有保存生成参数」同时出现就是相反结论。 */
  const hasParams = paramRows.length > 0;
  /* 结构化参考配方随 `asset.params.referenceRecipe` 入库（ISSUE #5311）：形状不合法就
   * 当没有，不让外部 JSON 把详情面板带崩。 */
  const rawRecipe = isPlainRecord(params) ? params.referenceRecipe : undefined;
  const recipe: ReferenceRecipe | null = isReferenceRecipe(rawRecipe) ? rawRecipe : null;

  const headerDescription =
    detailError === null
      ? asset === null
        ? "正在读取资产…"
        : `${assetCategoryLabel(asset.category)} · ${assetScopeLabel(asset.scope)}`
      : "读取失败";

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>资产详情</DialogTitle>
          <DialogDescription>{headerDescription}</DialogDescription>
        </DialogHeader>
        {detailError === null ? (
          asset === null ? (
            /* 加载态与真实两列布局同形（#5982 P2-a）：不再一行居中文字冒充整个视图。 */
            <div className="flex flex-col gap-5 sm:flex-row">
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
          ) : (
            <div className="flex flex-col gap-5 sm:flex-row">
              {/* ── 左列：方形预览 + 名称与归属 ── */}
              <div className="flex w-full shrink-0 flex-col gap-2 sm:w-2/5">
                <div className="bg-panel-deep aspect-square w-full overflow-hidden rounded-xl">
                  {asset.mediaType === "video" ? (
                    <ViewableVideo
                      alt={asset.name}
                      className="h-full w-full object-cover"
                      label={asset.name}
                      src={asset.localPath}
                    />
                  ) : asset.mediaType === "image" ? (
                    <ViewableImage
                      alt={asset.name}
                      className="h-full w-full object-cover"
                      label={asset.name}
                      src={asset.localPath}
                    />
                  ) : (
                    <span className="text-ink-fainter flex size-full items-center justify-center text-sm">
                      {asset.mediaType === "audio" ? "音频资产" : "文档资产"}
                    </span>
                  )}
                </div>
                {/* 精灵图序列（ISSUE #6613）：特效资产就是一张精灵图，方形预览只看得到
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
                    hasParams
                      ? "bg-success/15 text-success-strong"
                      : "bg-warning-soft text-warning-strong",
                  )}
                >
                  {hasParams ? "● 参数完整 · 可复现" : "● 缺生成参数"}
                </span>
              </div>
              {/* ── 右列：完整生成参数 ── */}
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                <div className="flex items-center gap-2">
                  <p className="text-ink-soft text-sm font-semibold">完整生成参数</p>
                  {hasParams && (
                    <span className="bg-success/15 text-success-strong text-2xs rounded-full px-2 py-0.5 font-medium">
                      ● 随时可 1:1 重新生成
                    </span>
                  )}
                </div>
                {hasParams ? (
                  <KeyValueRows
                    items={paramRows.map((row) => ({ key: row.label, value: row.value }))}
                    layout="rows"
                  />
                ) : (
                  <p className="text-ink-muted text-sm">
                    这份资产没有保存生成参数（例如手工上传的文件）。
                  </p>
                )}
                {hasParams ? (
                  <p className="text-ink-fainter flex items-center gap-1.5 text-xs">
                    <Check aria-hidden className="size-4" />
                    以上参数随资产一同保存，任何时候都可 1:1 重新生成
                  </p>
                ) : (
                  <p className="text-warning-strong text-xs">没有保存生成参数，无法 1:1 复现。</p>
                )}
                {hasParams && (
                  <div className="flex flex-col items-start gap-1">
                    <Button
                      className="border-border bg-subtle text-ink-strong hover:bg-surface-2 w-fit rounded-lg px-3"
                      onClick={() => {
                        copyParam(JSON.stringify(params ?? {}, null, 2));
                      }}
                      size="xs"
                      variant="outline"
                    >
                      <Copy aria-hidden className="size-4" data-icon="inline-start" />
                      {paramCopied ? "已复制" : "复制参数 JSON"}
                    </Button>
                    {paramCopyFailed && (
                      <p className="text-ink-faint text-2xs" role="alert">
                        {copyFailureText("参数 JSON")}
                      </p>
                    )}
                  </div>
                )}
                {recipe !== null && (
                  <div
                    className="border-border bg-subtle/40 flex flex-col gap-2 rounded-xl border p-3"
                    data-component="asset-reference-recipe"
                  >
                    <p className="text-ink-soft text-sm font-semibold">参考素材配方</p>
                    <ul className="text-ink-muted flex flex-col gap-1 text-xs">
                      {recipe.slots.map((slot, index) => (
                        <li key={`${slot.role}-${index}`}>
                          {slot.role === "pose"
                            ? "姿势"
                            : slot.role === "portrait"
                              ? "人像"
                              : slot.role === "costume"
                                ? "服装"
                                : "附加参考"}
                          ：{slot.label}
                          {slot.useDepth === true && (
                            <span className="text-2xs ml-1 opacity-70">· 深度位</span>
                          )}
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-col items-start gap-1">
                      <Button
                        className="border-border bg-subtle text-ink-strong hover:bg-surface-2 w-fit rounded-lg px-3"
                        onClick={() => {
                          copyRecipePrompt(referencePromptOf(recipe).positive);
                        }}
                        size="xs"
                        variant="outline"
                      >
                        <Copy aria-hidden className="size-4" data-icon="inline-start" />
                        {recipeCopied ? "已复制" : "复制参考提示词"}
                      </Button>
                      {recipeCopyFailed && (
                        <p className="text-ink-faint text-2xs" role="alert">
                          {copyFailureText("参考提示词")}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )
        ) : (
          /* 读取失败 ≠ 停在「读取中…」（#5982 P0）：错误就地给「为什么 + 怎么重试」，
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
        )}
      </DialogContent>
    </Dialog>
  );
};
