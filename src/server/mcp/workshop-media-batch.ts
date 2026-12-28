import { rootErrorMessage } from "~/lib/error-message";
import type { Shot } from "~/lib/workshop/types";

export type MediaBatchFilter = "missing" | "stale";

export type MediaBatchKind = "image" | "video";

export type SelectBatchShotsResult = {
  missingIds: Array<string>;
  shots: Array<Shot>;
};

export function matchesMediaFilter(
  shot: Shot,
  kind: MediaBatchKind,
  only: MediaBatchFilter,
): boolean {
  if (only === "missing") {
    return kind === "image"
      ? typeof shot.imageUrl !== "string" || shot.imageUrl.trim() === ""
      : typeof shot.clipUrl !== "string" || shot.clipUrl.trim() === "";
  }
  if (kind === "image") {
    return shot.status === "stale";
  }
  return shot.status === "stale" || shot.clipStatus === "stale";
}

/** 批量挑镜：显式 shotIds 保持入参顺序并回报不存在的 id；无 shotIds 时按会话镜序过滤。 */
export function selectBatchShots(
  shots: Array<Shot>,
  options: {
    kind: MediaBatchKind;
    only?: MediaBatchFilter | undefined;
    shotIds?: Array<string> | undefined;
  },
): SelectBatchShotsResult {
  if (options.shotIds === undefined) {
    const only = options.only;
    const selected =
      only === undefined
        ? shots
        : shots.filter((shot) => matchesMediaFilter(shot, options.kind, only));
    return { shots: [...selected], missingIds: [] };
  }
  const byId = new Map(shots.map((shot) => [shot.id, shot]));
  const seen = new Set<string>();
  const selected: Array<Shot> = [];
  const missingIds: Array<string> = [];
  for (const id of options.shotIds) {
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const shot = byId.get(id);
    if (shot === undefined) {
      missingIds.push(id);
      continue;
    }
    if (options.only !== undefined && !matchesMediaFilter(shot, options.kind, options.only)) {
      continue;
    }
    selected.push(shot);
  }
  return { shots: selected, missingIds };
}

export function errorMessage(error: unknown): string {
  return rootErrorMessage(error, "未知错误");
}
