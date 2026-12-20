"use client";

/**
 * 调研页（脸库 / 风格库）生成结果卡的**唯一实现**（ISSUE #5114）。
 * 两页的卡结构完全相同——图片 + 状态 + 取消 + 加入资产库；差异只有分类
 * （character / style）与图片说明文案，由调用处传进来。共享件里不碰任何一侧的
 * 取数或传输层（规范 17 §17.2 / §18.4）。
 */
import type { ReactNode } from "react";
import { FolderPlus, WandSparkles } from "lucide-react";

import { Button } from "~/components/ui/button";
import { ViewableImage } from "~/components/ui/image-viewer";
import { Skeleton } from "~/components/ui/skeleton";
import { TruncatedText } from "~/components/ui/truncated-text";
import { describeResearchSize } from "~/components/studio/research/research-size";

import type { AssetCandidate } from "./hooks/use-asset-library";
import type { AssetCategoryKey } from "./asset-categories";

/** 两页结果的最小公共形状（各自的 Result 是它的超集）。 */
export type ResearchResultMeta = {
  error?: string;
  /** 生成本次结果时的结构化参数快照（配方行的尺寸取自它）。 */
  generationParams?: Readonly<Record<string, string>>;
  modelName?: string;
  negativePrompt?: string;
  prompt?: string;
  status: "pending" | "cancelling" | "cancelled" | "done" | "failed";
  taskId?: string;
  url?: string;
};

/** 入库弹窗的目标：本地带 taskId，远端带 URL + 提示词等元数据。 */
export type ResearchLibraryTarget = { candidate: AssetCandidate } | { taskId: string } | null;

/** 把一格生成结果折成弹窗目标；分类由调用页决定（脸 = character / 画风 = style）。 */
export function buildResearchLibraryTarget(
  result: ResearchResultMeta,
  category: AssetCategoryKey,
): ResearchLibraryTarget {
  if (result.taskId !== undefined) {
    return { taskId: result.taskId };
  }
  if (result.url === undefined) {
    return null;
  }
  return {
    candidate: {
      category,
      ...(result.modelName === undefined ? {} : { modelName: result.modelName }),
      ...(result.negativePrompt === undefined ? {} : { negativePrompt: result.negativePrompt }),
      prompt: result.prompt ?? "",
      sourceUrl: result.url,
    },
  };
}

export const ResearchResultCard = ({
  id,
  imageLabel,
  mediaActions,
  name,
  onAddToLibrary,
  onCancel,
  onRetry,
  onSaveRecipe,
  renderMedia,
  result,
}: {
  id: string;
  imageLabel: string;
  mediaActions?: ReactNode;
  name: string;
  onAddToLibrary: (result: ResearchResultMeta) => void;
  onCancel: (id: string) => void;
  /** 失败卡的重试出口：按当前勾选与配方重跑（#5933）。 */
  onRetry?: () => void;
  /** 把这格的配方（提示词 / 模型 / 尺寸）沉淀到本机（维度 D）；不给则不显示。 */
  onSaveRecipe?: () => void;
  renderMedia?: (result: ResearchResultMeta) => ReactNode;
  result?: ResearchResultMeta;
}) => {
  const running = result?.status === "pending" || result?.status === "cancelling";
  /* 配方行（维度 B · Stage 2）：模型 / 尺寸至少有一项才出现；提示词有才跟一行。
     数据来自生成时的参数快照，预览与重试都不必回翻生成面板。 */
  const recipeSize =
    result === undefined ? null : describeResearchSize(result.generationParams ?? {});
  const showRecipe =
    result?.status === "done" && (result.modelName !== undefined || recipeSize !== null);
  return (
    <div className="border-border bg-subtle/40 flex min-w-0 flex-col gap-2 rounded-xl border p-3">
      <div className="flex items-center justify-between gap-2">
        <TruncatedText className="truncate text-sm font-medium">{name}</TruncatedText>
        {result?.status === "pending" && <span className="text-ink-muted text-xs">生成中…</span>}
        {result?.status === "cancelling" && <span className="text-ink-muted text-xs">取消中…</span>}
        {result?.status === "cancelled" && <span className="text-ink-muted text-xs">已取消</span>}
        {result?.status === "done" && <span className="text-success-strong text-xs">已完成</span>}
        {result?.status === "failed" && <span className="text-destructive text-xs">失败</span>}
      </div>
      {running ? (
        <div className="flex flex-wrap items-center gap-2">
          {/* 可见文字是「取消生成」：可访问名**必须把它整段包含**（WCAG 2.5.3
              「label in name」）—— 语音控制用户念的是屏幕上那四个字。名字里再加上
              是哪一格（`name`），同名多卡时才分得开（#6089）。 */}
          <Button
            aria-label={`取消生成：${name}`}
            disabled={result.taskId === undefined || result.status === "cancelling"}
            onClick={() => {
              onCancel(id);
            }}
            size="xs"
            variant="outline"
          >
            取消生成
          </Button>
          {result.taskId === undefined ? (
            <span className="text-ink-muted text-2xs">远端通道不可取消</span>
          ) : null}
        </div>
      ) : null}
      {result?.status === "done" && result.url ? (
        <>
          {renderMedia === undefined ? (
            <ViewableImage
              alt={`${name} 生成结果`}
              className="max-h-96 w-full object-contain"
              label={imageLabel}
              src={result.url}
            />
          ) : (
            renderMedia(result)
          )}
          {mediaActions}
          {showRecipe ? (
            <div className="text-ink-muted text-2xs flex min-w-0 flex-col gap-0.5">
              <TruncatedText className="truncate">
                {`配方：${[result.modelName, recipeSize]
                  .filter((part) => part !== undefined && part !== null)
                  .join(" · ")}`}
              </TruncatedText>
              {result.prompt !== undefined && result.prompt !== "" && (
                <TruncatedText className="truncate">{`提示词：${result.prompt}`}</TruncatedText>
              )}
            </div>
          ) : null}
          {/* 同一条 2.5.3：可见文字「加入资产库」原样在名字里打头。 */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              aria-label={`加入资产库：${name}`}
              onClick={() => {
                onAddToLibrary(result);
              }}
              size="xs"
              variant="outline"
            >
              <FolderPlus aria-hidden data-icon="inline-start" size={16} />
              加入资产库
            </Button>
            {onSaveRecipe !== undefined && (
              <Button onClick={onSaveRecipe} size="xs" variant="outline">
                <WandSparkles aria-hidden data-icon="inline-start" size={16} />
                存为配方
              </Button>
            )}
          </div>
        </>
      ) : result?.status === "failed" ? (
        /* 失败就地给「为什么 + 怎么重试」（#5936 P2，§3.16.2 第 8 条）：
           原因 + 可点的「按同配方重试」（#5933）。 */
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-destructive text-xs leading-relaxed">
            生成失败：{result.error ?? "未知错误"}。
          </p>
          {onRetry !== undefined && (
            <Button onClick={onRetry} size="xs" variant="outline">
              按同配方重试
            </Button>
          )}
        </div>
      ) : (
        /* 加载态与成品同形（#5936 P2，§3.16.2 第 8 条）：用占位尺寸的骨架网格，
           不再居中星标冒充等待。 */
        <div className="flex h-48 w-full items-center justify-center rounded-lg">
          <Skeleton className="bg-muted h-full w-full rounded-lg" />
        </div>
      )}
    </div>
  );
};
