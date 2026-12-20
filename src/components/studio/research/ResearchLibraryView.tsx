"use client";

/**
 * 调研页（服饰库 / 装饰库）的共用视图（规范 17 §17.2 第④层：只做组合，不碰取数）。
 *
 * 脸库与风格库各自保留了历史布局；新两页的差异只有文案与分类，所以共用这一份
 * 实现，避免再写出一对逐行重合的孪生视图（硬规则 20）。生成 / 复制 / 取消 /
 * 加入资产库的动作全部交给 `useResearchLibrary` 与共享结果卡。
 */
import { Fragment, useState, type ReactNode } from "react";
import { Sparkles } from "lucide-react";

import { AddToAssetLibraryDialog } from "~/components/studio/assets/AddToAssetLibraryDialog";
import {
  ResearchResultToolbar,
  type ResearchToolbarResult,
} from "~/components/studio/research/ResearchResultToolbar";
import { ResearchPrefsPanel } from "~/components/studio/research/ResearchPrefsPanel";
import {
  RESEARCH_ASPECT_KEY,
  RESEARCH_RESOLUTION_KEY,
} from "~/components/studio/research/research-size";
import { saveRecipe, type ResearchRecipe } from "~/components/studio/research/research-prefs-store";
import type { AssetCandidate } from "~/components/studio/assets/hooks/use-asset-library";
import {
  buildResearchLibraryTarget,
  ResearchResultCard,
  type ResearchLibraryTarget,
  type ResearchResultMeta,
} from "~/components/studio/assets/ResearchResultCard";
import { DocumentFrame } from "~/components/studio/ViewContainer";
import { pageHeaderTitle, type WorkspaceView } from "~/components/studio/NavItems";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { PageHeader } from "~/components/ui/page-header";
import type { AssetCategoryKey } from "~/components/studio/assets/asset-categories";

import { ResearchGeneratePanel } from "./ResearchGeneratePanel";
import { ResearchPresetSidebar } from "./ResearchPresetSidebar";
import type {
  ResearchLibraryConfig,
  ResearchLibraryController,
  ResearchResult,
} from "./hooks/use-research-library";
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
    onRetry?: () => void;
    preset: P;
    result?: ResearchResult;
  }) => ReactNode;
  /** 搜索框占位文案。 */
  searchPlaceholder: string;
  /** 侧栏标题用的视图 id。 */
  view: WorkspaceView;
};

