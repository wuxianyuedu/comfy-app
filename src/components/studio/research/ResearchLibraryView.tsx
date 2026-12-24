"use client";

/**
 * 调研页（服饰库 / 装饰库）的共用视图（规范 17 §17.2 第④层：只做组合，不碰取数）。
 *
 * 脸库与风格库各自保留了历史布局；新两页的差异只有文案与分类，所以共用这一份
 * 实现，避免再写出一对逐行重合的孪生视图（硬规则 20）。生成 / 复制 / 取消 /
 * 加入资产库的动作全部交给 `useResearchLibrary` 与共享结果卡。
 */
import { useState } from "react";
import { Sparkles } from "lucide-react";

import { AddToAssetLibraryDialog } from "~/components/studio/assets/AddToAssetLibraryDialog";
import type { ResearchToolbarResult } from "~/components/studio/research/ResearchResultToolbar";
import { ResearchPrefsPanel } from "~/components/studio/research/ResearchPrefsPanel";
import type { ResearchRecipe } from "~/components/studio/research/research-prefs-store";
import {
  applyResearchRecipe,
  buildResearchBatchTarget,
  persistResearchRecipe,
} from "~/components/studio/research/research-library-shared-actions";
import type { AssetCandidate } from "~/components/studio/assets/hooks/use-asset-library";
import {
  buildResearchLibraryTarget,
  type ResearchLibraryTarget,
  type ResearchResultMeta,
} from "~/components/studio/assets/ResearchResultCard";
import { DocumentFrame } from "~/components/studio/shell/ViewContainer.tsx";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems.tsx";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { PageHeader } from "~/components/ui/page-header";

import { ResearchGeneratePanel } from "./ResearchGeneratePanel";
import { ResearchPresetSidebar } from "./ResearchPresetSidebar";
import {
  ResearchLibraryEval,
  ResearchLibraryProcessSteps,
  ResearchLibraryResults,
} from "./ResearchLibraryViewParts";
import type { ResearchLibraryController } from "./hooks/use-research-library";
import type { ResearchLibraryViewConfig } from "./ResearchLibraryViewParts";
import type { ResearchPreset } from "./research-preset-types";

export type { ResearchLibraryViewConfig } from "./ResearchLibraryViewParts";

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
  const handleBatchAdd = (items: ReadonlyArray<ResearchToolbarResult>) => {
    setBatchTarget(buildResearchBatchTarget(items, config.category));
  };
  /* 配方沉淀（维度 D）：结果卡一键存当前格配方；面板「存配方」存整批拼好的提示词。
     回填 = 提示词写进补充词、模型与尺寸各回各的控件。 */
  const libraryKey = config.libraryKey ?? "";
  const saveResultRecipe = (presetName: string, result: Partial<ResearchResultMeta>) => {
    persistResearchRecipe(libraryKey, presetName, result);
  };
  const applyRecipe = (recipe: ResearchRecipe) => {
    applyResearchRecipe(recipe, {
      setModelSelection: c.setModelSelection,
      setParam: (key, value) => {
        c.setGenerationParam?.(key, value);
      },
      setPrompt: (prompt) => {
        c.setPromptNote?.(prompt);
      },
    });
  };
  const saveCurrentRecipe = (name: string) => {
    persistResearchRecipe(libraryKey, name, {
      generationParams: c.generationParams,
      modelName: c.modelSelection.model,
      prompt: c.prompt,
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
      <ResearchLibraryProcessSteps
        itemLabel={config.itemLabel}
        processSteps={config.processSteps ?? []}
        showCards={c.selectedPresets.length === 0 && Object.keys(c.results).length === 0}
      />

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

          <ResearchLibraryResults
            compare={compare}
            config={config}
            controller={c}
            onAddToLibrary={addToLibrary}
            onBatchAdd={handleBatchAdd}
            onCompareChange={setCompare}
            onSaveRecipe={saveResultRecipe}
          />

          {/* 多模型横评（维度 C）：同一批预设 × 各勾选模型各出一张，卡名带模型。 */}
          <ResearchLibraryEval
            compare={compare}
            controller={c}
            onAddToLibrary={addToLibrary}
            onSaveRecipe={saveResultRecipe}
          />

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
