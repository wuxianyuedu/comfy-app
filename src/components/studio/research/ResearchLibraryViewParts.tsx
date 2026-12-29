"use client";

/* 调研页共用视图拆出的展示分区：五步流程条、结果区（工具栏 + 结果卡网格）、
 * 多模型横评。取数与生成逻辑仍在 useResearchLibrary，这里只接收 config /
 * controller 与既有回调。 */
import { Fragment, type ReactNode } from "react";

import {
  ResearchResultCard,
  type ResearchResultMeta,
} from "~/components/studio/assets/ResearchResultCard";
import {
  ResearchResultToolbar,
  type ResearchToolbarResult,
} from "~/components/studio/research/ResearchResultToolbar";
import type {
  ResearchLibraryConfig,
  ResearchLibraryController,
  ResearchResult,
} from "./hooks/use-research-library";
import type { WorkspaceView } from "~/components/studio/panels/NavItems";
import type { AssetCategoryKey } from "~/components/studio/assets/asset-categories";
import type { ResearchPreset } from "./research-preset-types";

export type ResearchLibraryViewConfig<P extends ResearchPreset> = ResearchLibraryConfig<P> & {
  /** 可选的用户补充词输入；只在本页需要「镜头 / 材质 / 节奏」时打开。 */
  allowPromptNote?: boolean;
  /** 资产库分类（服饰 / 装饰归 character，特效归 effect）。 */
  category: AssetCategoryKey;
  /** 底部说明。 */
  footnote: string;
  /** 预设 → 分类键；与 `groups` 同时出现时才按分类过滤。 */
  groupOf?: (preset: P) => string;
  /** 分类筛选标签；缺省 = 不分栏。 */
  groups?: ReadonlyArray<{ key: string; label: string }>;
  /** 一行预设的称呼，如「服饰」「装饰」「特效」。 */
  itemLabel: string;
  /** 预设结构化详情行（特效库展示阶段 / 运动 / 粒子 / 时长等）。 */
  presetDetails?: (preset: P) => string;
  /** 2D 特效等页面的制作流程说明；缺省不渲染。 */
  processSteps?: ReadonlyArray<{ description: string; title: string }>;
  /** 可选的结构化生成参数控件（序列帧等扩展用）。 */
  renderGenerationControls?: (controller: ResearchLibraryController<P>) => ReactNode;
  /** 可选的结果卡渲染（精灵图网格等扩展用）。 */
  renderResult?: (input: {
    onAddToLibrary: (result: ResearchResultMeta) => void;
    onCancel: (id: string) => void;
    /** 单条重试（与默认卡同形）；生成中不传。 */
    onRetry?: (() => void) | undefined;
    preset: P;
    result?: ResearchResult | undefined;
  }) => ReactNode;
  /** 搜索框占位文案。 */
  searchPlaceholder: string;
  /** 侧栏标题用的视图 id。 */
  view: WorkspaceView;
};

type ResearchLibraryProcessStepsProps = {
  itemLabel: string;
  processSteps: ReadonlyArray<{ description: string; title: string }>;
  showCards: boolean;
};

/** 五步流程条：空态 / 首次进入展开成五格卡，有内容后收成一行「A → B → …」提示。 */
export const ResearchLibraryProcessSteps = ({
  itemLabel,
  processSteps,
  showCards,
}: ResearchLibraryProcessStepsProps) => {
  if (processSteps.length === 0) {
    return null;
  }
  if (showCards) {
    return (
      <ol
        aria-label={`${itemLabel}制作流程`}
        className="border-border bg-subtle/30 mb-4 grid gap-2 rounded-xl border p-3 sm:grid-cols-2 xl:grid-cols-5"
      >
        {processSteps.map((step, index) => (
          <li className="flex min-w-0 items-start gap-2" key={step.title}>
            <span className="bg-subtle text-primary-strong text-2xs flex size-5 shrink-0 items-center justify-center rounded-full font-semibold tabular-nums">
              {index + 1}
            </span>
            <span className="min-w-0">
              <span className="text-ink block text-xs font-medium">{step.title}</span>
              <span className="text-ink-soft text-2xs mt-0.5 block leading-snug">
                {step.description}
              </span>
            </span>
          </li>
        ))}
      </ol>
    );
  }
  return (
    <p
      className="text-ink-muted text-2xs mb-4 flex flex-wrap items-center gap-1"
      data-testid="process-steps-compact"
    >
      {processSteps.map((step, index) => (
        <Fragment key={step.title}>
          {index > 0 ? <span aria-hidden>→</span> : null}
          <span>{step.title}</span>
        </Fragment>
      ))}
    </p>
  );
};

