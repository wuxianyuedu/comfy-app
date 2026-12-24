/* sequential-await: 逐个角色顺序生成表演参考并补抽代表帧，避免并发抢同一执行槽 */
// 角色表演参考的自主生成与旧数据代表帧修复（从 run-character-refs 拆出，守 400 行预算）。
import "server-only";

import { needsPerformance, needsPerformanceFrame } from "~/lib/workshop/acting-reference";
import type { Character } from "~/lib/workshop/types";
import {
  ACTING_REF_DURATION,
  generateActingReference,
  type ActingReferenceAssets,
} from "~/server/film/acting-reference";
import { extractMidFrameUrl } from "~/server/film/tail-frame";

export type { ActingReferenceAssets };

/** 表演参考：定妆照齐了才做，复用视频工作流把静态图变成会动会说话的短参照；
 * 生成时顺手抽中段代表帧存 performanceFrameUrl。失败跳过、不阻断后续阶段。 */
export async function generatePerformanceRefs(opts: {
  characters: Array<Character>;
  made: Map<string, string>;
  projectId: string;
  userId: string;
  videoWorkflowId: string;
}): Promise<Map<string, ActingReferenceAssets>> {
  const performanceMade = new Map<string, ActingReferenceAssets>();
  if (opts.videoWorkflowId === "") {
    return performanceMade;
  }
  for (const character of opts.characters) {
    const portrait = opts.made.get(character.id) ?? character.portraitUrl;
    if (typeof portrait !== "string" || portrait === "") {
      continue;
    }
    const candidate = { ...character, portraitUrl: portrait };
    if (!needsPerformance(candidate)) {
      continue;
    }
    const assets = await generateActingReference({
      character: candidate,
      projectId: opts.projectId,
      userId: opts.userId,
      videoWorkflowId: opts.videoWorkflowId,
    });
    if (assets !== null) {
      performanceMade.set(character.id, assets);
    }
  }
  return performanceMade;
}

/** 旧数据修复：已有表演参考视频但缺代表帧的，就地抽一帧补上。 */
export async function repairPerformanceFrames(
  characters: Array<Character>,
  performanceMade: Map<string, ActingReferenceAssets>,
): Promise<Map<string, string>> {
  const repairs = new Map<string, string>();
  for (const character of characters) {
    if (performanceMade.has(character.id) || !needsPerformanceFrame(character)) {
      continue;
    }
    const videoUrl = typeof character.performanceUrl === "string" ? character.performanceUrl : "";
    const frameUrl = await extractMidFrameUrl(videoUrl, ACTING_REF_DURATION / 2);
    if (frameUrl !== null) {
      repairs.set(character.id, frameUrl);
    }
  }
  return repairs;
}
