// 角色阶段规划：角色卡文本评审动作、定妆照 / 三视图视觉评审触发、失败重做与有界停点。
import type { ProductionRun } from "./run-normalize";
import type { CharacterRunView, RunAction } from "./run-types-parts";
import { REVIEW_MAX_RETRY } from "./run-types-parts";
import type { ProductionRunView } from "./run-types-parts-2";

function isHumanApprovedCharacter(character: CharacterRunView): boolean {
  return character.humanVerdict?.pass === true && character.humanVerdict.rev === character.rev;
}

function hasUnreviewedCharacter(view: ProductionRunView, run: ProductionRun): boolean {
  const ids = new Set(run.unreviewedCharacterIds);
  return view.characters.some(
    (character) => ids.has(character.id) && !isHumanApprovedCharacter(character),
  );
}

function planCharacterTextReview(view: ProductionRunView, run: ProductionRun): RunAction | null {
  if (!run.autoReview) {
    return null;
  }
  const failed = view.characters.find(
    (character) =>
      character.hasCard === true &&
      !isHumanApprovedCharacter(character) &&
      run.failedCharacterReviewRev[character.id] === character.rev,
  );
  if (failed) {
    if ((run.characterReviewAttempts[failed.id] ?? 0) < REVIEW_MAX_RETRY) {
      return {
        kind: "redo_character",
        characterId: failed.id,
        mode: "rewrite",
        source: "aiReview",
      };
    }
    return { kind: "await_approval", stage: "character" };
  }
  const unreviewed = new Set(run.unreviewedCharacterIds);
  const needReview = view.characters.filter(
    (character) =>
      character.hasCard === true &&
      !isHumanApprovedCharacter(character) &&
      (run.reviewedCharacterRev[character.id] ?? -1) < character.rev &&
      !unreviewed.has(character.id),
  );
  if (needReview.length > 0) {
    return { kind: "review_characters", characterIds: needReview.map((character) => character.id) };
  }
  return null;
}

function planCharacterPortraitReview(
  view: ProductionRunView,
  run: ProductionRun,
): RunAction | null {
  if (!run.autoReview || !run.characterRefsDone) {
    return null;
  }
  const failed = view.characters.find(
    (character) =>
      character.hasPortrait === true &&
      !isHumanApprovedCharacter(character) &&
      run.failedPortraitReviewRev[character.id] === character.rev,
  );
  if (!failed) {
    return null;
  }
  if ((run.portraitReviewAttempts[failed.id] ?? 0) < REVIEW_MAX_RETRY) {
    return {
      kind: "redo_character",
      characterId: failed.id,
      mode: "rewrite",
      asset: "portrait",
      source: "aiReview",
    };
  }
  return { kind: "await_approval", stage: "character" };
}

function planCharacterThreeViewReview(
  view: ProductionRunView,
  run: ProductionRun,
): RunAction | null {
  if (!run.autoReview || !run.characterThreeViewsDone) {
    return null;
  }
  const failed = view.characters.find(
    (character) =>
      character.hasThreeView === true &&
      !isHumanApprovedCharacter(character) &&
      run.failedThreeViewReviewRev[character.id] === character.rev,
  );
  if (!failed) {
    return null;
  }
  if ((run.threeViewReviewAttempts[failed.id] ?? 0) < REVIEW_MAX_RETRY) {
    return {
      kind: "redo_character",
      characterId: failed.id,
      mode: "rewrite",
      asset: "threeView",
      source: "aiReview",
    };
  }
  return { kind: "await_approval", stage: "character" };
}

function hasNoReview(
  character: CharacterRunView,
  key: "portraitReview" | "threeViewReview",
): boolean {
  const review = character[key];
  return review === undefined || review === null;
}

function planCharacterAutoReview(view: ProductionRunView, run: ProductionRun): RunAction | null {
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
  if (hasUnreviewedCharacter(view, run)) {
    return { kind: "await_approval", stage: "character" };
  }
  return planCharacterTextReview(view, run);
}

function needsPortraitReview(view: ProductionRunView, run: ProductionRun): boolean {
  if (!run.autoReview) {
    return false;
  }
  return view.characters.some(
    (character) =>
      character.hasPortrait === true &&
      hasNoReview(character, "portraitReview") &&
      !isHumanApprovedCharacter(character),
  );
}

function needsThreeViewReview(view: ProductionRunView, run: ProductionRun): boolean {
  if (!run.autoReview) {
    return false;
  }
  return view.characters.some(
    (character) =>
      character.hasThreeView === true &&
      hasNoReview(character, "threeViewReview") &&
      !isHumanApprovedCharacter(character),
  );
}

function needsPortraitRender(view: ProductionRunView, run: ProductionRun): boolean {
  if (run.skipCharacterRefs || run.imageWorkflowId === "") {
    return false;
  }
  if (needsPortraitReview(view, run)) {
    return true;
  }
  return !run.characterRefsDone && (view.portraitPendingCount ?? 0) > 0;
}

function needsThreeViewRender(view: ProductionRunView, run: ProductionRun): boolean {
  if (run.skipCharacterRefs || run.imageWorkflowId === "") {
    return false;
  }
  if (needsThreeViewReview(view, run)) {
    return true;
  }
  return !run.characterThreeViewsDone && (view.threeViewPendingCount ?? 0) > 0;
}

export function planCharacterPhase(view: ProductionRunView, run: ProductionRun): RunAction | null {
  if (view.characterCount === 0) {
    return { kind: "extract_characters" };
  }
  if (run.autoReview) {
    const auto = planCharacterAutoReview(view, run);
    if (auto !== null) {
      return auto;
    }
  }
  if (needsPortraitRender(view, run)) {
    return { kind: "render_character_refs" };
  }
  const portraitReview = planCharacterPortraitReview(view, run);
  if (portraitReview !== null) {
    return portraitReview;
  }
  if (needsThreeViewRender(view, run)) {
    return { kind: "render_character_three_views" };
  }
  return planCharacterThreeViewReview(view, run);
}
