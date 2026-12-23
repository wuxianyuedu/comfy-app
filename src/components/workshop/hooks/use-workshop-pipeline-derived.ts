"use client";

/**
 * 工坊主管线的派生进度与视图上下文（`use-workshop-pipeline` 的拆分件）：
 * 完成计数、草稿完整性、阶段比例 / 缺口 / 健康度与阶段标题。
 */
import React from "react";

import { auditDraftElements } from "~/lib/workshop/draft-integrity";
import type { Character, Scene, Shot } from "~/lib/workshop/types";
import {
  buildHealthSnapshot,
  buildMissingSummary,
  computeProgressPct,
  computeStageRatios,
  stagePrereq,
  STAGE_DEFS,
  STAGE_TITLES,
  type StageViewContext,
  type Tab,
} from "~/components/workshop/stage-config";

type WorkshopPipelineDerivedInput = {
  characters: Array<Character>;
  rendered: boolean;
  scenes: Array<Scene>;
  scriptMarkdown: string;
  shots: Array<Shot>;
  tab: Tab;
};

export function useWorkshopPipelineDerived(input: WorkshopPipelineDerivedInput) {
  const { characters, rendered, scenes, scriptMarkdown, shots, tab } = input;
  /* 镜头目标数从场景表派生（每场景至少算 1 镜，与导入时铺占位镜头的口径同源）；
   * 场景还没拆出来时它是 0 —— 此时「还差几镜」没有可信答案，清单就不报缺口。 */
  const shotTarget = scenes.reduce((sum, scene) => sum + Math.max(1, scene.shotCount), 0);
  const imageDoneCount = shots.filter(
    (item) => item.imageUrl !== undefined && item.imageUrl !== "",
  ).length;
  const clipDoneCount = shots.filter(
    (item) => item.clipUrl !== undefined && item.clipUrl !== "",
  ).length;
  const scriptReady = !!scriptMarkdown.trim() || scenes.length > 0;

  /* 草稿里「形状不认识但仍要留着」的那些元素（台账 F13″）。
   * 结论是**读时派生**的：`workshopDraft` 表一列一字段，DTO 上加个标记字段没有落库的家
   * （写进去就在下一次读时消失），而派生还顺带保证了「数据修好了标记就没了」不会失配。
   * 判据本体在 `~/lib/workshop/draft-integrity`（服务端镜像与本地缓存两扇门共用一份）。 */
  const integrity = React.useMemo(
    () => auditDraftElements({ scenes, characters, shots }),
    [scenes, characters, shots],
  );

  const viewContext: StageViewContext = React.useMemo(
    () => ({
      scriptReady,
      characterCount: characters.length,
      sceneCount: scenes.length,
      shotCount: shots.length,
      shotTarget,
      imageDoneCount,
      clipDoneCount,
    }),
    [
      scriptReady,
      characters.length,
      scenes.length,
      shots.length,
      shotTarget,
      imageDoneCount,
      clipDoneCount,
    ],
  );

  const missing = React.useMemo(() => buildMissingSummary(viewContext), [viewContext]);
  const stageRatios = computeStageRatios(viewContext, rendered);
  const progressPct = computeProgressPct(stageRatios);
  const prereq = stagePrereq(tab, viewContext);
  const health = buildHealthSnapshot(stageRatios, viewContext);
  const { title: stageTitle, desc: stageDesc } = STAGE_TITLES[tab];
  const stageIndex = STAGE_DEFS.findIndex((stage) => stage.id === tab) + 1;

  return {
    clipDoneCount,
    health,
    imageDoneCount,
    integrity,
    missing,
    prereq,
    progressPct,
    stageDesc,
    stageIndex,
    stageRatios,
    stageTitle,
    viewContext,
  };
}
