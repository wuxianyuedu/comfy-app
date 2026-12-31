import "server-only";

import { TRPCError } from "@trpc/server";
import { completeLLMStructured } from "~/lib/llm/server";
import { buildShotVideoReviewMessages } from "~/lib/llm/prompts";
import { normalizeReviewVerdict } from "~/lib/production/review-types";
import type { ReviewVerdict } from "~/lib/production/review-types";
import {
  applyRubricThreshold,
  renderRubricForPrompt,
  rubricFor,
} from "~/lib/production/review-rubrics";
import type { Production } from "~/server/db/schema";
import { extractMidFrameUrl, extractTailFrameUrl } from "~/server/film/tail-frame";

import { characterRefsOf } from "./review-refs";
import { str, VERDICT_SCHEMA, visionConfigOrThrow, nowIso } from "./review-parts";

const REVIEW_FRAME_FRACTIONS = [0, 0.25, 0.5, 0.75] as const;

/** 抽 5 帧（首帧 / 25% / 中帧 / 75% / 末帧）：比三帧更容易暴露中段漂移与闪烁。 */
async function extractReviewFrames(videoUrl: string, duration: number): Promise<Array<string>> {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 3;
  const frames = await Promise.all([
    ...REVIEW_FRAME_FRACTIONS.map((fraction) =>
      extractMidFrameUrl(videoUrl, Math.round(safeDuration * fraction * 100) / 100),
    ),
    extractTailFrameUrl(videoUrl),
  ]);
  const urls = frames.filter((url): url is string => typeof url === "string" && url !== "");
  if (urls.length === 0) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "视频抽帧失败（ffmpeg 缺失或片段不可读），无法做视频评审",
    });
  }
  return urls;
}

/**
 * 视频视觉评审内核：抽首 / 25% / 中 / 75% / 末五帧并与生效定妆照比对，按 shotImage rubric
 * （动漫项目自动走动漫量表）判定；无写副作用，调用方决定判定落到哪。
 */
export async function scoreShotVideo(
  row: Pick<Production, "characters" | "type">,
  rec: Record<string, unknown>,
  videoUrl: string,
  durationOverride?: number,
): Promise<ReviewVerdict> {
  const recDuration =
    typeof rec["duration"] === "number" && rec["duration"] > 0 ? rec["duration"] : 3;
  const duration =
    durationOverride !== undefined && durationOverride > 0 ? durationOverride : recDuration;
  const frameUrls = await extractReviewFrames(videoUrl, duration);
  const { characterNames, portraitUrls } = characterRefsOf(row, rec);
  const cfg = await visionConfigOrThrow();
  const rubric = rubricFor("shotImage", row.type);
  const raw = await completeLLMStructured(
    cfg,
    buildShotVideoReviewMessages(
      {
        characterNames,
        frameUrls,
        portraitUrls,
        prompt: str(rec, "prompt") || str(rec, "description"),
        shotType: str(rec, "shotType"),
        cameraAngle: str(rec, "cameraAngle"),
      },
      rubric ? renderRubricForPrompt(rubric) : undefined,
    ),
    VERDICT_SCHEMA,
  );
  const verdict = normalizeReviewVerdict({
    pass: raw.pass,
    issues: raw.issues,
    suggestion: raw.suggestion,
    scoredAt: nowIso(),
    ...(raw.scores ? { scores: raw.scores } : {}),
    ...(rubric ? { rubricVersion: rubric.version } : {}),
  });
  if (!verdict) {
    throw new TRPCError({
      code: "UNPROCESSABLE_CONTENT",
      message: "模型视频评审返回缺 pass 判据（无法归一成判定）",
    });
  }
  return applyRubricThreshold(verdict, rubric);
}
