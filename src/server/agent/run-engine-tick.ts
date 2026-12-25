// run 引擎的单拍执行件：动作派发、结果落库、审批停点与成片等待。由 `run-engine.ts` 的
// 推进循环调用；拆出以守住模块行数与单函数复杂度。
import { productionRepository } from "~/lib/core/repository-production";
import { filmWaitTicksFor } from "~/lib/film/film-wait";
import {
  appendRunStep,
  normalizeProductionRun,
  planNextRunAction,
  toRunView,
  type ProductionRun,
  type RunAction,
} from "~/lib/production/run-types";
import type { ProductionStage } from "~/lib/production/progress";
import { sleep } from "~/lib/with-timeout";
import { execVideos } from "~/server/agent/run-videos";
import { execImages } from "~/server/agent/run-images";
import { execCharacterRefs, execCharacterThreeViews } from "~/server/agent/run-character-refs";
import { execCharacterRedo } from "~/server/agent/run-character-redo";
import { isShotArray, type ExecResult } from "./run-engine-execs-shared";
import {
  execCharacters,
  execReviewCharacters,
  execReviseScript,
  execReviewScript,
  execScript,
  execStoryboard,
} from "./run-engine-execs-script";
import { execFilm, execReviewShots } from "./run-engine-execs-shot";

const TICK_MS = 4000;
const nowIso = () => new Date().toISOString();

const STATIC_ACTION_LABELS: Record<string, string> = {
  generate_script: "生成剧本",
  review_script: "剧本评审",
  revise_script: "按评审意见改写剧本",
  extract_characters: "提取角色",
  render_character_refs: "生成角色定妆照",
  render_character_three_views: "生成角色三视图",
  plan_storyboard: "规划分镜",
  render_images: "逐镜生图",
  review_shots: "逐镜评审",
  render_videos: "逐镜生成视频",
  render_film: "合成成片",
};

function redoCharacterLabel(action: Extract<RunAction, { kind: "redo_character" }>): string {
  if (action.asset === "portrait") {
    return "重做角色定妆照";
  }
  if (action.asset === "threeView") {
    return "重做角色三视图";
  }
  return action.mode === "reextract" ? "重提取角色卡" : "定向改写角色卡";
}

/** 动作 kind → 日志里的动作名。 */
function actionLabel(action: RunAction): string {
  if (action.kind === "review_characters") {
    return `角色卡评审（${action.characterIds.length} 个）`;
  }
  if (action.kind === "redo_character") {
    return redoCharacterLabel(action);
  }
  if (
    action.kind === "render_images" ||
    action.kind === "review_shots" ||
    action.kind === "render_videos"
  ) {
    return `${STATIC_ACTION_LABELS[action.kind]}（${action.shotIds.length} 个）`;
  }
  return STATIC_ACTION_LABELS[action.kind] ?? action.kind;
}

export function gateStageFor(action: RunAction): ProductionStage | null {
  switch (action.kind) {
    case "generate_script":
    case "review_script":
    case "revise_script": {
      return "script";
    }
    case "extract_characters":
    case "review_characters":
    case "redo_character":
    case "render_character_refs":
    case "render_character_three_views": {
      return "character";
    }
    case "plan_storyboard": {
      return "storyboard";
    }
    case "render_images":
    case "review_shots": {
      return "shots";
    }
    case "render_videos": {
      /* 生视频后独立停点：先过质检 / 片段审批，再进成片合成。
       * 与 render_film 的 "render" 分开，三个停点才各自可控。 */
      return "video";
    }
    case "render_film": {
      return "render";
    }
    default: {
      return null;
    }
  }
}

async function saveRun(userId: string, projectId: string, run: ProductionRun) {
  /* 原子回写：事务内重读当前 run 并按控制态优先级合并，关闭「读 → 分支 → 整列写」
   * 跨语句窗口。cancelled 终态不被覆盖；paused 优先于引擎推进/失败收口（吸收进度与
   * 日志但保持 paused），避免执行窗口内状态回退。 */
  await productionRepository.saveEngineRun(userId, projectId, run, nowIso());
}

