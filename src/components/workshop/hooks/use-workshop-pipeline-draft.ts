"use client";

/**
 * 工坊主管线的受管草稿状态（`use-workshop-pipeline` 的拆分件）：模块级草稿缓存、
 * 项目 id、六类内容 state、模型选择与 `currentDraft` / `applyDraft` 转换。
 */
import React from "react";
import { getActiveId } from "~/lib/project-canvas/canvas-store";
import { useWorkshopModelSelections } from "./use-workshop-model-selections";
import {
  DEFAULT_META,
  draftModelSelections,
  emptyWorkshopDraft,
  readWorkshopDraft as readDraft,
  type WorkshopDraft,
} from "~/lib/workshop/draft-store";
import type { Character, ProjectMeta, Scene, Shot, StyleRef } from "~/lib/workshop/types";

/* ── 工坊草稿存储层（Phase 2：并入统一 proj_* 项目） ──
 *
 *  工坊不再是独立的多项目体系：当前项目 = 画布活跃 proj_*（getActiveId），
 *  草稿按 proj_* 各存一个键，服务端镜像 workshopDraft 也以 proj_* 为主键。
 *  项目的新建 / 切换 / 删除统一在首页（canvas-store）发生，工坊只跟随所在项目。 */

/** 页面加载期间只读一次 localStorage（多个 state 惰性初始化器共用）。
 *  工坊当前项目 = 画布活跃 proj_*（getActiveId）；Phase 1 闸门保证进入工坊时
 *  已有活跃项目，异常无活跃项目时返回 null，state 落默认值。 */
let workshopDraftCache: WorkshopDraft | null | undefined;
function loadWorkshopDraftOnce(): WorkshopDraft | null {
  /* invalidateDraftCache() 卸载时把缓存置 null 标记「需从 localStorage 重读」，
   * 这里须用 ??=（null / undefined 都重读），否则重挂载读回旧缓存 → 切页签丢内容。 */
  const pid = getActiveId();
  if (pid === null || pid === "") {
    return null;
  }
  workshopDraftCache ??= readDraft(pid);
  return workshopDraftCache;
}

export function useWorkshopDraftState() {
  const [meta, setMeta] = React.useState<ProjectMeta>(
    () => loadWorkshopDraftOnce()?.meta ?? DEFAULT_META,
  );
  const [scenes, setScenes] = React.useState<Array<Scene>>(
    () => loadWorkshopDraftOnce()?.scenes ?? [],
  );
  const [characters, setCharacters] = React.useState<Array<Character>>(
    () => loadWorkshopDraftOnce()?.characters ?? [],
  );
  const [shots, setShots] = React.useState<Array<Shot>>(() => loadWorkshopDraftOnce()?.shots ?? []);
  const [styles, setStyles] = React.useState<Array<StyleRef>>([]);
  /* 各生成入口的模型选择：统一为测试模型级联的取值空间，随草稿持久化；
   * 状态与派生收在子 hook（§12.13）。旧草稿的 workflowId / videoWorkflowId 在
   * 这里映射成 `wf::<id>` 的本地模型选择，恢复不丢。 */
  const {
    modelSelections,
    setModelSelection,
    replaceAll: replaceModelSelections,
    workflowId,
    videoWorkflowId,
  } = useWorkshopModelSelections(
    draftModelSelections(loadWorkshopDraftOnce() ?? emptyWorkshopDraft()),
  );
  // 剧本内容默认为空，全部内容经 localStorage 草稿持久化
  // （防抖自动保存，挂载时惰性恢复）。
  const [scriptMarkdown, setScriptMarkdown] = React.useState(
    () => loadWorkshopDraftOnce()?.scriptMarkdown ?? "",
  );

  /* ── 所在项目：= 画布活跃 proj_*（Phase 2 并入统一项目）。工坊内不切项目，
   *  切换在首页发生 → 重挂载时按新的 getActiveId 读对应草稿。 ── */
  const [activeProjectId] = React.useState<string>(() => getActiveId() ?? "");

  /** 当前全部可持久化内容（落盘、切换前保存都用它）。workflowId / videoWorkflowId
   *  是模型选择的派生兼容读数（本地工作流候选才非空），照旧落盘供旧读数。 */
  const currentDraft = React.useCallback(
    (): WorkshopDraft => ({
      meta,
      scriptMarkdown,
      scenes,
      characters,
      shots,
      workflowId,
      videoWorkflowId,
      modelSelections,
    }),
    [meta, scriptMarkdown, scenes, characters, shots, workflowId, videoWorkflowId, modelSelections],
  );

  /** 把一份草稿灌进所有受管 state（切换 / 删除项目后接手时调用）。 */
  const applyDraft = React.useCallback(
    (draft: WorkshopDraft) => {
      setMeta(draft.meta);
      setScenes(draft.scenes);
      setCharacters(draft.characters);
      setShots(draft.shots);
      replaceModelSelections(draftModelSelections(draft));
      setScriptMarkdown(draft.scriptMarkdown);
    },
    [replaceModelSelections],
  );

  /** 卸载时让模块级草稿缓存失效，避免组件重挂载时读回旧的当前项目草稿。 */
  const invalidateDraftCache = (): void => {
    workshopDraftCache = null;
  };
  /** 采纳 / 保存后把模块级缓存指向新内容（调用点保留每次渲染新建的形状）。 */
  const setDraftCache = (draft: WorkshopDraft | null): void => {
    workshopDraftCache = draft;
  };

  return {
    activeProjectId,
    applyDraft,
    characters,
    currentDraft,
    invalidateDraftCache,
    meta,
    modelSelections,
    scenes,
    scriptMarkdown,
    setCharacters,
    setDraftCache,
    setMeta,
    setModelSelection,
    setScenes,
    setScriptMarkdown,
    setShots,
    setStyles,
    shots,
    styles,
    videoWorkflowId,
    workflowId,
  };
}
