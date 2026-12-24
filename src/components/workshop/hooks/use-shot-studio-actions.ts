"use client";
/* sequential-await: 抽卡需按序收集候选任务号后统一优选 */

import { useMemo } from "react";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { useItemAction } from "~/components/ui/use-item-action";
import { autoselectShot } from "~/lib/production/run-client";
import { reviewScoreMean } from "~/lib/production/review-types";
import { fixed } from "~/lib/number-format";
import { WORKSHOP_BATCH_CONCURRENCY } from "~/lib/workshop/generation-client";
import { runWithConcurrency } from "~/lib/async/async-pool";
import { errorMessage } from "~/lib/error-message";
import type { Shot } from "~/lib/workshop/types";

type GenerateShot = (shot: Shot) => Promise<string | null>;

export function useShotStudioCounts(shots: Array<Shot>) {
  const busyCount = useMemo(() => shots.filter((s) => s.status === "running").length, [shots]);
  const doneCount = useMemo(
    () => shots.filter((s) => s.imageUrl !== undefined && s.imageUrl !== "").length,
    [shots],
  );
  const failedCount = useMemo(() => shots.filter((s) => s.status === "failed").length, [shots]);
  const pending = useMemo(
    () =>
      shots.filter(
        (s) =>
          (s.imageUrl === undefined || s.imageUrl === "") &&
          (s.status === "idle" || s.status === "failed"),
      ),
    [shots],
  );
  return { busyCount, doneCount, failedCount, pending };
}

export function useShotGacha({
  generateShot,
  onNotice,
  patchShot,
  projectId,
}: {
  generateShot: GenerateShot;
  onNotice: (message: string) => void;
  patchShot: (id: string, patch: Partial<Shot>) => void;
  projectId: string;
}) {
  const gachaAction = useItemAction();
  const gachaShot = (shot: Shot, count: number): Promise<void> =>
    gachaAction.run(shot.id, async () => {
      const taskIds: Array<string> = [];
      for (let i = 0; i < count; i++) {
        const tid = await generateShot(shot);
        if (tid !== null && tid !== "") {
          taskIds.push(tid);
        }
      }
      if (taskIds.length < 2) {
        onNotice("有效候选不足 2 张（生成失败或无任务行），无法优选");
        return;
      }
      try {
        const res = await autoselectShot(projectId, shot.id, taskIds);
        patchShot(shot.id, {
          taskId: res.winnerTaskId,
          imageUrl: res.winnerImageUrl,
          status: "done",
        });
        const summary = res.candidates
          .map((c) => {
            const mean = c.verdict ? reviewScoreMean(c.verdict) : null;
            return `${c.taskId.slice(-4)}：${mean === null ? "无产物" : (fixed(mean, 1) ?? "?")}`;
          })
          .join(" / ");
        onNotice(`优选完成：…${res.winnerTaskId.slice(-4)} 胜出（${summary}）`);
      } catch (error: unknown) {
        /* catch-ignore: 失败原因经 onNotice 上屏提示 */
        onNotice(errorMessage(error, "优选失败"));
      }
    });
  return { gachaAction, gachaShot };
}

export function useShotBatch({
  generateShot,
  pending,
}: {
  generateShot: GenerateShot;
  pending: Array<Shot>;
}) {
  const batch = useBusyAction();
  async function generateBatch() {
    if (pending.length === 0) {
      return;
    }
    await batch.run(() =>
      /* 有界并发（见 WORKSHOP_BATCH_CONCURRENCY）：在跑的与排队的同存，
       * 不再「await 一条到底再提交下一条」地空转。 */
      runWithConcurrency([...pending], WORKSHOP_BATCH_CONCURRENCY, async (shot) => {
        // 每轮重新检查存活 —— 用户可能在运行中编辑 / 删除。
        if (shot.status === "running" || (shot.imageUrl !== undefined && shot.imageUrl !== "")) {
          return;
        }
        await generateShot(shot);
      }),
    );
  }
  return { batch, generateBatch };
}