export type RunRow = NonNullable<Awaited<ReturnType<typeof productionRepository.getForUser>>>;

export type EngineTickState = {
  autoBudget: boolean;
  filmWaitMaxTicks: number;
  filmWaitTicks: number;
};

export type TickOutcome = "next" | "stop" | "wait";

function actionShotCount(action: RunAction): number {
  if (
    action.kind === "render_images" ||
    action.kind === "render_videos" ||
    action.kind === "review_shots"
  ) {
    return action.shotIds.length;
  }
  if (action.kind === "review_characters") {
    return action.characterIds.length;
  }
  return 0;
}

async function saveActionStarted(
  userId: string,
  projectId: string,
  run: ProductionRun,
  action: RunAction,
): Promise<ProductionRun> {
  const totalShots = actionShotCount(action);
  const next: ProductionRun = {
    ...run,
    currentStep: {
      kind: action.kind,
      label: actionLabel(action),
      startedAt: nowIso(),
      ...(totalShots > 0 ? { progress: { done: 0, total: totalShots, unit: "镜" } } : {}),
    },
  };
  await saveRun(userId, projectId, next);
  return next;
}

async function dispatchAction(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: RunRow,
  input: { action: RunAction; view: ReturnType<typeof toRunView> },
): Promise<ExecResult> {
  const { action, view } = input;
  const actionKindText = String(action.kind);
  const actionLabelText = actionLabel(action);
  switch (action.kind) {
    case "generate_script": {
      return execScript(userId, projectId, run, row);
    }
    case "review_script": {
      return execReviewScript(userId, projectId, run, row);
    }
    case "revise_script": {
      return execReviseScript(userId, projectId, run);
    }
    case "extract_characters": {
      return execCharacters(userId, projectId, run, row);
    }
    case "review_characters": {
      return execReviewCharacters(userId, projectId, run, row, action.characterIds);
    }
    case "redo_character": {
      return execCharacterRedo(userId, projectId, run, row, action);
    }
    case "render_character_refs": {
      return execCharacterRefs(userId, projectId, run, row);
    }
    case "render_character_three_views": {
      return execCharacterThreeViews(userId, projectId, run, row);
    }
    case "plan_storyboard": {
      return execStoryboard(userId, projectId, run, row);
    }
    case "render_images": {
      return execImages(userId, projectId, run, row, {
        view,
        shotIds: action.shotIds,
        onProgress: async (done, total) => {
          await saveRun(userId, projectId, {
            ...run,
            currentStep: {
              kind: action.kind,
              label: actionLabelText,
              startedAt: run.currentStep?.startedAt ?? nowIso(),
              progress: { done, total, unit: "镜" },
              detail: `第 ${done}/${total} 镜`,
            },
          });
        },
      });
    }
    case "review_shots": {
      return execReviewShots(userId, projectId, run, view, action.shotIds);
    }
    case "render_videos": {
      return execVideos(userId, projectId, run, view, action.shotIds);
    }
    case "render_film": {
      return execFilm(userId, projectId, run);
    }
    default: {
      throw new Error(`未知的执行动作：${actionKindText}`);
    }
  }
}

function applyActionResult(run: ProductionRun, action: RunAction, res: ExecResult): ProductionRun {
  let next = res.run ?? run;
  if (res.skipLog === true && action.kind === "render_film") {
    next = {
      ...next,
      currentStep: {
        kind: action.kind,
        label: actionLabel(action),
        startedAt: next.currentStep?.startedAt ?? nowIso(),
        detail: res.summary ?? "成片生成中，等待合成完成",
      },
    };
    return next;
  }
  next = { ...next, currentStep: null };
  if (res.skipLog === true) {
    return next;
  }
  const detail = res.ok ? (res.summary ?? actionLabel(action)) : (res.error ?? "失败");
  return appendRunStep(next, {
    ts: nowIso(),
    kind: action.kind,
    ok: res.ok,
    detail,
  });
}