type ResearchLibraryResultsProps<P extends ResearchPreset> = {
  compare: boolean;
  config: ResearchLibraryViewConfig<P>;
  controller: ResearchLibraryController<P>;
  onAddToLibrary: (result: ResearchResultMeta) => void;
  onBatchAdd: (items: ReadonlyArray<ResearchToolbarResult>) => void;
  onCompareChange: (value: boolean) => void;
  onSaveRecipe: (presetName: string, result: Partial<ResearchResultMeta>) => void;
};

/** 勾选预设的结果区：批量动作条 + 结果卡网格（并排对比时切两列）。 */
export const ResearchLibraryResults = <P extends ResearchPreset>({
  compare,
  config,
  controller: c,
  onAddToLibrary,
  onBatchAdd,
  onCompareChange,
  onSaveRecipe,
}: ResearchLibraryResultsProps<P>) => {
  /* 工具栏读数：成品格（有 url）与失败格计数，都只看当前勾选的那批。 */
  const doneResults = c.selectedPresets
    .map((preset) => ({ preset, result: c.results[preset.id] }))
    .filter(
      (item): item is { preset: P; result: ResearchResult } =>
        item.result?.status === "done" && item.result.url !== undefined,
    );
  const failedCount = c.selectedPresets.filter(
    (preset) => c.results[preset.id]?.status === "failed",
  ).length;

  if (c.selectedPresets.length === 0) {
    return null;
  }
  return (
    <>
      <ResearchResultToolbar
        compare={compare}
        done={doneResults.map(({ preset, result }) => ({
          generationParams: result.generationParams,
          key: preset.id,
          modelName: result.modelName,
          name: preset.name,
          negativePrompt: result.negativePrompt,
          prompt: result.prompt,
          taskId: result.taskId,
          url: result.url,
        }))}
        failedCount={failedCount}
        generating={c.generating}
        onBatchAdd={onBatchAdd}
        onCompareChange={onCompareChange}
        onRetryFailed={() => {
          void c.retryFailed?.();
        }}
        retryFailed={c.retryFailed !== undefined}
      />
      <div
        className={
          compare ? "grid gap-3 md:grid-cols-2" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        }
      >
        {c.selectedPresets.map((preset) => {
          const result = c.results[preset.id];
          return (
            <Fragment key={preset.id}>
              {config.renderResult === undefined ? (
                <ResearchResultCard
                  id={preset.id}
                  imageLabel={`${preset.name} ${config.itemLabel}`}
                  name={preset.name}
                  onAddToLibrary={onAddToLibrary}
                  onCancel={(id) => {
                    void c.cancelOne(id);
                  }}
                  {...(c.generating
                    ? {}
                    : {
                        onRetry: () => {
                          if (c.retryOne === undefined) {
                            void c.generate();
                            return;
                          }
                          void c.retryOne(preset.id);
                        },
                      })}
                  onSaveRecipe={() => {
                    onSaveRecipe(preset.name, result ?? {});
                  }}
                  {...(result === undefined ? {} : { result })}
                />
              ) : (
                config.renderResult({
                  onAddToLibrary,
                  onCancel: (id) => {
                    void c.cancelOne(id);
                  },
                  onRetry: c.generating
                    ? undefined
                    : () => {
                        if (c.retryOne === undefined) {
                          void c.generate();
                          return;
                        }
                        void c.retryOne(preset.id);
                      },
                  preset,
                  result,
                })
              )}
            </Fragment>
          );
        })}
      </div>
    </>
  );
};

type ResearchLibraryEvalProps<P extends ResearchPreset> = {
  compare: boolean;
  controller: ResearchLibraryController<P>;
  onAddToLibrary: (result: ResearchResultMeta) => void;
  onSaveRecipe: (presetName: string, result: Partial<ResearchResultMeta>) => void;
};

/** 多模型横评：同一批预设 × 各勾选模型各出一张，卡名带模型。 */
export const ResearchLibraryEval = <P extends ResearchPreset>({
  compare,
  controller: c,
  onAddToLibrary,
  onSaveRecipe,
}: ResearchLibraryEvalProps<P>) => {
  if ((c.evalCells?.length ?? 0) === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-ink text-sm font-semibold">多模型横评</p>
      <div
        className={
          compare ? "grid gap-3 md:grid-cols-2" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        }
      >
        {c.evalCells?.map((cell) => {
          const result = c.results[cell.key];
          return (
            <ResearchResultCard
              id={cell.key}
              imageLabel={`${cell.label} 横评`}
              key={cell.key}
              name={cell.label}
              onAddToLibrary={onAddToLibrary}
              onCancel={(id) => {
                void c.cancelOne(id);
              }}
              {...(c.generating
                ? {}
                : {
                    onRetry: () => {
                      void c.retryOne?.(cell.key);
                    },
                  })}
              onSaveRecipe={() => {
                onSaveRecipe(cell.label, result ?? {});
              }}
              {...(result === undefined ? {} : { result })}
            />
          );
        })}
      </div>
    </div>
  );
};
