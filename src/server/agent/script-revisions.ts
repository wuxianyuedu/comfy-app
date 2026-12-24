/**
 * 剧本历史版本服务：列表 / 指定版本回退。界面、tRPC、MCP、CLI 共用同一份
 * 落库语义 —— 回退覆盖前先把当前剧本留一版（可撤销），选中版本写回 `production.scriptMarkdown`，
 * 同时作废旧评审与人工裁决（`invalidatedAt`），并清掉 run 上的剧本评审指纹 / 待改写标记。
 */
import "server-only";

import { TRPCError } from "@trpc/server";
import { productionRepository } from "~/lib/core/repository-production";
import { scriptRevisionRepository } from "~/lib/core/repository-script-revision";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import {
  invalidateScriptReviewState,
  normalizeScriptReviewState,
} from "~/lib/production/review-types";
import { normalizeProductionRun } from "~/lib/production/run-types";
import {
  asScriptRevisionReason,
  normalizeRevisionReviewSnapshot,
  scriptCharCount,
  type ScriptRevisionView,
} from "~/lib/production/script-revision";

export type ScriptRevisionList = {
  versions: Array<ScriptRevisionView>;
};

export type RestoreScriptRevisionOutcome = {
  /** 回退后生产数据里的剧本全文。 */
  markdown: string;
  /** 被回退到的版本 id。 */
  restoredId: string;
  /** 回退前的版本 id（失败/同内容时 null）；用它再回退即撤销本次回退。 */
  undoRevisionId: string | null;
};

async function loadProduction(userId: string, projectId: string) {
  const row = await productionRepository.getForUser(userId, projectId);
  if (!row) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "还没有生产数据（先在工坊产出剧本再查看历史版本）",
    });
  }
  return row;
}

/** 列出项目当前保留的全部剧本历史版本（新的在前）；首次访问顺便迁移旧 JSON 留档。 */
export async function listScriptRevisions(
  userId: string,
  projectId: string,
): Promise<ScriptRevisionList> {
  const row = await loadProduction(userId, projectId);
  await scriptRevisionRepository.migrateLegacyRevisions(userId, projectId, row);
  const rows = await scriptRevisionRepository.listForProject(userId, projectId);
  return {
    versions: rows.map((item) => ({
      id: item.id,
      at: item.at.toISOString(),
      reason: asScriptRevisionReason(item.reason),
      charCount: scriptCharCount(item.markdown),
      markdown: item.markdown,
      snapshot: normalizeRevisionReviewSnapshot(item.reviewSnapshot),
    })),
  };
}

/** 回退到指定历史版本：当前内容先留档（可撤销）→ 写回选中版本 → 作废旧评审与人工裁决。 */
export async function restoreScriptRevision(
  userId: string,
  projectId: string,
  revisionId: string,
): Promise<RestoreScriptRevisionOutcome> {
  return withProductionContentLock(projectId, async () => {
    const fresh = await loadProduction(userId, projectId);
    await scriptRevisionRepository.migrateLegacyRevisions(userId, projectId, fresh);
    const target = await scriptRevisionRepository.findByIdForProject(userId, projectId, revisionId);
    if (!target) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: `找不到要回退的剧本版本（id=${revisionId}）`,
      });
    }
    if (target.markdown === fresh.scriptMarkdown) {
      return { undoRevisionId: null, markdown: target.markdown, restoredId: target.id };
    }
    const now = new Date();
    const nowText = now.toISOString();
    const state = normalizeScriptReviewState(fresh.scriptReview);
    const undo = await scriptRevisionRepository.snapshot({
      projectId,
      userId,
      at: now,
      reason: "restore",
      markdown: fresh.scriptMarkdown,
      reviewSnapshot: {
        review: state.review,
        history: state.history,
        humanVerdict: state.humanVerdict,
      },
    });
    const invalidated = invalidateScriptReviewState(fresh.scriptReview, nowText);
    await productionRepository.patchContent(userId, projectId, {
      scriptMarkdown: target.markdown,
      scriptReview: invalidated,
    });
    /* 作废要贯彻到 run：旧「评审已收口 / 待改写」标记会让规划器误以为这份剧本已评过。 */
    const run = normalizeProductionRun(fresh.run);
    if (run.scriptReviewDigest !== "" || run.scriptRevisionPending) {
      await productionRepository.updateRun(userId, projectId, {
        ...run,
        scriptReviewDigest: "",
        scriptRevisionPending: false,
      });
    }
    return {
      undoRevisionId: undo?.id ?? null,
      markdown: target.markdown,
      restoredId: target.id,
    };
  });
}
