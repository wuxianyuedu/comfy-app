/**
 * 镜头评审不合格后的重生成动作（从 review.ts 拆出）：gacha 走 `applyShotRedo`，
 * reprompt 先据评审意见产出提示词再 `applyReprompt`；只写内容列。
 */
import "server-only";

import { TRPCError } from "@trpc/server";
import { productionRepository } from "~/lib/core/repository-production";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import type { ReviewMode } from "~/lib/production/review-types";
import { applyReprompt, applyShotRedo } from "~/lib/production/sync";
import { findRecord, listForKind, loadRow, revisePrompt } from "./review-parts";

/**
 * 评审不合格后的重生成动作（镜头）：gacha → `applyShotRedo`（保留提示词，清产物 + 清已存种子 + rev 自增，
 * 下次生图按新 rev 派生不同种子）；reprompt → 未给 `newPrompt` 时先让模型据意见产出提示词，再 `applyReprompt`
 * （换 prompt + 同样的退回语义，种子同样换新）。
 * 只写内容列；reprompt 且无新提示词、无已存判定时用当前文本 + 空意见仍产出改写（不阻断）。
 */
export async function regenerateShot(
  userId: string,
  projectId: string,
  shotId: string,
  mode: ReviewMode,
  newPrompt?: string,
): Promise<void> {
  const row = await loadRow(userId, projectId);
  const shots = listForKind(row, "shot");
  const rec = findRecord(shots, shotId);
  if (!rec) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: `找不到要重生成的镜头（id=${shotId}）`,
    });
  }

  // reprompt：优先用调用方给的提示词；否则让模型据评审意见改写（慢 IO，留在锁外）。
  const trimmedPrompt = newPrompt?.trim();
  const finalPrompt =
    mode === "gacha"
      ? ""
      : trimmedPrompt !== undefined && trimmedPrompt !== ""
        ? trimmedPrompt
        : await revisePrompt(row, rec);

  /* 写回收进 per-project 内容写锁：锁内重读最新 shots 再叠
   * 重生成动作——评审器 / 引擎 / 人工裁决的并发修改不再被旧快照覆盖。 */
  await withProductionContentLock(projectId, async () => {
    const fresh = await loadRow(userId, projectId);
    const freshShots = listForKind(fresh, "shot");
    if (mode === "gacha") {
      await productionRepository.patchContent(userId, projectId, {
        shots: applyShotRedo(freshShots, shotId),
      });
      return;
    }
    await productionRepository.patchContent(userId, projectId, {
      shots: applyReprompt(freshShots, shotId, finalPrompt),
    });
  });
}
