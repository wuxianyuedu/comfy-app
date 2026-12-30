/* sequential-await: 顺序依赖：逐镜文本评审后再按结果决定是否改写提示词，共用生产内容写锁。 */
// run 引擎的**出图前文本评审执行器**：分镜拆完后、花钱生图前先跑零成本文本评审。
import { logger } from "~/lib/core/logger";
import { productionRepository } from "~/lib/core/repository-production";
import {
  appendRunStep,
  type ProductionRun,
  type ProductionRunView,
} from "~/lib/production/run-types";
import { asRecord } from "~/lib/is-record";
import { errorText } from "~/lib/error-message";
import { regenerateShot, reviewContent } from "~/server/agent/review";

import { nowIso, type ExecResult } from "./run-engine-execs-shared";

function withoutRev(map: Record<string, number>, shotId: string): Record<string, number> {
  if (!(shotId in map)) {
    return map;
  }
  return Object.fromEntries(Object.entries(map).filter(([key]) => key !== shotId));
}

function freshShotRevs(
  fresh: Awaited<ReturnType<typeof productionRepository.getForUser>>,
  fallback: Map<string, number>,
): Map<string, number> {
  const revs = new Map(fallback);
  if (!fresh || !Array.isArray(fresh.shots)) {
    return revs;
  }
  for (const item of fresh.shots) {
    const rec = asRecord(item);
    if (!rec || typeof rec["id"] !== "string") {
      continue;
    }
    const rev = rec["rev"];
    if (typeof rev === "number" && Number.isFinite(rev)) {
      revs.set(rec["id"], rev);
    }
  }
  return revs;
}

/**
 * 出图前文本评审执行器：分镜拆完后先跑零成本文本评审；通过则记快照放行生图，
 * 未通过则先改写提示词（`regenerateShot(..., "reprompt")`）并把新 rev 记入收口快照再出图；
 * 评审本身抛错不冒充通过，记为未评审并停在人工停点。
 */
export async function execReviewStoryboard(
  userId: string,
  projectId: string,
  run: ProductionRun,
  view: ProductionRunView,
  shotIds: Array<string>,
): Promise<ExecResult> {
  const reviewed = { ...run.storyboardReviewedRev };
  let passed = { ...run.storyboardPassedRev };
  const unreviewed = new Set(run.unreviewedShotIds);
  const revById = new Map(view.shots.map((shot) => [shot.id, shot.rev]));
  const rewrittenIds: Array<string> = [];
  let nextRun = run;
  const logStep = (ok: boolean, detail: string): void => {
    nextRun = appendRunStep(nextRun, { ts: nowIso(), kind: "review_storyboard", ok, detail });
  };
  let passedCount = 0;
  let unreviewedCount = 0;

  for (const shotId of shotIds) {
    const rev = revById.get(shotId) ?? 0;
    let verdict;
    try {
      verdict = await reviewContent(userId, projectId, "shot", shotId);
    } catch (error: unknown) {
      unreviewed.add(shotId);
      unreviewedCount++;
      const detail = `镜头 ${shotId} ${errorText(error, "出图前文本评审失败")}`;
      logger.warn(`[run] project=${projectId} ${detail}`);
      logStep(false, detail);
      continue;
    }
    if (verdict.pass) {
      reviewed[shotId] = rev;
      passed[shotId] = rev;
      unreviewed.delete(shotId);
      passedCount++;
      logStep(true, `镜头 ${shotId} 出图前文本评审通过`);
      continue;
    }
    try {
      await regenerateShot(userId, projectId, shotId, "reprompt");
      passed = withoutRev(passed, shotId);
      rewrittenIds.push(shotId);
      unreviewed.delete(shotId);
      logStep(false, `镜头 ${shotId} 出图前文本评审未通过：已先改写提示词再出图`);
    } catch (error: unknown) {
      unreviewed.add(shotId);
      unreviewedCount++;
      const detail = `镜头 ${shotId} ${errorText(error, "改写提示词失败")}`;
      logger.warn(`[run] project=${projectId} ${detail}`);
      logStep(false, detail);
    }
  }

  if (rewrittenIds.length > 0) {
    const fresh = await productionRepository.getForUser(userId, projectId);
    const freshRevs = freshShotRevs(fresh, revById);
    for (const shotId of rewrittenIds) {
      reviewed[shotId] = freshRevs.get(shotId) ?? revById.get(shotId) ?? 0;
      unreviewed.delete(shotId);
    }
  }

  const parts = [`${passedCount} 通过`];
  if (rewrittenIds.length > 0) {
    parts.push(`${rewrittenIds.length} 已改写提示词`);
  }
  if (unreviewedCount > 0) {
    parts.push(`${unreviewedCount} 未评审`);
  }
  return {
    ok: true,
    summary: `出图前文本评审：${parts.join(" / ")}`,
    run: {
      ...nextRun,
      storyboardPassedRev: passed,
      storyboardReviewedRev: reviewed,
      unreviewedShotIds: [...unreviewed],
    },
  };
}
