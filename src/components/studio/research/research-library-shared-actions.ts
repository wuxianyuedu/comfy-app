import type { AssetCandidate } from "~/components/studio/assets/hooks/use-asset-library";
import type { ResearchToolbarResult } from "./ResearchResultToolbar";
import { saveRecipe, type ResearchRecipe } from "./research-prefs-store";
import { RESEARCH_ASPECT_KEY, RESEARCH_RESOLUTION_KEY } from "./research-size";

/** 批量入库弹窗目标：远端直接有 URL 的候选 + 本地任务号集合。 */
export type ResearchBatchTarget = {
  candidates: Array<AssetCandidate>;
  taskIds: Array<string>;
};

/** 把工具栏勾选结果收成批量入库目标（URL 候选走一次入库，本地任务号走任务入库）。 */
export function buildResearchBatchTarget(
  items: ReadonlyArray<ResearchToolbarResult>,
  category: AssetCandidate["category"],
): ResearchBatchTarget {
  const withUrl = items.filter(
    (item): item is ResearchToolbarResult & { url: string } =>
      item.url !== undefined && (item.taskId === undefined || item.taskId === ""),
  );
  const withTask = items.filter(
    (item): item is ResearchToolbarResult & { taskId: string } =>
      item.taskId !== undefined && item.taskId !== "",
  );
  return {
    candidates: withUrl.map((item) => ({
      category,
      ...(item.generationParams === undefined ? {} : { params: { ...item.generationParams } }),
      ...(item.modelName === undefined ? {} : { modelName: item.modelName }),
      ...(item.negativePrompt === undefined ? {} : { negativePrompt: item.negativePrompt }),
      prompt: item.prompt ?? "",
      sourceUrl: item.url,
    })),
    taskIds: withTask.map((item) => item.taskId),
  };
}

type RecipeFields = {
  generationParams?: Readonly<Record<string, string | undefined>> | undefined;
  modelName?: string | undefined;
  prompt?: string | undefined;
};

/** 把结果卡 / 当前格拼出的配方写入对应库；库键为空时不写。 */
export function persistResearchRecipe(
  libraryKey: string,
  name: string,
  fields: RecipeFields,
): void {
  if (libraryKey === "") {
    return;
  }
  saveRecipe(libraryKey, {
    ...(fields.generationParams?.[RESEARCH_ASPECT_KEY] === undefined
      ? {}
      : { aspectRatio: fields.generationParams[RESEARCH_ASPECT_KEY] }),
    ...(fields.modelName === undefined ? {} : { modelName: fields.modelName }),
    name,
    prompt: fields.prompt ?? "",
    ...(fields.generationParams?.[RESEARCH_RESOLUTION_KEY] === undefined
      ? {}
      : { resolution: fields.generationParams[RESEARCH_RESOLUTION_KEY] }),
  });
}

/** 配方回填：长宽 / 分辨率 / 提示词 / 模型各回各的控件。 */
export function applyResearchRecipe(
  recipe: ResearchRecipe,
  io: {
    setModelSelection: (selection: { mode: "T2I"; model: string }) => void;
    setParam: (key: string, value: string) => void;
    setPrompt: (prompt: string) => void;
  },
): void {
  if (recipe.aspectRatio !== undefined) {
    io.setParam(RESEARCH_ASPECT_KEY, recipe.aspectRatio);
  }
  if (recipe.resolution !== undefined) {
    io.setParam(RESEARCH_RESOLUTION_KEY, recipe.resolution);
  }
  io.setPrompt(recipe.prompt);
  if (recipe.modelName !== undefined && recipe.modelName !== "") {
    io.setModelSelection({ mode: "T2I", model: recipe.modelName });
  }
}
