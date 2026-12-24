// ── VideoStudio 的共享件：类型契约、常量与重做函数（#6444 从 VideoStudio.tsx 拆出）──
// 纯类型与函数，无 JSX 渲染。VideoStudio 主体与子组件都从这份取。
"use client";
import React from "react";
import { hasBlockingQcFailure } from "./VideoQualityPanel";
import {
  planRework,
  selectReworkTargets,
  reworkKindLabel,
  type ReworkKind,
} from "~/lib/workshop/controlled-rework";
import { recordReworkVersion } from "~/lib/workshop/controlled-rework-store";
import { getContentVersionSnapshot, recordVersion } from "~/lib/workshop/content-version-store";
import { versionStackOf } from "~/lib/workshop/content-version";
import { nextId } from "~/lib/unique-id";
import type { Shot } from "~/lib/workshop/types";
import { WORKSHOP_BATCH_CONCURRENCY } from "~/lib/workshop/generation-client";
import { runWithConcurrency } from "~/lib/async/async-pool";
import type { ModelSelection } from "./ModelCascadeSelect";

export type Props = {
  /** 本入口的模型选择（#4834 统一级联）：先模式（文生视频 / 图生视频…）再选
   *  模型；候选含本地工作流（`wf::<id>`）与远端 API 模型，按此分流两条通道。 */
  modelSelection: ModelSelection;
  /** 取消一个进行中的本机视频任务（控制器统一出口）。 */
  onCancelShot: (shot: Shot) => void;
  onModelSelectionChange: (next: ModelSelection) => void;
  onNextStage: () => void;
  /** 写一条用户可见提示（错误 / 警告）：走控制器统一的提示条，不自建通道。 */
  onNotice: (message: string) => void;
  onOpenModelAdapters: () => void;
  onPrevStage: () => void;
  onShotsChange: React.Dispatch<React.SetStateAction<Array<Shot>>>;
  /** 当前项目 id（空串 = 尚无活跃项目）：与镜头号一起写进任务行做归属。 */
  projectId: string;
  shots: Array<Shot>;
};

/**
 * 异步视频轮询对「请求这一拍失败」的容忍上限（ISSUE #4608）：轮询是幂等 GET，
 * 上游 5xx / 429 / 网络抖动属于瞬态错误，不该让整条镜头失败。连续 N 拍都失败才
 * 落 failed；成功一拍（含 pending）即清零。总预算仍由 `pollApiVideo` 的 deadline
 * 罩住，退避就是循环里既有的 3s 间隔（规范 §8.10 的「有界次数 + 墙钟预算」）。
 */
export const API_VIDEO_POLL_MAX_CONSECUTIVE_ERRORS = 3;

/** 帧率档（原 ChannelSwitch 内置；#4834 通道切换退场后随模型选择栏内联）。 */
export const FPS_OPTIONS = ["8", "12", "16", "24"];

/**
 * 视频生成 stage：消费上游镜头图片（自动用作 I2V 首帧）与运动/时长（分镜预填）。
 * 本地通道跑 ComfyUI img2video/txt2video 工作流；API 通道中转到配置的端点
 *（同步 URL 或异步任务）。结果写回 Shot.clipUrl，供成片合成。
 */

/** 生成结果（ISSUE #5506：返修产物版本用）。 */
export type GenerateClipResult = {
  newTaskId: string | null;
  ok: boolean;
  outputUrl: string | null;
};

/** 镜头是否处于可返修失败态（失败 / 无产物 / 质检不过）。 */
function isReworkFailedShot(shot: Shot): boolean {
  const hasClip = shot.clipStatus === "done" && Boolean(shot.clipUrl);
  return shot.clipStatus === "failed" || !hasClip || hasBlockingQcFailure([shot]);
}

export type ReworkDeps = {
  /** 返回 `undefined` 表示这一镜没有产物（失败 / 跳过）；**不用** `void` ——
   *  `void` 只该出现在返回位置（`typescript/no-invalid-void-type`）。 */
  generate: (shot: Shot) => Promise<GenerateClipResult | undefined>;
  onNotice: (message: string) => void;
  runBatch: (fn: () => Promise<void>) => Promise<void>;
  shots: Array<Shot>;
};

/**
 * 受控返修（ISSUE #5506 G-QA-REDO）：仅重跑失败镜。
 * 判据走 controlled-rework：不覆盖原产物、产出新任务 + parentId 可追溯、参数继承原快照；
 * 实际生成复用既有 generateClip 任务链，原任务 / 原产物只读、不被改写。
 */
/**
 * 单镜受控返修（ISSUE #5506）：指定动作。
 * `local-redraw` 的 `region` 归一 0~1；`reseed`/`swap-model` 的 overrides 只动 seed/model、保留构图/参考图/模式；
 * 不覆盖原产物；先 `planRework` → `recordReworkVersion` 落 G-QA-VER 新版本 → 复用 `generate`。
 */
