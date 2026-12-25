"use client";

/**
 * 风格库的逻辑层（规范 17 §17.2 ②）：取数 / 画风新建 / 生图编排都在这里，
 * 视图组件只收 props。生图不新造链路：本地工作流走 `buildLibraryWorkflowInput`
 * → `startLocalGenerate` → `observeTaskUntilSettled`，远端模型走 `apiGenerateImage`；
 * 模型候选由 `useModelCatalog("image", "T2I")` 收窄（只给支持文生图的）。
 */
import { useCallback, useMemo, useState } from "react";

import {
  copyFailureText,
  useCopyFeedback,
  type CopyController,
} from "~/components/ui/use-copy-feedback";

import { useLibrarySelection } from "~/components/studio/hooks/use-library-selection";

import {
  ANIME_CHARACTER_PRESETS,
  composeBasePrompt,
  findPreset,
  SCENE_PRESETS,
} from "../style-presets";
import type { StyleItem, StyleResult, NewStyleDraft } from "./use-style-library-parts";
import { useStyleLibraryDraft } from "./use-style-library-draft";
import { useStyleLibraryGeneration } from "./use-style-library-generation";
import { useStyleLibraryList } from "./use-style-library-list";

export type { StyleItem, StyleResult, NewStyleDraft };

export function useStyleLibrary() {
  const [userPrompt, setUserPrompt] = useState("");
  const [characterId, setCharacterId] = useState<string>("silver-mage");
  const [sceneId, setSceneId] = useState<string>("sakura-tree");
  const selection = useLibrarySelection<string>();
  const list = useStyleLibraryList();
  const draft = useStyleLibraryDraft({
    addSelection: selection.add,
    reload: list.reload,
    setSearch: list.setSearch,
  });

  const preview = useMemo(
    () =>
      composeBasePrompt({
        character: findPreset(ANIME_CHARACTER_PRESETS, characterId)?.description,
        scene: findPreset(SCENE_PRESETS, sceneId)?.description,
        userPrompt,
      }),
    [characterId, sceneId, userPrompt],
  );

  const generation = useStyleLibraryGeneration({
    preview,
    selection,
    styles: list.styles,
  });

  const toggleStyle = selection.toggle;
  const clearAll = selection.clear;
  const selectAll = useCallback(() => {
    selection.selectAll(list.styles.map((style) => style.slug));
  }, [list.styles, selection]);

  /* 拼好的基础提示词是本屏主角，也常被拿去别处用 ⇒ 给复制出口。
     成败反馈走行内一句：成功不冒充错误色，失败说清可复制物在哪。 */
  const [copyFeedback, setCopyFeedback] = useState("");
  const copyPreview: CopyController = useCopyFeedback({
    onFailure: () => {
      setCopyFeedback(copyFailureText("提示词"));
    },
    onSuccess: () => {
      setCopyFeedback("已复制提示词");
    },
  });

  return {
    cancelOne: generation.cancelOne,
    catalog: generation.catalog,
    characterId,
    clearAll,
    copyFeedback,
    copyPreview,
    createError: draft.createError,
    createStyle: draft.createStyle,
    creating: draft.creating,
    draft: draft.draft,
    draftOpen: draft.draftOpen,
    exportPackage: draft.exportPackage,
    generate: generation.generate,
    generating: generation.generating,
    generationParams: generation.generationParams,
    loadError: list.loadError,
    loading: list.loading,
    modelSelection: generation.modelSelection,
    installPackageFile: draft.installPackageFile,
    notice: generation.notice,
    packageBusy: draft.packageBusy,
    packageNotice: draft.packageNotice,
    preview,
    reload: list.reload,
    results: generation.results,
    retryOne: generation.retryOne,
    sceneId,
    search: list.search,
    selectAll,
    selectedSlugs: selection.selected,
    setCharacterId,
    setDraft: draft.setDraft,
    setDraftOpen: draft.setDraftOpen,
    setGenerationParam: generation.setGenerationParam,
    setModelSelection: generation.setModelSelection,
    setSceneId,
    setSearch: list.setSearch,
    setUserPrompt,
    styles: list.styles,
    toggleStyle,
    userPrompt,
  };
}
