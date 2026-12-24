import "server-only";

import { findRelaySourceShot, relaySourceIdOfParams, relaySourceIsPending } from "./tail-frame";

export type RelayScheduleShot = {
  heading?: string | null;
  id: string;
  negative: string | null;
  order: number;
  params: unknown;
  prompt: string;
  shotId?: string | null;
  status: string;
  taskId?: string | null;
};

/**
 * 接力链内尚未提交的镜头是否已轮到：来源镜不存在（让生成时回落并留读数）或
 * 已终态才可提交；来源仍在 IDLE / QUEUED / RUNNING 时继续等待，不回落定稿图。
 */
export function isRelayReadyIdle(
  shots: ReadonlyArray<RelayScheduleShot>,
  shot: RelayScheduleShot,
): boolean {
  if (shot.status !== "IDLE") {
    return false;
  }
  const sourceId = relaySourceIdOfParams(shot.params);
  if (sourceId === "") {
    return true;
  }
  const source = findRelaySourceShot(shots, sourceId, {
    id: shot.id,
    shotId: shot.shotId ?? null,
  });
  if (source === undefined) {
    return true;
  }
  return !relaySourceIsPending(source);
}

/** 把已轮到的接力后续镜提交出去；链头之间并行，同一链后镜等前镜终态后的下一拍。 */
export async function scheduleReadyRelayShots(input: {
  filmId: string;
  projectId: string | null;
  shots: Array<RelayScheduleShot>;
  userId: string;
}): Promise<void> {
  const ready = input.shots.filter((shot) => isRelayReadyIdle(input.shots, shot));
  if (ready.length === 0) {
    return;
  }
  const [shotLaunch, comfyui] = await Promise.all([
    import("./shot-launch"),
    import("~/server/workshop/comfyui"),
  ]);
  const production = await shotLaunch.loadFilmProduction(input.userId, input.projectId);
  const wantLipSync = comfyui.lipSyncWorkflowTemplate() !== null;
  const launched = await Promise.all(
    ready.map(async (shot) => {
      const result = await shotLaunch.launchFilmShot({
        filmId: input.filmId,
        production,
        projectId: input.projectId,
        shot: {
          heading: shot.heading ?? null,
          id: shot.id,
          negative: shot.negative,
          order: shot.order,
          params: shot.params,
          prompt: shot.prompt,
          shotId: shot.shotId ?? null,
        },
        userId: input.userId,
        wantLipSync,
      });
      return { result, shot };
    }),
  );
  for (const { result, shot } of launched) {
    shot.status = result.ok ? "QUEUED" : "FAILED";
    if (result.taskId !== undefined) {
      shot.taskId = result.taskId;
    }
  }
}
