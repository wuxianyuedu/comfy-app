"use client";

/**
 * `StyleLibrary` — 风格库页。
 *
 * 左栏：可搜索的画风列表（复用 Skill 系统的 12 条内置画风种子 + 用户自建），
 * 勾选多个画风做对比；右栏：同一份基础提示词（用户输入 + 动漫角色 + 场景）
 * 套用每个画风分别生图，结果并排展示。画风的新建走 `skill.create`，新增只加
 * 一条数据、不改代码。取数与生成编排都在 `hooks/use-style-library`，本文件
 * 只做组合与弹层（规范 17 §17.2 第④层）。
 */
import { useState } from "react";

import { AddToAssetLibraryDialog } from "~/components/studio/assets/AddToAssetLibraryDialog";
import type { AssetCandidate } from "~/components/studio/assets/hooks/use-asset-library";
import {
  buildResearchLibraryTarget,
  type ResearchLibraryTarget,
} from "~/components/studio/assets/ResearchResultCard";
import type { ResearchToolbarResult } from "~/components/studio/research/ResearchResultToolbar";
import type { ResearchRecipe } from "~/components/studio/research/research-prefs-store";
import {
  applyResearchRecipe,
  buildResearchBatchTarget,
  persistResearchRecipe,
} from "~/components/studio/research/research-library-shared-actions";
import { readPresetThumbs } from "~/components/studio/research/research-preset-thumbs";
import { DocumentFrame } from "~/components/studio/shell/ViewContainer.tsx";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems.tsx";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { PageHeader } from "~/components/ui/page-header";

import { useStyleLibrary, type StyleResult } from "./hooks/use-style-library";
import { StyleLibraryResultPanel } from "./StyleLibraryResultPanel";
import { StyleLibrarySidebar } from "./StyleLibrarySidebar";

export const StyleLibrary = () => {
  const c = useStyleLibrary();
  /* 「最近生成结果」缩略图：整表读一次；生成完成后 results
     变化会触发重渲染，新成品下一帧就能出现在卡片上（读 storage 很便宜，不缓存）。 */
  const thumbs = readPresetThumbs("styles");
  const selectedSlugs = new Set(c.selectedSlugs);
  const chosen = c.styles.filter((style) => selectedSlugs.has(style.slug));
  const [libraryTarget, setLibraryTarget] = useState<ResearchLibraryTarget>(null);
  /* 批量动作条：对比开关与批量入库目标。 */
  const [compare, setCompare] = useState(false);
  const [batchTarget, setBatchTarget] = useState<{
    candidates: Array<AssetCandidate>;
    taskIds: Array<string>;
  } | null>(null);
  const handleBatchAdd = (items: ReadonlyArray<ResearchToolbarResult>) => {
    setBatchTarget(buildResearchBatchTarget(items, "style"));
  };

  /* 集合 / 配方沉淀：画风库用自己的提示词拼装（preview）与补充词入口。 */
  const applyRecipe = (recipe: ResearchRecipe) => {
    applyResearchRecipe(recipe, {
      setModelSelection: c.setModelSelection,
      setParam: (key, value) => {
        c.setGenerationParam(key, value);
      },
      setPrompt: (prompt) => {
        c.setUserPrompt(prompt);
      },
    });
  };
  const saveResultRecipe = (name: string, result: Partial<StyleResult>) => {
    persistResearchRecipe("styles", name, result);
  };
  const saveCurrentRecipe = (name: string) => {
    persistResearchRecipe("styles", name, {
      generationParams: c.generationParams,
      modelName: c.modelSelection.model,
      prompt: c.preview,
    });
  };
  const addToLibrary = (result: StyleResult) => {
    setLibraryTarget(buildResearchLibraryTarget(result, "style"));
  };
  const applySelection = (presetIds: ReadonlyArray<string>) => {
    c.clearAll();
    for (const slug of presetIds) {
      if (!c.selectedSlugs.includes(slug)) {
        c.toggleStyle(slug);
      }
    }
  };
  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="full"
    >
      <PageHeader srTitle={pageHeaderTitle("style")} />

      <div className="flex flex-col gap-5 lg:flex-row">
        <StyleLibrarySidebar c={c} chosenCount={chosen.length} thumbs={thumbs} />
        <StyleLibraryResultPanel
          c={c}
          chosen={chosen}
          compare={compare}
          onAddToLibrary={addToLibrary}
          onApplyRecipe={applyRecipe}
          onApplySelection={applySelection}
          onBatchAdd={handleBatchAdd}
          onCompareChange={setCompare}
          onSaveCurrentRecipe={saveCurrentRecipe}
          onSaveResultRecipe={saveResultRecipe}
        />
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