export const ResearchLibraryView = <P extends ResearchPreset>({
  config,
  controller: c,
}: {
  config: ResearchLibraryViewConfig<P>;
  controller: ResearchLibraryController<P>;
}) => {
  const [libraryTarget, setLibraryTarget] = useState<ResearchLibraryTarget>(null);
  /* 批量动作条（维度 C）：对比开关与批量入库目标（本地任务号 + 远端候选混装）。 */
  const [compare, setCompare] = useState(false);
  const [batchTarget, setBatchTarget] = useState<{
    candidates: Array<AssetCandidate>;
    taskIds: Array<string>;
  } | null>(null);
  const addToLibrary = (result: Parameters<typeof buildResearchLibraryTarget>[0]) => {
    setLibraryTarget(buildResearchLibraryTarget(result, config.category));
  };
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
  const handleBatchAdd = (items: ReadonlyArray<ResearchToolbarResult>) => {
    const withUrl = items.filter(
      (item): item is ResearchToolbarResult & { url: string } =>
        item.url !== undefined && (item.taskId === undefined || item.taskId === ""),
    );
    const withTask = items.filter(
      (item): item is ResearchToolbarResult & { taskId: string } =>
        item.taskId !== undefined && item.taskId !== "",
    );
    setBatchTarget({
      candidates: withUrl.map((item) => ({
        category: config.category,
        ...(item.generationParams === undefined ? {} : { params: { ...item.generationParams } }),
        ...(item.modelName === undefined ? {} : { modelName: item.modelName }),
        ...(item.negativePrompt === undefined ? {} : { negativePrompt: item.negativePrompt }),
        prompt: item.prompt ?? "",
        sourceUrl: item.url,
      })),
      taskIds: withTask.map((item) => item.taskId),
    });
  };
  /* 配方沉淀（维度 D）：结果卡一键存当前格配方；面板「存配方」存整批拼好的提示词。
     回填 = 提示词写进补充词、模型与尺寸各回各的控件。 */
  const libraryKey = config.libraryKey ?? "";
  const saveResultRecipe = (presetName: string, result: Partial<ResearchResultMeta>) => {
    if (libraryKey === "") {
      return;
    }
    saveRecipe(libraryKey, {
      ...(result.generationParams?.[RESEARCH_ASPECT_KEY] === undefined
        ? {}
        : { aspectRatio: result.generationParams[RESEARCH_ASPECT_KEY] }),
      ...(result.modelName === undefined ? {} : { modelName: result.modelName }),
      name: presetName,
      prompt: result.prompt ?? "",
      ...(result.generationParams?.[RESEARCH_RESOLUTION_KEY] === undefined
        ? {}
        : { resolution: result.generationParams[RESEARCH_RESOLUTION_KEY] }),
    });
  };
  const applyRecipe = (recipe: ResearchRecipe) => {
    if (recipe.aspectRatio !== undefined) {
      c.setGenerationParam?.(RESEARCH_ASPECT_KEY, recipe.aspectRatio);
    }
    if (recipe.resolution !== undefined) {
      c.setGenerationParam?.(RESEARCH_RESOLUTION_KEY, recipe.resolution);
    }
    c.setPromptNote?.(recipe.prompt);
    /* 远端候选的取值就是模型名；本地工作流格没有模型名，回填后需重选模型。 */
    if (recipe.modelName !== undefined && recipe.modelName !== "") {
      c.setModelSelection({ mode: "T2I", model: recipe.modelName });
    }
  };
  const saveCurrentRecipe = (name: string) => {
    if (libraryKey === "") {
      return;
    }
    saveRecipe(libraryKey, {
      ...(c.generationParams?.[RESEARCH_ASPECT_KEY] === undefined
        ? {}
        : { aspectRatio: c.generationParams[RESEARCH_ASPECT_KEY] }),
      modelName: c.modelSelection.model,
      name,
      prompt: c.prompt,
      ...(c.generationParams?.[RESEARCH_RESOLUTION_KEY] === undefined
        ? {}
        : { resolution: c.generationParams[RESEARCH_RESOLUTION_KEY] }),
    });
  };
  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="full"
    >
      <PageHeader srTitle={pageHeaderTitle(config.view)} />

      {/* 五步流程条（#5936 P2，§3.16.2 第 3 条）：不再常驻首屏最上方把主操作挤到
          第一屏以下。默认收成一行「A → B → …」提示；只在空态 / 首次进入（还没选任何
          预设、也还没结果）时展开成五格卡。 */}
      {config.processSteps !== undefined && config.processSteps.length > 0 ? (
        c.selectedPresets.length === 0 && Object.keys(c.results).length === 0 ? (
          <ol
            aria-label={`${config.itemLabel}制作流程`}
            className="border-border bg-subtle/30 mb-4 grid gap-2 rounded-xl border p-3 sm:grid-cols-2 xl:grid-cols-5"
          >
            {config.processSteps.map((step, index) => (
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
        ) : (
          <p
            className="text-ink-muted text-2xs mb-4 flex flex-wrap items-center gap-1"
            data-testid="process-steps-compact"
          >
            {config.processSteps.map((step, index) => (
              <Fragment key={step.title}>
                {index > 0 ? <span aria-hidden>→</span> : null}
                <span>{step.title}</span>
              </Fragment>
            ))}
          </p>
        )
      ) : null}

      <div className="flex flex-col gap-5 lg:flex-row">
        <ResearchPresetSidebar config={config} controller={c} />

        <section className="flex min-w-0 flex-1 flex-col gap-3">
          <ResearchGeneratePanel config={config} controller={c} />
          {libraryKey !== "" && (
            <ResearchPrefsPanel
              itemLabel={config.itemLabel}
              libraryKey={libraryKey}
              onApplyRecipe={applyRecipe}
              onApplySelection={(presetIds) => {
                if (c.selectVisible !== undefined) {
                  c.selectVisible([...presetIds]);
                  return;
                }
                for (const id of presetIds) {
                  if (!c.selectedIds.includes(id)) {
                    c.togglePreset(id);
                  }
                }
              }}
              onSaveCurrentRecipe={saveCurrentRecipe}
              selectedIds={c.selectedIds}
            />
          )}

          {c.selectedPresets.length > 0 ? (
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
                onBatchAdd={handleBatchAdd}
                onCompareChange={setCompare}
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
                {c.selectedPresets.map((preset) => (
                  <Fragment key={preset.id}>
                    {config.renderResult === undefined ? (
                      <ResearchResultCard
                        id={preset.id}
                        imageLabel={`${preset.name} ${config.itemLabel}`}
                        name={preset.name}
                        onAddToLibrary={addToLibrary}
                        onCancel={(id) => {
                          void c.cancelOne(id);
                        }}
                        onRetry={
                          c.generating
                            ? undefined
                            : () => {
                                if (c.retryOne === undefined) {
                                  void c.generate();
                                  return;
                                }
                                void c.retryOne(preset.id);
                              }
                        }
                        onSaveRecipe={() => {
                          saveResultRecipe(preset.name, c.results[preset.id] ?? {});
                        }}
                        result={c.results[preset.id]}
                      />
                    ) : (
                      config.renderResult({
                        onAddToLibrary: addToLibrary,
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
                        result: c.results[preset.id],
                      })
                    )}
                  </Fragment>
                ))}
              </div>
            </>
          ) : null}

          {/* 多模型横评（维度 C）：同一批预设 × 各勾选模型各出一张，卡名带模型。 */}
          {(c.evalCells?.length ?? 0) > 0 ? (
            <div className="flex flex-col gap-3">
              <p className="text-ink text-sm font-semibold">多模型横评</p>
              <div
                className={
                  compare ? "grid gap-3 md:grid-cols-2" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
                }
              >
                {c.evalCells?.map((cell) => (
                  <ResearchResultCard
                    id={cell.key}
                    imageLabel={`${cell.label} 横评`}
                    key={cell.key}
                    name={cell.label}
                    onAddToLibrary={addToLibrary}
                    onCancel={(id) => {
                      void c.cancelOne(id);
                    }}
                    onRetry={
                      c.generating
                        ? undefined
                        : () => {
                            void c.retryOne?.(cell.key);
                          }
                    }
                    onSaveRecipe={() => {
                      saveResultRecipe(cell.label, c.results[cell.key] ?? {});
                    }}
                    result={c.results[cell.key]}
                  />
                ))}
              </div>
            </div>
          ) : null}

          <p className="text-ink-soft flex items-center gap-1.5 text-xs">
            <Sparkles aria-hidden="true" className="size-4" />
            {config.footnote}
          </p>
        </section>
      </div>

      <AddToAssetLibraryDialog
        candidate={
          libraryTarget !== null && "candidate" in libraryTarget ? libraryTarget.candidate : null
        }
        candidates={batchTarget?.candidates ?? null}
        onClose={() => {
          setLibraryTarget(null);
          setBatchTarget(null);
        }}
        taskId={libraryTarget !== null && "taskId" in libraryTarget ? libraryTarget.taskId : null}
        taskIds={batchTarget?.taskIds ?? null}
      />
    </DocumentFrame>
  );
};
