"use client";

// 工坊管线的全部业务逻辑：状态、草稿持久化、资源拉取、生图流程、派生进度。
// 视图层只消费这里返回的 controller，不持有任何业务规则。

import React from "react";
import type { ApiChannelsView } from "~/lib/workshop/api-channel-shared";
import { useWorkshopBootstrapData, useWorkshopTaskRecovery } from "./use-workshop-pipeline-effects";
import { useWorkshopGeneration, type ShotProgressMap } from "./use-workshop-generation";
import { useCharacterPortrait } from "./use-character-portrait";
import { useWorkshopProductionSync } from "./use-workshop-production-sync";
import { useEpisodeTargetDuration } from "./use-episode-target-duration";

/* 拆件：控制器 / 抽取会话类型住 `-types`、抽取 hook 住 `-extract`。
 * 这里按原路径转出，`~/components/workshop/hooks/use-workshop-pipeline` 的导入面零改动。 */
import { useExtractSession } from "./use-workshop-pipeline-extract";
import type { WorkshopPipelineController } from "./use-workshop-pipeline-types";
import {
  useWorkshopStageCursor,
  type UseWorkshopPipelineOptions,
} from "./use-workshop-pipeline-cursor";
import { useWorkshopDraftState } from "./use-workshop-pipeline-draft";
import { useWorkshopPipelineDerived } from "./use-workshop-pipeline-derived";
import { useWorkshopPipelineActions } from "./use-workshop-pipeline-actions";
import { useWorkshopPipelineLifecycle } from "./use-workshop-pipeline-lifecycle";

export { useExtractSession } from "./use-workshop-pipeline-extract";
export type {
  ExtractSession,
  ExtractSessionActions,
  WorkshopPipelineController,
} from "./use-workshop-pipeline-types";
export type { UseWorkshopPipelineOptions };

/* 进度类型随生成逻辑一起住在 `use-workshop-generation`；这里再导出一次，
   保持主管线的对外类型面不变（消费方仍从本文件取）。 */
export type { ShotProgressMap };

export function useWorkshopPipeline(
  options: UseWorkshopPipelineOptions = {},
): WorkshopPipelineController {
  const { tab, setTab, setTabRef, controlledTabRef } = useWorkshopStageCursor(options);
  const {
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
  } = useWorkshopDraftState(options.projectId);
  const episodeTargetDurationSec = useEpisodeTargetDuration(activeProjectId);
  /* 镜头进度的节流闸门（见 `~/components/ui/use-throttled-progress`）。 */
  const [rendered, setRendered] = React.useState(false);
  const [apiChannels, setApiChannels] = React.useState<ApiChannelsView | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // ── 提取会话收归 controller：切页签卸载只丢 stage 组件，此处常驻 ──
  const [characterExtract, characterExtractActions] = useExtractSession("local", "character");
  const [storyboardExtract, storyboardExtractActions] = useExtractSession("local", "storyboard");

  // ── 角色定妆照会话（同提取会话：由 controller 常驻，切页签不丢进度；
  //    候选写在角色对象上，随草稿持久化）──
  const [characterPortrait, characterPortraitActions] = useCharacterPortrait({
    setCharacters,
    projectId: activeProjectId,
  });

  /* 写穿与挂载对账沉在 `./use-workshop-production-sync`：
   * 自动保存只发相对挂载基线的差异、整份快照带版本凭据、挂载时采纳服务端更新的内容。
   * 主管线只消费它的三个 ref 与两个动作（§12.13 的函数长度闸）。 */
  /* 解构成局部名再消费（不整包透传）：`persistNow` / `settleRestore` 是稳定的
   * `useCallback`，可以直接进依赖数组；而整包对象每次渲染都是新的，进依赖会让
   * 卸载兜底那条 effect 每渲染跑一次。 */
  const {
    adoptServerProduction,
    dismissServerChanged,
    latestDraftRef,
    persistLatest,
    persistNow,
    restoreSettledRef,
    serverChanged,
    serverChangedSummary,
    settleRestore,
    stageRef,
  } = useWorkshopProductionSync({
    activeProjectId,
    applyDraft,
    currentDraft,
    setNotice,
    setDraftCache: (draft) => {
      setDraftCache(draft);
    },
    stage: tab,
    rendered,
  });
  /** 阶段游标的 ref 镜像（progress 恢复那条 effect 读它）。 */
  const tabRef = stageRef;
  /* 挂载 / 卸载生命周期（自动保存、卸载兜底、草稿镜像对账、progress 恢复）沉在
   * `./use-workshop-pipeline-lifecycle`；主管线只把 ref 与回调接进去。 */
  useWorkshopPipelineLifecycle({
    activeProjectId,
    applyDraft,
    controlledTabRef,
    currentDraft,
    invalidateDraftCache,
    latestDraftRef,
    persistLatest,
    persistNow,
    rendered,
    restoreSettledRef,
    setDraftCache,
    setRendered,
    setTabRef,
    settleRestore,
    tab,
    tabRef,
  });

  /* 首挂载三路拉取（技能列表 / API 通道 / 工作流库清单）——沉在
   * `./use-workshop-pipeline-effects` 的 `useWorkshopBootstrapData`。 */
  useWorkshopBootstrapData({ setStyles, setApiChannels });

  /* 提示条不自动消失：写入 notice 的都是错误 / 门禁 / 「未生效」警告，
   * 4 秒自灭曾让失败原因来不及读（规范 10 §10.3.1 的可见出口要求）。
   * 消除走视图常驻的「关闭」按钮（dismissNotice）；新提示整条替换旧提示。 */

  /* 单镜生图的执行态与编排（generating / shotProgress / buildShotInput /
   * generateShot）已拆到 `use-workshop-generation` —— 它只服务「跑一次生成」，
   * 混在主管线里会让「草稿与六段状态」和「高频进度回写」每次改动互相碰到。 */
  const generation = useWorkshopGeneration({
    workflowId,
    characters,
    scenes,
    styles,
    meta,
    projectId: activeProjectId,
    setShots,
    notify: setNotice,
  });

  /* 恢复失联任务（刷新 / 切走页签后重挂载）——沉在
   * `./use-workshop-pipeline-effects` 的 `useWorkshopTaskRecovery`：查 task 表
   * 真值决定「直接回写产物 / 重订阅等终态 / 如实按失败收尾」。 */
  useWorkshopTaskRecovery({
    latestDraftRef,
    setShots,
    setNotice,
    watchShotTask: generation.watchShotTask,
  });

  const derived = useWorkshopPipelineDerived({
    characters,
    rendered,
    scenes,
    scriptMarkdown,
    shots,
    tab,
  });
  const actions = useWorkshopPipelineActions({
    scriptMarkdown,
    setApiChannels,
    setMeta,
    setNotice,
    setRendered,
  });

  return {
    tab,
    setTab,
    ...derived,

    meta,
    setMeta,
    scriptMarkdown,
    setScriptMarkdown,
    scenes,
    setScenes,
    characters,
    setCharacters,
    shots,
    setShots,
    styles,
    modelSelections,
    setModelSelection,
    workflowId,
    videoWorkflowId,
    apiChannels,
    rendered,

    generating: generation.generating,
    shotProgress: generation.shotProgress,
    ...actions,
    notice,
    serverChanged,
    serverChangedSummary,

    characterExtract,
    characterExtractActions,
    storyboardExtract,
    storyboardExtractActions,
    characterPortrait,
    characterPortraitActions,

    generateShot: generation.generateShot,
    adoptServerProduction,
    dismissServerChanged,
    activeProjectId,
    episodeTargetDurationSec,
  };
}
