/* sequential-await: 顺序依赖：逐个角色复用同一张图类工作流 */
/**
 * 角色定妆照执行器（ISSUE #5218）：`extract_characters` 之后的可选一步，复用工坊定妆照
 * 的候选/选定封装，给每个角色出一张参考图并回写角色卡。单角色失败只记日志，
 * 不阻断剧本 / 分镜 / 生图；不管成功失败都置 `characterRefsDone`，避免坏角色卡把 run 卡死。
 */
import "server-only";

import { logger } from "~/lib/core/logger";
import { omitKey } from "~/lib/omit-key";
import { errorText } from "~/lib/error-message";
import { synthesizeFirstFrame } from "~/lib/comfyui/firstframe";
import { randomSeed } from "~/lib/comfyui/random-seed";
import { productionRepository } from "~/lib/core/repository-production";
import { shotSizeFor } from "~/lib/film/film-size";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import { appendRunStep, type ProductionRun } from "~/lib/production/run-types";
import type { CharacterAssetKind } from "~/lib/production/character-asset-review";
import { reviewCharacterAsset } from "~/server/agent/review";
import { withPortraitCandidate } from "~/lib/workshop/character-portrait";
import {
  needsPerformance,
  needsThreeView,
  threeViewPromptOf,
} from "~/lib/workshop/acting-reference";
import { generateActingReference } from "~/server/film/acting-reference";
import { buildCharacterNegative, buildCharacterPrompt } from "~/lib/workshop/prompt-builder";
import type { Character } from "~/lib/workshop/types";
import type { Production } from "~/server/db/schema";

export type CharacterRefsResult = {
  error?: string;
  ok: boolean;
  run?: ProductionRun;
  summary?: string;
};

/** 与引擎同口径的角色数组守卫（外来 JSON 只判数组这一层）。 */
function isCharacterArray(v: unknown): v is Array<Character> {
  return Array.isArray(v);
}

function appendCharacterFailures(
  run: ProductionRun,
  kind: "render_character_refs" | "render_character_three_views",
  failures: ReadonlyArray<string>,
): ProductionRun {
  let next = run;
  const start = Date.now();
  failures.forEach((detail, index) => {
    next = appendRunStep(next, {
      detail,
      kind,
      ok: false,
      ts: new Date(start + index).toISOString(),
    });
  });
  return next;
}

type AssetReviewOutcome = "skip" | "pass" | "fail" | "error";

type AssetReviewResult = { detail: string; outcome: AssetReviewOutcome };

/** 单角色资产评审：无图或已有评审 → skip；异常归 error，不阻断其它角色。 */
async function evaluateCharacterAsset(
  userId: string,
  projectId: string,
  character: Character,
  assetKind: CharacterAssetKind,
): Promise<AssetReviewResult> {
  const url = assetKind === "portrait" ? character.portraitUrl : character.threeViewUrl;
  if (typeof url !== "string" || url === "") {
    return { detail: "", outcome: "skip" };
  }
  const existing = assetKind === "portrait" ? character.portraitReview : character.threeViewReview;
  if (existing !== undefined && existing !== null) {
    return { detail: "", outcome: "skip" };
  }
  const label = assetKind === "portrait" ? "定妆照" : "三视图";
  const who = character.name || character.id;
  try {
    const verdict = await reviewCharacterAsset(userId, projectId, character.id, assetKind);
    if (verdict.pass) {
      return { detail: `角色 ${who} ${label}评审通过`, outcome: "pass" };
    }
    const reason = [...verdict.issues, verdict.suggestion]
      .filter((part) => part.trim() !== "")
      .join("；");
    return {
      detail: `角色 ${who} ${label}评审未通过${reason ? `：${reason}` : ""}`,
      outcome: "fail",
    };
  } catch (error: unknown) {
    return {
      detail: errorText(error, `角色 ${who} ${label}评审失败`),
      outcome: "error",
    };
  }
}

