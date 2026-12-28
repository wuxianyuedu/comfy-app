import type { Shot } from "~/lib/workshop/types";

/** 覆盖机位引用的基础动作片段地址（引用无效时返回 undefined）。 */
export function coverageClipUrlOf(
  shot: Pick<Shot, "coverageFromShotId">,
  shots: ReadonlyArray<Pick<Shot, "id" | "clipUrl">>,
): string | undefined {
  const from = shot.coverageFromShotId;
  if (typeof from !== "string" || from === "") {
    return undefined;
  }
  const prev = shots.find((candidate) => candidate.id === from);
  return typeof prev?.clipUrl === "string" && prev.clipUrl !== "" ? prev.clipUrl : undefined;
}
