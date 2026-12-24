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
export { DEFAULT_RUN_FILM_OPTIONS, normalizeRunSize } from "./run-film-options";
export type { RunFilmOptions, RunFilmOptionsInput, RunSizeInput } from "./run-film-options";
import type { ProductionRun } from "./run-normalize";
import { approvableShotIds } from "~/lib/workshop/storyboard-quality";
import { normalizeHumanRating, normalizeHumanVerdict } from "~/lib/production/review-types";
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
/** 把 production 行归一成规划视图（无行 → 全空，等价「连剧本都还没有」）。 */
export function toRunView(production: ProductionLike | null): ProductionRunView {
  const shotsRaw = production && Array.isArray(production.shots) ? production.shots : [];
  const shots: Array<ShotRunView> = [];
  for (const item of shotsRaw) {
    const rec = asRecord(item);
    if (!rec || typeof rec.id !== "string") {
      continue;
    }
    shots.push({
      id: rec.id,
      /* 镜头级审批（ISSUE #5216）：只认显式 false，缺省的历史镜头当已批准。 */
      ...(rec.approved === false ? { approved: false } : {}),
      rev: typeof rec.rev === "number" && Number.isFinite(rec.rev) ? rec.rev : 0,
      hasImage: Boolean(rec.imageUrl),
      hasClip: Boolean(rec.clipUrl),
      humanVerdict: normalizeHumanVerdict(rec.humanVerdict),
      humanRating: normalizeHumanRating(rec.humanRating),
    });
  }
  const characters =
    production && Array.isArray(production.characters) ? production.characters : [];
  const characterViews: Array<CharacterRunView> = [];
  for (const item of characters) {
    const rec = asRecord(item);
    if (!rec || typeof rec.id !== "string") {
      continue;
    }
    characterViews.push({
      id: rec.id,
      rev: typeof rec.rev === "number" && Number.isFinite(rec.rev) ? rec.rev : 0,
      humanVerdict: normalizeHumanVerdict(rec.humanVerdict),
    });
  }
  const script = typeof production?.scriptMarkdown === "string" ? production.scriptMarkdown : "";
  const scriptReviewRaw = asRecord(production?.scriptReview);
  return {
    hasScript: script.trim().length > 0,
    scriptDigest: scriptDigestOf(script),
    characterCount: characters.length,
    characters: characterViews,
    portraitPendingCount: characters.filter((c) => {
      const rec = asRecord(c);
      return rec !== null && !(typeof rec.portraitUrl === "string" && rec.portraitUrl !== "");
    }).length,
    threeViewPendingCount: characters.filter((c) => {
      const rec = asRecord(c);
      return (
        rec !== null &&
        typeof rec.portraitUrl === "string" &&
        rec.portraitUrl !== "" &&
        !(typeof rec.threeViewUrl === "string" && rec.threeViewUrl !== "")
      );
    }).length,
    shots,
    filmRendered: normalizeProductionProgress(production?.progress).rendered,
    scriptHumanVerdict: normalizeHumanVerdict(scriptReviewRaw?.humanVerdict),
  };
}

/**
 * 给定当前 production 视图 + run 状态，算「下一步该做的一个动作」。纯 state-driven：
 *   · 非 running → 由 status 决定（awaiting_approval 透出待确认阶段；done/idle 原样）。
 *   · running → 沿「剧本→角色→分镜→生图→(自动评审→返工)→(视频+合成成片)」找**第一个未完成**的步骤：
 *     某镜 `hasImage=false` 或 `rev` 比 run 处理快照更新（用户改过/退回）→ 纳入待生图；
 *     开了 `autoReview` 且有镜头已出图但「评审定稿快照」落后于当前 rev → 纳入待评审（评审不合格会
 *     抽卡重出、把该镜 rev 抬高 → 又回到待生图，直到通过或达重试上限）；
 *     图齐（且评审已定稿）未出片 → render_film；已出片 → done。
 * 这里只出「做什么」，「做完后是否停下等点头」由执行引擎按 approvalMode 处理（P6-2）。
 */
