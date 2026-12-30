"use client";

import React from "react";
import { randomSeed } from "~/lib/comfyui/random-seed";
import { EmptyState } from "~/components/ui/empty-state";
import { Button } from "~/components/ui/button";
import type { Character, Scene, Shot, StyleRef } from "~/lib/workshop/types";
import { buildShotNegative, buildShotPrompt, type PromptMeta } from "~/lib/workshop/prompt-builder";
import { resolveShotModelPrompt } from "~/lib/workshop/prompt-compiler";
import { resolvePromptDialect } from "~/lib/workshop/prompt-dialect";
import { resolveWorkflowOptionDialect } from "~/lib/workshop/generation-client-workflows";
import type { WorkshopWorkflowOption } from "~/lib/workshop/generation-client-workflows";
import { apiGenerateImage, remoteReferenceSelection } from "~/lib/workshop/generation-client";
import type { RemoteReferenceSelection } from "~/lib/workshop/generation-client";
import type { ModelSelection } from "./ModelCascadeSelect";
import { shotSizeToParam, shotSizeToRelay } from "./shot-size-config";
import type { ShotSizeState } from "./shot-size-config";
import { paramString } from "~/lib/workshop/param-coerce";
import { charactersById, findSceneById, findStyleBySlug } from "./shot-studio-helpers";

export type Props = {
  characters: Array<Character>;
  /** 当前项目归属集的目标时长（秒）；用于判据提示里的总时长偏差读数。 */
  episodeTargetDurationSec?: number | null;
  /** 项目元信息（类型 / 基调 / 视觉圣经 / 负面尾巴）：自动预填提示词时带入。 */
  meta?: PromptMeta;
  /** 本入口的模型选择（相关记录统一级联）：先模式（文生图 / 图像编辑…）再选模型；
   *  候选含本地工作流（`wf::<id>`）与远端 API 模型，生成时按此分流两条通道。 */
  modelSelection: ModelSelection;
  /** 取消一个进行中的本机任务（控制器统一出口）。 */
  onCancelShot: (shot: Shot) => void;
  onModelSelectionChange: (next: ModelSelection) => void;
  onNextStage: () => void;
  /** 写一条用户可见提示（错误 / 警告）：走控制器统一的提示条，不自建通道。 */
  onNotice: (message: string) => void;
  onOpenModelAdapters: () => void;
  /** 回到「场景分镜」阶段（空态动作 / 生成镜头来源）。 */
  onPrevStage: () => void;
  /** 镜头列表所有者（WorkshopPipeline setShots）—— 欢迎函数式补丁。 */
  onShotsChange: React.Dispatch<React.SetStateAction<Array<Shot>>>;
  /** 当前项目 id（空串 = 尚无活跃项目）：与镜头号一起写进任务行做归属。 */
  projectId: string;
  scenes: Array<Scene>;
  shots: Array<Shot>;
  styles: Array<StyleRef>;
};

/** 无镜头的空态（相关记录）：是什么 / 下一步 / 可点动作三段齐。
 *  从主函数切出（§12.13 函数长度闸）。 */
export const ShotStudioEmpty = ({ onPrevStage }: { onPrevStage: () => void }) => {
  return (
    <EmptyState
      action={
        <Button onClick={onPrevStage} size="xs" variant="primary-solid">
          去「场景分镜」生成镜头
        </Button>
      }
      className="py-10 text-sm"
      description="镜头由「场景分镜」阶段生成；生成后提示词会自动带入本阶段。"
      minHeightClass="min-h-40"
      title="还没有镜头"
      variant="page"
    />
  );
};

/** 解析高级种子的输入框值：空 / 非数字 → 每次一个新的随机 seed（默认随机）；
 *  有限数字 → 用该固定 seed（pin 住以复现）。 */
export function resolveSeed(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return randomSeed();
  }
  const n = Number(trimmed);
  return Number.isFinite(n) ? Math.trunc(n) : randomSeed();
}

/** 自动预填：分镜输出 → 图片提示词。为空的镜头从场景 + 角色卡一次性填上；
 *  被用户手改过的（`editedRef`）不覆盖。
 *  `scenes` / `characters` / `styles` 走 ref 读最新值，触发源只留 `shots` ——
 *  否则父级每次重渲染都跑一遍 O(N) 扫描。 */
