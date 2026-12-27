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

async function extractReviewFrames(videoUrl: string, duration: number): Promise<Array<string>> {
  const midSeconds = duration > 0 ? duration / 2 : 1.5;
  const frames = await Promise.all([
    extractMidFrameUrl(videoUrl, 0),
    extractMidFrameUrl(videoUrl, midSeconds),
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
 * 视频视觉评审内核：抽首 / 中 / 末三帧并与生效定妆照比对，按 shotImage rubric
 * （动漫项目自动走动漫量表）判定；无写副作用，调用方决定判定落到哪。
 */
export async function scoreShotVideo(
  row: Pick<Production, "characters" | "type">,
  rec: Record<string, unknown>,
  videoUrl: string,
): Promise<ReviewVerdict> {
  const duration = typeof rec["duration"] === "number" && rec["duration"] > 0 ? rec["duration"] : 3;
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