/** 对已生成/已有的角色资产逐个跑视觉评审，把失败与未评审状态写回 run。 */
async function reviewCharacterAssets(
  userId: string,
  projectId: string,
  run: ProductionRun,
  characters: Array<Character>,
  assetKind: CharacterAssetKind,
): Promise<ProductionRun> {
  if (!run.autoReview) {
    return run;
  }
  const failedMap =
    assetKind === "portrait" ? run.failedPortraitReviewRev : run.failedThreeViewReviewRev;
  let nextFailed = { ...failedMap };
  const unreviewed = new Set(run.unreviewedCharacterIds);
  const label = assetKind === "portrait" ? "定妆照" : "三视图";
  let nextRun = run;
  const logStep = (ok: boolean, detail: string): void => {
    nextRun = appendRunStep(nextRun, {
      ts: new Date().toISOString(),
      kind: "review_character_assets",
      ok,
      detail,
    });
  };
  let passed = 0;
  let failed = 0;
  let unreviewedCount = 0;
  for (const character of characters) {
    const result = await evaluateCharacterAsset(userId, projectId, character, assetKind);
    if (result.outcome === "skip") {
      continue;
    }
    logStep(result.outcome === "pass", result.detail);
    if (result.outcome === "pass") {
      nextFailed = omitKey(nextFailed, character.id);
      unreviewed.delete(character.id);
      passed += 1;
      continue;
    }
    if (result.outcome === "fail") {
      nextFailed[character.id] = character.rev ?? 0;
      unreviewed.delete(character.id);
      failed += 1;
      continue;
    }
    logger.warn(`[run] project=${projectId} ${result.detail}`);
    unreviewed.add(character.id);
    unreviewedCount += 1;
  }
  const summary = `角色${label}评审：${passed} 通过 / ${failed} 未通过${unreviewedCount > 0 ? ` / ${unreviewedCount} 未评审` : ""}`;
  logStep(unreviewedCount === 0, summary);
  return assetKind === "portrait"
    ? { ...nextRun, failedPortraitReviewRev: nextFailed, unreviewedCharacterIds: [...unreviewed] }
    : { ...nextRun, failedThreeViewReviewRev: nextFailed, unreviewedCharacterIds: [...unreviewed] };
}

/** 主调用点：`render_character_refs` 动作。 */
export async function execCharacterRefs(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: Production,
): Promise<CharacterRefsResult> {
  if (!run.imageWorkflowId) {
    return {
      ok: true,
      summary: "未配置图类工作流，跳过角色定妆照",
      run: { ...run, characterRefsDone: true },
    };
  }
  const characters = isCharacterArray(row.characters) ? row.characters : [];
  const targets = characters.filter(
    (character) => !(typeof character.portraitUrl === "string" && character.portraitUrl !== ""),
  );
  let reviewTargets = characters;
  let summary = "角色定妆照已齐";
  const failures: Array<string> = [];

  if (targets.length > 0) {
    const made = new Map<string, string>();
    for (const character of targets) {
      try {
        const { imageUrl } = await synthesizeFirstFrame({
          negative: buildCharacterNegative(character),
          projectId,
          prompt: buildCharacterPrompt(character),
          seed: randomSeed(),
          size: shotSizeFor(),
          userId,
          workflowId: run.imageWorkflowId,
        });
        made.set(character.id, imageUrl);
      } catch (error: unknown) {
        /* 单角色失败：不影响其它角色与后续阶段；缺图仍能在工坊手动补，但原因必须留痕。 */
        const detail = `角色 ${character.id} ${errorText(error, "定妆照失败")}`;
        logger.warn(`[run] project=${projectId} ${detail}`);
        failures.push(detail);
      }
    }

    /* 表演参考：定妆照齐了才做，复用视频工作流把静态图变成会动会说话的
     * 短参照。失败只记缺失、回落定妆照，不阻断后续阶段；没配视频工作流则整步跳过。 */
    const performanceMade = new Map<string, string>();
    if (run.videoWorkflowId) {
      for (const character of characters) {
        const portrait = made.get(character.id) ?? character.portraitUrl;
        if (typeof portrait !== "string" || portrait === "" || !needsPerformance(character)) {
          continue;
        }
        const url = await generateActingReference({
          character: { ...character, portraitUrl: portrait },
          projectId,
          userId,
          videoWorkflowId: run.videoWorkflowId,
        });
        if (url !== null) {
          performanceMade.set(character.id, url);
        }
      }
    }

    /* 慢 IO 在锁外；回写收进 per-project 内容写锁，只叠本轮产出的角色。 */
    await withProductionContentLock(projectId, async () => {
      const fresh = await productionRepository.getForUser(userId, projectId);
      const freshCharacters = isCharacterArray(fresh?.characters) ? fresh.characters : [];
      const merged = freshCharacters.map((character) => {
        const url = made.get(character.id);
        const withPortrait =
          url === undefined
            ? character
            : withPortraitCandidate(character, { createdAt: Date.now(), source: "local", url });
        const performance = performanceMade.get(character.id);
        return performance === undefined
          ? withPortrait
          : { ...withPortrait, performanceUrl: performance };
      });
      reviewTargets = merged;
      await productionRepository.patchContent(userId, projectId, { characters: merged });
    });

    const performanceNote = run.videoWorkflowId
      ? `；表演参考：${performanceMade.size} 条`
      : "；未配视频工作流，跳过表演参考";
    summary = `角色定妆照：${made.size}/${targets.length} 成功${performanceNote}`;
  }

  const runWithFailures = appendCharacterFailures(run, "render_character_refs", failures);
  const reviewed = await reviewCharacterAssets(
    userId,
    projectId,
    runWithFailures,
    reviewTargets,
    "portrait",
  );
  return {
    ok: true,
    summary,
    run: appendRunStep(
      { ...reviewed, characterRefsDone: true },
      {
        detail: summary,
        kind: failures.length === 0 ? "info" : "warn",
        ok: true,
        ts: new Date().toISOString(),
      },
    ),
  };
}