export function useAutoFillPrompts(
  shots: Array<Shot>,
  inputs: {
    characters: Array<Character>;
    meta?: PromptMeta | undefined;
    scenes: Array<Scene>;
    styles: Array<StyleRef>;
  },
  onShotsChange: React.Dispatch<React.SetStateAction<Array<Shot>>>,
  editedRef: React.RefObject<Set<string>>,
): void {
  const inputsRef = React.useRef(inputs);
  React.useEffect(() => {
    inputsRef.current = inputs;
  });
  React.useEffect(() => {
    const needsFill = shots.some(
      (s) => !s.prompt.trim() && s.promptOverridden !== true && !editedRef.current.has(s.id),
    );
    if (!needsFill) {
      return;
    }
    const { scenes, characters, styles, meta } = inputsRef.current;
    onShotsChange((prev) =>
      prev.map((shot) => {
        if (
          shot.prompt.trim() ||
          shot.promptOverridden === true ||
          editedRef.current.has(shot.id)
        ) {
          return shot;
        }
        const scene = findSceneById(scenes, shot.sceneId);
        const chars = charactersById(characters, shot.characterIds);
        const style = findStyleBySlug(styles, shot.skillSlug);
        return {
          ...shot,
          prompt: buildShotPrompt(shot, scene, chars, style, meta),
          negativePrompt: shot.negativePrompt || buildShotNegative(chars, style, meta),
        };
      }),
    );
  }, [shots, onShotsChange, editedRef]);
}

/**
 * 镜头生图 stage：消费「场景分镜」的镜头列表（空的提示词从场景 + 角色卡回填），
 * 在本地 ComfyUI 链或配置的 API 通道上生成每镜图片，写回 Shot.imageUrl
 * 供视频 stage / FinalComposer 消费。
 */
/** 远端模型直连（相关记录 / I2I 相关记录）：与本地工作流分支分开，保持 ShotStudio 主函数
 *  不越过 400 行硬闸。I2I 只传可访问 URL 整组 `images`，不传单 `image`（上游两者同时收到会 500）。 */
export async function generateRemoteShot(input: {
  characters: Array<Character>;
  meta?: PromptMeta | undefined;
  modelSelection: ModelSelection;
  references?: RemoteReferenceSelection | null;
  scene?: Scene | undefined;
  seedInput: string;
  selectedCandidate: { name: string; workflow?: WorkshopWorkflowOption };
  shot: Shot;
  shotSize: ShotSizeState;
  style?: StyleRef | undefined;
}): Promise<{ url: string; warnings: Array<string> }> {
  const {
    characters,
    meta,
    modelSelection,
    references,
    scene,
    selectedCandidate,
    seedInput,
    shot,
    shotSize,
    style,
  } = input;
  const mode = modelSelection.mode === "" ? "T2I" : modelSelection.mode;
  const dialect =
    selectedCandidate.workflow === undefined
      ? resolvePromptDialect(undefined, { modelName: selectedCandidate.name, taskType: mode })
      : resolveWorkflowOptionDialect(selectedCandidate.workflow);
  const refs =
    references === undefined
      ? mode === "I2I"
        ? remoteReferenceSelection(shot, characters)
        : null
      : references;
  const negative = shot.negativePrompt || undefined;
  const url = await apiGenerateImage({
    prompt: resolveShotModelPrompt({
      characters,
      dialect: dialect.dialect,
      meta,
      scene,
      shot,
      style,
    }),
    ...(negative === undefined ? {} : { negative }),
    size:
      shot.params["size"] !== undefined && shot.params["size"] !== ""
        ? paramString(shot.params["size"], shotSizeToParam(shotSize))
        : shotSizeToParam(shotSize),
    model: selectedCandidate.name,
    mode,
    ...(refs !== null && refs.urls.length > 0 ? { images: refs.urls } : {}),
    seed: resolveSeed(seedInput),
    ...shotSizeToRelay(shotSize),
  });
  return { url, warnings: refs?.warnings ?? [] };
}