export async function reworkOneImpl(
  deps: ReworkDeps,
  shot: Shot,
  kind: ReworkKind,
  opts: {
    overrides?: Record<string, unknown>;
    reason?: string;
    region?: { height: number; width: number; x: number; y: number };
  } = {},
): Promise<void> {
  const { onNotice, generate } = deps;
  const originalVersion = versionStackOf(getContentVersionSnapshot().versions, "shot", shot.id).at(
    0,
  )?.version;
  const plan = planRework({
    kind,
    shotId: shot.id,
    originalTaskId: shot.taskId ?? null,
    originalSnapshot: shot,
    newTaskId: nextId("rework-"),
    newVersionId: nextId("ver-rework-"),
    createdAt: new Date().toISOString(),
    reason: opts.reason ?? reworkKindLabel(kind),
    scope: "single-shot",
    entityId: shot.id,
    ...(originalVersion === undefined ? {} : { originalVersion }),
    ...(opts.overrides === undefined ? {} : { overrides: opts.overrides }),
    ...(opts.region === undefined ? {} : { region: opts.region }),
  });
  recordReworkVersion(plan); // 返修请求版本（父=原版本）
  if (shot.clipStatus === "running") {
    onNotice(`受控返修：${reworkKindLabel(kind)}「${shot.id}」已落返修版本；生成中`);
    return;
  }
  const result = await generate(shot);
  /* 返修**产物**版本：在不覆盖原产物前提下，产物作为新版本追加（父=返修请求版本）。 */
  if (result?.ok === true) {
    const parentVersion = versionStackOf(getContentVersionSnapshot().versions, "shot", shot.id).at(
      0,
    )?.version;
    recordVersion({
      kind: "shot",
      entityId: shot.id,
      reason: `${reworkKindLabel(kind)} 返修产物`,
      snapshot: {
        ...shot,
        ...opts.overrides,
        ...(opts.region === undefined ? {} : { region: opts.region }),
        ...(result.outputUrl === null ? {} : { clipUrl: result.outputUrl }),
        ...(result.newTaskId === null
          ? {}
          : { taskId: result.newTaskId, clipTaskId: result.newTaskId }),
      },
      ...(parentVersion === undefined ? {} : { parentVersion }),
    });
  }
  onNotice(
    `受控返修：${reworkKindLabel(kind)}「${shot.id}」；不覆盖原产物，已落新任务 + G-QA-VER 返修请求版本${result?.ok === true ? " + 返修产物版本" : ""}`,
  );
}

export async function reworkFailedOnlyImpl(deps: ReworkDeps): Promise<void> {
  const { shots, onNotice, runBatch, generate } = deps;
  const failedShots = shots.filter(isReworkFailedShot);
  if (failedShots.length === 0) {
    onNotice("没有可返修的失败镜");
    return;
  }
  const targetIds = selectReworkTargets(
    "failed-only",
    shots.map((shot) => ({ id: shot.id, failed: isReworkFailedShot(shot) })),
  );
  const targets = targetIds
    .map((id) => shots.find((shot) => shot.id === id))
    .filter((shot): shot is Shot => shot !== undefined);
  /* 先产出受控返修计划（纯函数，不改原 shot）；真实新任务交由 generate。 */
  const plans = targets.map((shot) =>
    planRework({
      kind: "rerun",
      shotId: shot.id,
      originalTaskId: shot.taskId ?? null,
      originalSnapshot: shot,
      newTaskId: nextId("rework-"),
      newVersionId: nextId("ver-rework-"),
      createdAt: new Date().toISOString(),
      reason: "仅重跑失败镜",
      scope: "failed-only",
      entityId: shot.id,
    }),
  );
  /* 不覆盖原产物：每个返修产物落 G-QA-VER 新版本（父=原版本），不抹历史。 */
  for (const plan of plans) {
    recordReworkVersion(plan);
  }
  /* 逐镜捕获真实产物；`results` 与 `targets` 对齐。 */
  const results: Array<GenerateClipResult | null> = targets.map(() => null);
  await runBatch(() =>
    runWithConcurrency(targets, WORKSHOP_BATCH_CONCURRENCY, async (shot, index) => {
      if (shot.clipStatus === "running") {
        return;
      }
      const result = await generate(shot);
      results[index] = result ?? null;
    }),
  );
  /* 返修**产物**版本：与 `reworkOneImpl` 同口径，不覆盖原产物、不抹历史。 */
  for (let index = 0; index < targets.length; index += 1) {
    const shot = targets[index];
    const result = results[index];
    if (shot === undefined || result?.ok !== true) {
      continue;
    }
    const parentVersion = versionStackOf(getContentVersionSnapshot().versions, "shot", shot.id).at(
      0,
    )?.version;
    recordVersion({
      kind: "shot",
      entityId: shot.id,
      reason: "仅重跑失败镜 返修产物",
      snapshot: {
        ...shot,
        ...(result.outputUrl === null ? {} : { clipUrl: result.outputUrl }),
        ...(result.newTaskId === null
          ? {}
          : { taskId: result.newTaskId, clipTaskId: result.newTaskId }),
      },
      ...(parentVersion === undefined ? {} : { parentVersion }),
    });
  }
  onNotice(
    `受控返修：${plans.length} 镜仅重跑失败镜；不覆盖原产物，原任务 parentId 可追溯（新任务/原任务变体口径见返修面板）`,
  );
}

/** 局部重绘框选区（ISSUE #5506）：渲染 `ReworkRegionPicker`；不发起 IO。 */