/**
 * 角色三视图执行器（ISSUE #6264）：定妆照之后的一步，从每个角色的定妆照派生正/侧/背三视图，
 * 回写 `threeViewUrl`。复用图类工作流（`synthesizeFirstFrame` 带定妆照作参考）。
 * 单角色失败只记日志、不阻断；没配图类工作流则整步跳过。三视图随后经 `threeViewRefsOf`
 * 回流进镜头生图参考（大角度变化锁身份）。
 */
export async function execCharacterThreeViews(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: Production,
): Promise<CharacterRefsResult> {
  if (!run.imageWorkflowId) {
    return {
      ok: true,
      summary: "未配置图类工作流，跳过角色三视图",
      run: { ...run, characterThreeViewsDone: true },
    };
  }
  const characters = isCharacterArray(row.characters) ? row.characters : [];
  const targets = characters.filter((character) => needsThreeView(character));
  let reviewTargets = characters;
  let summary = "角色三视图已齐";
  const failures: Array<string> = [];

  if (targets.length > 0) {
    const made = new Map<string, string>();
    for (const character of targets) {
      const portrait = character.portraitUrl;
      if (typeof portrait !== "string" || portrait === "") {
        continue;
      }
      try {
        const { imageUrl } = await synthesizeFirstFrame({
          negative: buildCharacterNegative(character),
          projectId,
          prompt: threeViewPromptOf(character),
          referenceImages: [portrait],
          seed: randomSeed(),
          size: shotSizeFor(),
          userId,
          workflowId: run.imageWorkflowId,
        });
        made.set(character.id, imageUrl);
      } catch (error: unknown) {
        /* 单角色失败：不影响其它角色与后续阶段；缺图仍能在工坊手动补，但原因必须留痕。 */
        const detail = `角色 ${character.id} ${errorText(error, "三视图失败")}`;
        logger.warn(`[run] project=${projectId} ${detail}`);
        failures.push(detail);
      }
    }

    await withProductionContentLock(projectId, async () => {
      const fresh = await productionRepository.getForUser(userId, projectId);
      const freshCharacters = isCharacterArray(fresh?.characters) ? fresh.characters : [];
      const merged = freshCharacters.map((character) => {
        const url = made.get(character.id);
        return url === undefined ? character : { ...character, threeViewUrl: url };
      });
      reviewTargets = merged;
      await productionRepository.patchContent(userId, projectId, { characters: merged });
    });
    summary = `角色三视图：${made.size}/${targets.length} 成功`;
  }

  const runWithFailures = appendCharacterFailures(run, "render_character_three_views", failures);
  const reviewed = await reviewCharacterAssets(
    userId,
    projectId,
    runWithFailures,
    reviewTargets,
    "threeView",
  );
  return {
    ok: true,
    summary,
    run: appendRunStep(
      { ...reviewed, characterThreeViewsDone: true },
      {
        detail: summary,
        kind: failures.length === 0 ? "info" : "warn",
        ok: true,
        ts: new Date().toISOString(),
      },
    ),
  };
}
