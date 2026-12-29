// run 引擎的单拍执行件：动作派发、结果落库、审批停点与成片等待。由 `run-engine.ts` 的
// 推进循环调用；拆出以守住模块行数与单函数复杂度。
import { productionRepository } from "~/lib/core/repository-production";
import { filmWaitTicksFor } from "~/lib/film/film-wait";
import {
  appendRunStep,
  isPaidRunAction,
  normalizeProductionRun,
  planNextRunAction,
  toRunView,
  type ProductionRun,
  type RunAction,
} from "~/lib/production/run-types";
import { runBudgetStopReason } from "~/lib/production/run-spend";
import { executionWindowStopReason } from "~/lib/production/render-farm";
import { attachRunFarmSummary } from "./run-farm-summary";
import { execVideos } from "~/server/agent/run-videos";
import { execReviewVideos } from "~/server/agent/run-video-review";
import { execImages } from "~/server/agent/run-images";
import { syncRunSpend } from "~/server/agent/run-spend";
import { execCharacterRefs, execCharacterThreeViews } from "~/server/agent/run-character-refs";
import { execCharacterRedo } from "~/server/agent/run-character-redo";
import { isShotArray, type ExecResult } from "./run-engine-execs-shared";
import { waitForAsyncStep, waitTimeoutMinutes } from "./run-engine-wait";
import {
  execCharacters,
  execReviewCharacters,
  execReviseScript,
  execReviewScript,
  execScript,
  execStoryboard,
} from "./run-engine-execs-script";
import { execFilm, execReviewShots } from "./run-engine-execs-shot";
import { execReviewStoryboard } from "./run-engine-execs-storyboard";
import { actionLabel } from "./run-action-labels";
import { actionShotCount, gateStageFor } from "./run-action-stage";

const nowIso = () => new Date().toISOString();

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

type ActionContext = {
  action: RunAction;
  projectId: string;
  row: RunRow;
  run: ProductionRun;
  userId: string;
  view: ReturnType<typeof toRunView>;
};

type ActionExecutor = (ctx: ActionContext) => Promise<ExecResult>;

const ACTION_EXECUTORS: Partial<Record<RunAction["kind"], ActionExecutor>> = {
  generate_script: ({ userId, projectId, run, row }) => execScript(userId, projectId, run, row),
  review_script: ({ userId, projectId, run, row }) => execReviewScript(userId, projectId, run, row),
  revise_script: ({ userId, projectId, run }) => execReviseScript(userId, projectId, run),
  extract_characters: ({ userId, projectId, run, row }) =>
    execCharacters(userId, projectId, run, row),
  review_characters: ({ userId, projectId, run, row, action }) =>
    action.kind === "review_characters"
      ? execReviewCharacters(userId, projectId, run, row, action.characterIds)
      : Promise.resolve({ ok: false, error: "动作类型不匹配" }),
  redo_character: ({ userId, projectId, run, row, action }) =>
    action.kind === "redo_character"
      ? execCharacterRedo(userId, projectId, run, row, action)
      : Promise.resolve({ ok: false, error: "动作类型不匹配" }),
  render_character_refs: ({ userId, projectId, run, row }) =>
    execCharacterRefs(userId, projectId, run, row),
  render_character_three_views: ({ userId, projectId, run, row }) =>
    execCharacterThreeViews(userId, projectId, run, row),
  plan_storyboard: ({ userId, projectId, run, row }) => execStoryboard(userId, projectId, run, row),
  review_storyboard: ({ userId, projectId, run, view, action }) =>
    action.kind === "review_storyboard"
      ? execReviewStoryboard(userId, projectId, run, view, action.shotIds)
      : Promise.resolve({ ok: false, error: "动作类型不匹配" }),
  render_images: ({ userId, projectId, run, row, action, view }) =>
    execImages(userId, projectId, run, row, {
      ...(action.kind === "render_images" && action.imageTier !== undefined
        ? { imageTier: action.imageTier }
        : {}),
      view,
      shotIds: action.kind === "render_images" ? action.shotIds : [],
      onProgress: async (done, total) => {
        await saveRun(userId, projectId, {
          ...run,
          currentStep: {
            kind: action.kind,
            label: actionLabel(action),
            startedAt: run.currentStep?.startedAt ?? nowIso(),
            progress: { done, total, unit: "镜" },
            detail: `第 ${done}/${total} 镜`,
          },
        });
      },
    }),
  review_shots: ({ userId, projectId, run, view, action }) =>
    action.kind === "review_shots"
      ? execReviewShots(userId, projectId, run, view, action.shotIds)
      : Promise.resolve({ ok: false, error: "动作类型不匹配" }),
  render_videos: ({ userId, projectId, run, view, action }) =>
    action.kind === "render_videos"
      ? execVideos(userId, projectId, run, view, action.shotIds)
      : Promise.resolve({ ok: false, error: "动作类型不匹配" }),
  review_videos: ({ userId, projectId, run, view, action }) =>
    action.kind === "review_videos"
      ? execReviewVideos(userId, projectId, run, view, action.shotIds)
      : Promise.resolve({ ok: false, error: "动作类型不匹配" }),
  render_film: ({ userId, projectId, run }) => execFilm(userId, projectId, run),
};

async function dispatchAction(ctx: ActionContext): Promise<ExecResult> {
  const executor = ACTION_EXECUTORS[ctx.action.kind];
  if (!executor) {
    throw new Error(`未知的执行动作：${String(ctx.action.kind)}`);
  }
  return executor(ctx);
}

