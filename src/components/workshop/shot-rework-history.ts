import type { ShotReworkHistoryEntry } from "~/lib/workshop/shot-rework";
import type { Shot } from "~/lib/workshop/types";

type StoredShotReworkHistoryEntry = NonNullable<Shot["reworkHistory"]>[number];

/** 省略值为 undefined 的可选字段，把镜头持久化条目收窄成 lib 返修历史条目形状。 */
export function narrowShotReworkHistoryEntry(
  entry: StoredShotReworkHistoryEntry,
): ShotReworkHistoryEntry {
  const { kind, parentTaskId, ...optional } = entry;
  return {
    kind,
    parentTaskId,
    ...(optional.mask === undefined ? {} : { mask: optional.mask }),
    ...(optional.maskRegion === undefined ? {} : { maskRegion: optional.maskRegion }),
    ...(optional.prompt === undefined ? {} : { prompt: optional.prompt }),
    ...(optional.resultImage === undefined ? {} : { resultImage: optional.resultImage }),
    ...(optional.sourceImage === undefined ? {} : { sourceImage: optional.sourceImage }),
    ...(optional.taskId === undefined ? {} : { taskId: optional.taskId }),
    ...(optional.upscaleFactor === undefined ? {} : { upscaleFactor: optional.upscaleFactor }),
  };
}

export function narrowShotReworkHistory(
  entries: Shot["reworkHistory"],
): Array<ShotReworkHistoryEntry> | undefined {
  return entries?.map(narrowShotReworkHistoryEntry);
}