export function planNextRunAction(view: ProductionRunView, run: ProductionRun): RunAction {
  switch (run.status) {
    case "awaiting_approval": {
      return { kind: "await_approval", stage: run.awaitingStage ?? run.stage };
    }
    case "running": {
      break;
    }
    case "done": {
      return { kind: "done" };
    }
    default: {
      // idle / paused / failed / cancelled → 引擎不动作。
      return { kind: "idle" };
    }
  }
  if (!view.hasScript) {
    return { kind: "generate_script" };
  }
  // 剧本质量闭环（FR-QA-07 ④ · #2478）：剧本指纹 ≠ 评审收口快照 → 待评审（首评 =
  // 快照还是空串，同样命中）；评审提出改写 → 先定向改写（改完剧本变 → 指纹变 → 回到待评审）。
  // 「人机接力」靠同一把指纹：人改剧本 → 指纹变 → AI 从人改的版本继续评。
  // 人工裁决优先（#2480）：人拍板「通过」且剧本此后没变过（裁决快照 digest = 当前指纹）
  // → 视为已收口，AI 不再评；人否决不产生豁免（不收口，AI 循环照跑——改写后指纹变，
  // 旧裁决自然失效）。
  if (run.autoReview) {
    if (run.scriptRevisionPending) {
      return { kind: "revise_script" };
    }
    const humanApproved =
      view.scriptHumanVerdict?.pass === true &&
      view.scriptHumanVerdict.digest === view.scriptDigest;
    if (run.scriptReviewDigest !== view.scriptDigest && !humanApproved) {
      return { kind: "review_script" };
    }
  }
  if (view.characterCount === 0) {
    return { kind: "extract_characters" };
  }
  /* 角色卡人工否决（#2623）：人否决且快照新鲜（rev 相等）→ 按否决时选的 mode
   * 重提取 / 定向改写；成功后角色 rev 自增，旧裁决自然失效。 */
  if (run.autoReview) {
    const rejected = view.characters.find(
      (character) =>
        character.humanVerdict?.pass === false && character.humanVerdict.rev === character.rev,
    );
    if (rejected?.humanVerdict) {
      return {
        kind: "redo_character",
        characterId: rejected.id,
        mode: rejected.humanVerdict.mode ?? "rewrite",
      };
    }
  }
  /* 角色定妆照（#5218）：有图类工作流、有角色还没定妆照、本 run 没试过也没跳过时，
   * 先出参考图再进分镜。失败也置 characterRefsDone，不让坏角色卡把整条 run 卡死。 */
  if (
    !run.skipCharacterRefs &&
    !run.characterRefsDone &&
    (view.portraitPendingCount ?? 0) > 0 &&
    run.imageWorkflowId !== ""
  ) {
    return { kind: "render_character_refs" };
  }
  /* 角色三视图（#6264）：定妆照齐了、有图类工作流、还有角色没三视图、本 run 没试过这一步时，
   * 从定妆照派生正/侧/背角度锚点。失败也置 characterThreeViewsDone，不卡死整条 run。 */
  if (
    !run.skipCharacterRefs &&
    !run.characterThreeViewsDone &&
    (view.threeViewPendingCount ?? 0) > 0 &&
    run.imageWorkflowId !== ""
  ) {
    return { kind: "render_character_three_views" };
  }
  if (view.shots.length === 0) {
    return { kind: "plan_storyboard" };
  }
  // 分镜联动（#2478 ④）：分镜之后剧本变过（AI 改写定稿 / 人手改）→ 重排分镜，
  // 让下游真的吃到新剧本（FR-QA-01「改剧本重跑分镜，镜头描述随之改变」）。
  // 分镜是整幅覆盖（既有语义），因此只在 autoReview 的自动链路里生效；快照在
  // 引擎执行 plan_storyboard 时写入 —— 没变过的剧本不会反复重排。
  if (run.autoReview && run.storyboardScriptDigest !== view.scriptDigest) {
    return { kind: "plan_storyboard" };
  }
  const pendingShots = view.shots.filter((s) => {
    if (!s.hasImage) {
      return true;
    }
    // 仅当「本 run 之前处理过该镜」且当前 rev 又变新（用户在其后改过 / 退回），才重做；
    // 从未被本 run 处理过（快照缺省）时，已有图的镜头视为已完成、不纳入。
    const done = run.processedShotRev[s.id];
    return done !== undefined && done < s.rev;
  });
  /* 镜头级审批（ISSUE #5216）：正式生图只喂已批准镜头；全部待生图镜头都没批准时
   * 温和停在 storyboard 等点头，不把它们标成已处理。 */
  const approval = approvableShotIds(pendingShots);
  if (approval.ids.length > 0) {
    return { kind: "render_images", shotIds: approval.ids };
  }
  if (approval.blocked.length > 0) {
    return { kind: "await_approval", stage: "storyboard" };
  }
  // 自动评审：图齐后，把「已出图但评审定稿快照落后于当前 rev」的镜头纳入待评审。
  // 评审不合格的抽卡会抬高该镜 rev → 重新出现在 needImage → 重出后再评，直到通过或达上限。
  // 人工裁决优先（#2480 · FR-AG-02 质量停点由人拍板）：
  //   · 人通过且快照新鲜（humanVerdict.rev = 当前 rev）→ 定稿，AI 不再评（AI 再红也算过）；
  //   · 人否决且快照新鲜 → 即使 AI 已定稿也拉回评审循环——执行器把否决当不合格、
  //     抽卡重出（抬 rev）→ 旧裁决随 rev 失效、AI 评审兜底接管，不会死循环；
  //     达 `REVIEW_MAX_RETRY` 上限后保留当前结果（与 AI 侧「达上限转人工」同口径），
  //     人的出路是改镜头（rev 变 → 裁决失效）或点「通过」（定稿放行）。
  if (run.autoReview) {
    const needReview = view.shots
      .filter((s) => {
        if (!s.hasImage) {
          return false;
        }
        const human = s.humanVerdict;
        if (human?.pass === true && human.rev === s.rev) {
          return false;
        }
        if ((run.reviewedShotRev[s.id] ?? -1) >= s.rev) {
          return (
            human?.pass === false &&
            human.rev === s.rev &&
            (run.reviewAttempts[s.id] ?? 0) < REVIEW_MAX_RETRY
          );
        }
        return true;
      })
      .map((s) => s.id);
    if (needReview.length > 0) {
      return { kind: "review_shots", shotIds: needReview };
    }
  }
  /* 逐镜视频独立于合成（ISSUE #5211）：图齐后先出片段，片段全部就绪才进成片。
   * 快照缺省 = 还没出过该镜视频；快照落后 = 用户改过镜头，需要重出该镜。 */
  /* 已 rendered 的旧项目（视频在旧的 render_film 一把梭里出过）不再补视频阶段；
   * 否则用户改一笔就会被要求重出全部片段。 */
  const needVideo = view.filmRendered
    ? []
    : view.shots
        .filter((shot) => {
          const doneRev = run.videoShotRev[shot.id];
          return doneRev === undefined || doneRev < shot.rev;
        })
        .map((shot) => shot.id);
  if (needVideo.length > 0) {
    return { kind: "render_videos", shotIds: needVideo };
  }
  if (!view.filmRendered) {
    return { kind: "render_film" };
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
      }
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
      return next;
    }
    default: {
      return next;
    }
  }
}