async function handleTerminalAction(
  userId: string,
  projectId: string,
  run: ProductionRun,
  action: RunAction,
): Promise<boolean> {
  if (action.kind === "idle") {
    return true;
  }
  if (action.kind === "await_approval") {
    await saveRun(userId, projectId, {
      ...run,
      status: "awaiting_approval",
      awaitingStage: action.stage,
      currentStep: null,
    });
    return true;
  }
  if (action.kind === "done") {
    await saveRun(userId, projectId, {
      ...appendRunStep(run, {
        ts: nowIso(),
        kind: "done",
        ok: true,
        detail: "全流程完成，已出片",
      }),
      status: "done",
      awaitingStage: null,
      currentStep: null,
    });
    return true;
  }
  return false;
}

async function waitForFilmStep(
  userId: string,
  projectId: string,
  run: ProductionRun,
  state: EngineTickState,
): Promise<boolean> {
  if (state.filmWaitTicks > state.filmWaitMaxTicks) {
    await saveRun(userId, projectId, {
      ...run,
      status: "failed",
      error: `成片等待超时（超过 ${Math.round((state.filmWaitMaxTicks * TICK_MS) / 60_000)} 分钟仍未收口）：请到成片页签看实际状态后重试`,
    });
    return true;
  }
  await saveRun(userId, projectId, run);
  await sleep(TICK_MS);
  return false;
}

async function gateAfterAction(
  userId: string,
  projectId: string,
  run: ProductionRun,
  action: RunAction,
): Promise<void> {
  const stage = gateStageFor(action) ?? run.stage;
  if (run.approvalMode !== "auto") {
    await saveRun(userId, projectId, {
      ...run,
      stage,
      status: "awaiting_approval",
      awaitingStage: stage,
    });
    return;
  }
  await saveRun(userId, projectId, { ...run, stage });
}

export async function runEngineTick(
  userId: string,
  projectId: string,
  state: EngineTickState,
): Promise<TickOutcome> {
  const row = await productionRepository.getForUser(userId, projectId);
  if (!row) {
    return "stop";
  }
  if (state.autoBudget) {
    state.filmWaitMaxTicks = filmWaitTicksFor(isShotArray(row.shots) ? row.shots.length : 0);
  }
  const run = normalizeProductionRun(row.run);
  // 用户暂停 / 取消 / 待确认 / 已收尾 → 引擎让位（编辑改的内容靠 rev 在下次 resume 生效）。
  if (run.status !== "running") {
    return "stop";
  }
  const view = toRunView(row);
  const action = planNextRunAction(view, run);
  if (await handleTerminalAction(userId, projectId, run, action)) {
    return "stop";
  }
  const current = await saveActionStarted(userId, projectId, run, action);
  const res = await dispatchAction(userId, projectId, current, row, { action, view });
  const next = applyActionResult(current, action, res);
  if (!res.ok) {
    await saveRun(userId, projectId, {
      ...next,
      status: "failed",
      error: res.error ?? "执行失败",
    });
    return "stop";
  }
  // 出片这一步不 gate：起片后睡一拍再看 rendered（合成完由 syncFilmToProject 回写）。
  if (action.kind === "render_film") {
    state.filmWaitTicks += 1;
    if (await waitForFilmStep(userId, projectId, next, state)) {
      return "stop";
    }
    return "wait";
  }
  await gateAfterAction(userId, projectId, next, action);
  return "next";
}

export async function markRunFailedIfRunning(
  userId: string,
  projectId: string,
  error: string,
): Promise<void> {
  const row = await productionRepository.getForUser(userId, projectId);
  const run = normalizeProductionRun(row?.run);
  if (run.status === "running") {
    await saveRun(userId, projectId, { ...run, status: "failed", error });
  }
}
