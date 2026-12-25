// 统一项目的「AI 自主执行 run」协调状态 + 纯规划器（Phase 6 地基）。
//
// 背景：画布与工坊是同一份 `Production` 的两个投影，AI 要能**自主把整条流水线（剧本→
// 角色→分镜→生图→视频→成片）连续跑完**，用户可在任一投影随时改一处，AI 改后**基于新内容续跑、
// 不覆盖用户手改**；是否需要点头可配（`ApprovalMode`）。
//
// 本文件是**纯逻辑**（无 React、无 IO，§18）：只描述 run 的形状、把 `Production` 归一成
// 规划视图、以及「下一步该做什么」的决策。真正的执行（调 LLM / 提交 ComfyUI 任务 / 出片）在
// 服务端引擎里消费这里的输出（P6-2）。run 落在 `production.run` 列，与 `progress` 一样是
// 两侧共读的持久态；但它由 run 控制端点**单独写**，不进工坊的 production 自动保存载荷——
// 否则工坊每次自动保存会覆盖掉 AI 的 run（字段所有权：工坊写内容字段、run 控制写 run）。
import { normalizeProductionProgress } from "~/lib/production/progress";
import { tailWindow } from "~/lib/page-window";
import { asRecord } from "~/lib/is-record";
import { validateScriptScenes } from "~/lib/workshop/script-quality";
import { RUN_SOURCES, scriptDigestOf } from "./run-current-step";

export { RUN_SOURCES, scriptDigestOf };
export type {
  RunCurrentStep,
  RunLiveActivity,
  RunSource,
  RunStepProgress,
} from "./run-current-step";
export { APPROVAL_MODES, DEFAULT_PRODUCTION_RUN, normalizeProductionRun } from "./run-normalize";
export type { ApprovalMode, ProductionRun } from "./run-normalize";
export { normalizeClipDecisions } from "~/lib/film/clip-approval";
export type { ClipDecision, ClipDecisionState } from "~/lib/film/clip-approval";
export {
  appendRunBudget,
  createRunSpend,
  isPaidRunAction,
  normalizeRunSpend,
  projectNextRunActionCost,
  refreshRunSpend,
} from "./run-spend";
export type { RunSpend, RunSpendTaskRow, RunSpendUnit } from "./run-spend";
export { DEFAULT_RUN_FILM_OPTIONS, normalizeRunSize } from "./run-film-options";
export type { RunFilmOptions, RunFilmOptionsInput, RunSizeInput } from "./run-film-options";
export { RELAY_MODES } from "~/lib/workshop/storyboard-continuity";
export type { RelayMode } from "~/lib/workshop/storyboard-continuity";
import type { ProductionRun } from "./run-normalize";
import { approvableShotIds } from "~/lib/workshop/storyboard-quality";
import {
  normalizeHumanRating,
  normalizeHumanVerdict,
  normalizeReviewVerdict,
} from "~/lib/production/review-types";
import type {
  RunAction,
  ShotRunView,
  RunStatus,
  ProductionLike,
  RunStep,
  CharacterRunView,
} from "./run-types-parts";
import { RUN_LOG_LIMIT, REVIEW_MAX_RETRY } from "./run-types-parts";
import type { ProductionRunView } from "./run-types-parts-2";
import { planCharacterPhase } from "./run-character-plan";

export type { ProductionRunView };

export type { RunAction, ShotRunView, RunStatus, ProductionLike, RunStep, CharacterRunView };
export { RUN_LOG_LIMIT, REVIEW_MAX_RETRY };

/** 剧本评审分数阈值（FR-QA-07 ④）：pass=true 且维度均分达线才算达标；未评分时只看 pass。 */
export const SCRIPT_REVIEW_SCORE_THRESHOLD = 3.5;

/** 追加一条执行日志（不可变，尾部追加、超上限从头裁剪）。 */
export function appendRunStep(run: ProductionRun, step: RunStep): ProductionRun {
  return { ...run, log: tailWindow([...run.log, step], RUN_LOG_LIMIT) };
}

/**
 * 剧本指纹（轻量 djb2 十六进制，纯 JS、无 Node 依赖——本文件同时被客户端消费）：
 * 只用于「变没变」的相等比较，不追求防碰撞加密强度。
 */
function hasNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function readRev(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function toShotRunView(item: unknown): ShotRunView | null {
  const rec = asRecord(item);
  if (!rec || typeof rec.id !== "string") {
    return null;
  }
  return {
    id: rec.id,
    /* 镜头级审批：只认显式 false，缺省的历史镜头当已批准。 */
    ...(rec.approved === false ? { approved: false } : {}),
    rev: readRev(rec.rev),
    hasImage: Boolean(rec.imageUrl),
    hasClip: Boolean(rec.clipUrl),
    humanVerdict: normalizeHumanVerdict(rec.humanVerdict),
    humanRating: normalizeHumanRating(rec.humanRating),
  };
}

function toCharacterRunView(item: unknown): CharacterRunView | null {
  const rec = asRecord(item);
  if (!rec || typeof rec.id !== "string") {
    return null;
  }
  const view: CharacterRunView = {
    id: rec.id,
    rev: readRev(rec.rev),
    humanVerdict: normalizeHumanVerdict(rec.humanVerdict),
  };
  if (typeof rec.name === "string" && rec.name.trim() !== "") {
    view.hasCard = true;
  }
  if (hasNonEmptyString(rec.portraitUrl)) {
    view.hasPortrait = true;
  }
  if (hasNonEmptyString(rec.threeViewUrl)) {
    view.hasThreeView = true;
  }
  const review = normalizeReviewVerdict(rec.review);
  if (review) {
    view.review = review;
  }
  const portraitReview = normalizeReviewVerdict(rec.portraitReview);
  if (portraitReview) {
    view.portraitReview = portraitReview;
  }
  const threeViewReview = normalizeReviewVerdict(rec.threeViewReview);
  if (threeViewReview) {
    view.threeViewReview = threeViewReview;
  }
  return view;
}

function collectRunViews<T>(items: Array<unknown>, toView: (item: unknown) => T | null): Array<T> {
  const views: Array<T> = [];
  for (const item of items) {
    const view = toView(item);
    if (view !== null) {
      views.push(view);
    }
  }
  return views;
}

function isPortraitPendingCharacter(item: unknown): boolean {
  const rec = asRecord(item);
  return rec !== null && !hasNonEmptyString(rec.portraitUrl);
}

function isThreeViewPendingCharacter(item: unknown): boolean {
  const rec = asRecord(item);
  if (rec === null || !hasNonEmptyString(rec.portraitUrl)) {
    return false;
  }
  return !hasNonEmptyString(rec.threeViewUrl);
}

/** 把 production 行归一成规划视图（无行 → 全空，等价「连剧本都还没有」）。 */
export function toRunView(production: ProductionLike | null): ProductionRunView {
  const shotsRaw = production && Array.isArray(production.shots) ? production.shots : [];
  const shots = collectRunViews(shotsRaw, toShotRunView);
  const characters =
    production && Array.isArray(production.characters) ? production.characters : [];
  const characterViews = collectRunViews(characters, toCharacterRunView);
  const script = typeof production?.scriptMarkdown === "string" ? production.scriptMarkdown : "";
  const scriptReviewRaw = asRecord(production?.scriptReview);
  const scriptSceneIssues = script.trim() === "" ? [] : validateScriptScenes(script).issues;
  return {
    hasScript: script.trim().length > 0,
    scriptDigest: scriptDigestOf(script),
    characterCount: characters.length,
    characters: characterViews,
    portraitPendingCount: characters.filter(isPortraitPendingCharacter).length,
    threeViewPendingCount: characters.filter(isThreeViewPendingCharacter).length,
    shots,
    filmRendered: normalizeProductionProgress(production?.progress).rendered,
    scriptHumanVerdict: normalizeHumanVerdict(scriptReviewRaw?.humanVerdict),
    ...(scriptSceneIssues.length > 0 ? { scriptSceneIssues } : {}),
  };
}

function planStatusAction(run: ProductionRun): RunAction | null {
  switch (run.status) {
    case "awaiting_approval": {
      return {
        kind: "await_approval",
        stage: run.awaitingStage ?? run.stage,
        ...(run.awaitingReason === "" ? {} : { reason: run.awaitingReason }),
      };
    }
    case "running": {
      return null;
    }
    case "done": {
      return { kind: "done" };
    }
    default: {
      return { kind: "idle" };
    }
  }
}

function planScriptPhase(view: ProductionRunView, run: ProductionRun): RunAction | null {
  if (!view.hasScript) {
    return { kind: "generate_script" };
  }
  const sceneIssues = view.scriptSceneIssues ?? [];
  if (sceneIssues.length > 0) {
    return {
      kind: "await_approval",
      stage: "script",
      reason: `剧本不可拆：${sceneIssues.join("；")}`,
    };
  }
  if (!run.autoReview) {
    return null;
  }
  if (run.scriptRevisionPending) {
    return { kind: "revise_script" };
  }
  const humanApproved =
    view.scriptHumanVerdict?.pass === true && view.scriptHumanVerdict.digest === view.scriptDigest;
  if (run.scriptReviewDigest !== view.scriptDigest && !humanApproved) {
    return { kind: "review_script" };
  }
  return null;
}

function planStoryboardPhase(view: ProductionRunView, run: ProductionRun): RunAction | null {
  if (view.shots.length === 0) {
    return { kind: "plan_storyboard" };
  }
  if (run.autoReview && run.storyboardScriptDigest !== view.scriptDigest) {
    return { kind: "plan_storyboard" };
  }
  return null;
}

function needsImage(shot: ShotRunView, run: ProductionRun): boolean {
  if (!shot.hasImage) {
    return true;
  }
  const done = run.processedShotRev[shot.id];
  return done !== undefined && done < shot.rev;
}

function planImagePhase(view: ProductionRunView, run: ProductionRun): RunAction | null {
  const pendingShots = view.shots.filter((shot) => needsImage(shot, run));
  const approval = approvableShotIds(pendingShots);
  if (approval.ids.length > 0) {
    return { kind: "render_images", shotIds: approval.ids };
  }
  if (approval.blocked.length > 0) {
    return { kind: "await_approval", stage: "storyboard" };
  }
  return null;
}

/** 有未评审 / 返工耗尽的镜头且没有新鲜人工裁决 → 停在人工停点，不冒充通过。 */
function hasUnreviewedNeedsHuman(view: ProductionRunView, run: ProductionRun): boolean {
  const unreviewed = new Set(run.unreviewedShotIds);
  return view.shots.some((shot) => {
    if (!shot.hasImage) {
      return false;
    }
    if (shot.humanVerdict?.rev === shot.rev) {
      return false;
    }
    return unreviewed.has(shot.id);
  });
}

function needsReview(shot: ShotRunView, run: ProductionRun): boolean {
  if (!shot.hasImage) {
    return false;
  }
  const human = shot.humanVerdict;
  if (human?.pass === true && human.rev === shot.rev) {
    return false;
  }
  if ((run.reviewedShotRev[shot.id] ?? -1) >= shot.rev) {
    return (
      human?.pass === false &&
      human.rev === shot.rev &&
      (run.reviewAttempts[shot.id] ?? 0) < REVIEW_MAX_RETRY
    );
  }
  return true;
}

function planReviewPhase(view: ProductionRunView, run: ProductionRun): RunAction | null {
  if (!run.autoReview) {
    return null;
  }
  if (hasUnreviewedNeedsHuman(view, run)) {
    return { kind: "await_approval", stage: "shots" };
  }
  const needReview = view.shots.filter((shot) => needsReview(shot, run)).map((shot) => shot.id);
  if (needReview.length > 0) {
    return { kind: "review_shots", shotIds: needReview };
  }
  return null;
}

function clipDecisionOf(run: ProductionRun, shotId: string): "pending" | "approved" | "rejected" {
  return run.clipDecisions[shotId]?.decision ?? "pending";
}

function planVideoPhase(view: ProductionRunView, run: ProductionRun): RunAction | null {
  if (view.filmRendered) {
    return null;
  }
  const needVideo = view.shots
    .filter((shot) => {
      const doneRev = run.videoShotRev[shot.id];
      return doneRev === undefined || doneRev < shot.rev;
    })
    .map((shot) => shot.id);
  if (needVideo.length > 0) {
    return { kind: "render_videos", shotIds: needVideo };
  }
  /* 历史 run 没有片段决定快照：保持旧口径直接进合成，不让升级打断在跑任务。 */
  if (Object.keys(run.clipDecisions).length === 0) {
    return { kind: "render_film" };
  }
  const rejected = view.shots
    .filter((shot) => clipDecisionOf(run, shot.id) === "rejected")
    .map((shot) => shot.id);
  if (rejected.length > 0) {
    return { kind: "render_videos", shotIds: rejected };
  }
  /* 全自动档：片段审批与合成前停点按自动配置跳过（驳回仍会被上面只重出那一镜）。 */
  if (run.approvalMode === "auto") {
    return { kind: "render_film" };
  }
  const pending = view.shots.filter((shot) => clipDecisionOf(run, shot.id) === "pending");
  if (pending.length > 0) {
    return {
      kind: "await_approval",
      stage: "video",
      reason: `还有 ${pending.length} 个片段待审批（可批准 / 驳回单镜）`,
    };
  }
  if (!run.composeApproved) {
    return {
      kind: "await_approval",
      stage: "render",
      reason: "片段已全部通过，等待合成前确认",
    };
  }
  return { kind: "render_film" };
}

/**
 * 给定当前 production 视图 + run 状态，算「下一步该做的一个动作」。各阶段按固定顺序接力：
 * 剧本 → 角色 → 分镜 → 生图 → 自动评审（含人工停点）→ 逐镜视频 → 成片。
 */
export function planNextRunAction(view: ProductionRunView, run: ProductionRun): RunAction {
  const statusAction = planStatusAction(run);
  if (statusAction !== null) {
    return statusAction;
  }
  const phases = [
    planScriptPhase,
    planCharacterPhase,
    planStoryboardPhase,
    planImagePhase,
    planReviewPhase,
    planVideoPhase,
  ];
  for (const plan of phases) {
    const action = plan(view, run);
    if (action !== null) {
      return action;
    }
  }
  return { kind: "done" };
}

/**
 * 一个动作做完后，产出应写回的 run 更新（供引擎持久化）：把相关镜头的 rev 记进快照，表示
 * 「这一版已被处理」；用户之后再改（rev 变大）就会被规划器重新纳入。纯函数、不可变。
 */
export function markActionProcessed(
  run: ProductionRun,
  view: ProductionRunView,
  action: RunAction,
): ProductionRun {
  const next: ProductionRun = {
    ...run,
    processedShotRev: { ...run.processedShotRev },
    videoAttempts: { ...run.videoAttempts },
    videoShotRev: { ...run.videoShotRev },
  };
  switch (action.kind) {
    case "render_videos": {
      const revById = new Map(view.shots.map((s) => [s.id, s.rev]));
      for (const shotId of action.shotIds) {
        const rev = revById.get(shotId);
        if (rev !== undefined) {
          next.videoShotRev[shotId] = rev;
        }
        /* 被驳回重出后的镜头回到待审批；其它镜头的已批决定不动。 */
        if (run.clipDecisions[shotId]?.decision === "rejected") {
          next.clipDecisions = {
            ...next.clipDecisions,
            [shotId]: { decision: "pending", reason: "" },
          };
        }
      }
      /* 这一镜的视频已按当前 rev 收口：重试预算清零，之后改镜头再出视频是新一轮。 */
      const rendered = new Set(action.shotIds);
      next.videoAttempts = Object.fromEntries(
        Object.entries(run.videoAttempts).filter(([shotId]) => !rendered.has(shotId)),
      );
      return next;
    }
    case "render_images": {
      const revById = new Map(view.shots.map((s) => [s.id, s.rev]));
      for (const shotId of action.shotIds) {
        const rev = revById.get(shotId);
        if (rev !== undefined) {
          next.processedShotRev[shotId] = rev;
        }
      }
      /* 镜头重出后上一轮未评审状态失效，下一轮重新评审。 */
      const rerendered = new Set(action.shotIds);
      next.unreviewedShotIds = run.unreviewedShotIds.filter((id) => !rerendered.has(id));
      return next;
    }
    default: {
      return next;
    }
  }
}