function applyActionResult(run: ProductionRun, action: RunAction, res: ExecResult): ProductionRun {
  let next = res.run ?? run;
  if (res.waiting === true) {
    const step = next.currentStep ?? {
      kind: action.kind,
      label: actionLabel(action),
      startedAt: nowIso(),
    };
    return { ...next, currentStep: { ...step, detail: res.summary ?? "等待生成完成" } };
  }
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
      awaitingReason: action.reason ?? "",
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

async function gateBudgetBeforeAction(
  userId: string,
  projectId: string,
  run: ProductionRun,
  action: RunAction,
): Promise<boolean> {
  const reason = runBudgetStopReason(run.spend, action.kind);
  if (reason === null) {
    return false;
  }
  await saveRun(userId, projectId, {
    ...appendRunStep(run, {
      ts: nowIso(),
      kind: "budget",
      ok: false,
      detail: reason,
    }),
    status: "awaiting_approval",
    awaitingStage: gateStageFor(action) ?? run.stage,
    awaitingReason: reason,
    currentStep: null,
  });
  return true;
}

/** 夜间批量 / 执行窗口：窗口外停在下一个付费动作之前（同一审批停点状态机）。 */
async function gateExecutionWindowBeforeAction(
  userId: string,
  projectId: string,
  run: ProductionRun,
  action: RunAction,
): Promise<boolean> {
  if (!isPaidRunAction(action.kind)) {
    return false;
  }
  const reason = executionWindowStopReason(run.executionWindow, new Date());
  if (reason === null) {
    return false;
  }
  await saveRun(userId, projectId, {
    ...appendRunStep(run, {
      ts: nowIso(),
      kind: "execution_window",
      ok: false,
      detail: reason,
    }),
    status: "awaiting_approval",
    awaitingStage: gateStageFor(action) ?? run.stage,
    awaitingReason: reason,
    currentStep: null,
  });
  return true;
}

/** 付费动作前的停点闸：预算上限与夜间执行窗口各判一次，命中即停在审批停点。 */
async function gateBeforePaidAction(
  userId: string,
  projectId: string,
  run: ProductionRun,
  action: RunAction,
): Promise<boolean> {
  if (await gateBudgetBeforeAction(userId, projectId, run, action)) {
    return true;
  }
  return gateExecutionWindowBeforeAction(userId, projectId, run, action);
}

async function gateAfterAction(
  userId: string,
  projectId: string,
  run: ProductionRun,
  action: RunAction,
): Promise<void> {
  const stage = gateStageFor(action) ?? run.stage;
  /* 视频质检 / 出图前文本评审是进入人工停点前的内部收口动作：不单独要一次空 approve，
   * 下一拍由规划器按评审结果给出下一动作或明确停点。 */
  if (
    run.approvalMode !== "auto" &&
    action.kind !== "review_videos" &&
    action.kind !== "review_storyboard"
  ) {
    await saveRun(userId, projectId, {
      ...run,
      stage,
      status: "awaiting_approval",
      awaitingStage: stage,
      awaitingReason: "",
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
  const normalized = normalizeProductionRun(row.run);
  // 用户暂停 / 取消 / 待确认 / 已收尾 → 引擎让位（编辑改的内容靠 rev 在下次 resume 生效）。
  if (normalized.status !== "running") {
    return "stop";
  }
  const synced = await syncRunSpend(projectId, normalized);
  const view = toRunView(row);
  const run = await attachRunFarmSummary(synced, view);
  const action = planNextRunAction(view, run);
  if (await handleTerminalAction(userId, projectId, run, action)) {
    return "stop";
  }
  if (await gateBeforePaidAction(userId, projectId, run, action)) {
    return "stop";
  }
  const current = await saveActionStarted(userId, projectId, run, action);
  const res = await dispatchAction({ action, projectId, row, run: current, userId, view });
  let next = applyActionResult(current, action, res);
  next = await syncRunSpend(projectId, next, {
    /* skipLog 步（视频生成中 / 就绪快照）不计付费动作：起片那一拍已经计过一次，
     * 就绪快照重复计数会把平均每动作成本摊薄。 */
    actionCompleted: isPaidRunAction(action.kind) && res.skipLog !== true,
  });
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
    const timeout = `成片等待超时（超过 ${waitTimeoutMinutes(state.filmWaitMaxTicks)} 分钟仍未收口）：请到成片页签看实际状态后重试`;
    if (await waitForAsyncStep(userId, projectId, next, state, timeout)) {
      return "stop";
    }
    return "wait";
  }
  /* 逐镜视频生成期间的等待步必须休眠并退还步数预算：否则引擎会以 DB 读取速度
   * 空转，十几秒耗尽 MAX_TICKS 并把仍在正常生成的 run 判成步数超限。 */
  if (res.waiting === true) {
    const timeout = `逐镜视频等待超时（超过 ${waitTimeoutMinutes(state.filmWaitMaxTicks)} 分钟仍未收口）：请到成片页签看实际状态后重试`;
    if (await waitForAsyncStep(userId, projectId, next, state, timeout)) {
      return "stop";
    }
    return "wait";
  }
  /* 等待态（skipLog）不触发阶段停点；片段审批 / 合成前确认由规划器在下一拍显式
   * 给出 await_approval，避免每 4 秒轮询都要求用户重新点头。但该步带回的 run 进展
   * （逐镜视频就绪时的 videoShotRev / clipDecisions）必须落库，否则下一拍仍判未完成。 */
  if (res.skipLog === true) {
    await saveRun(userId, projectId, next);
    return "next";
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
