/**
 * 影片镜头 `params` 的跨端键名约定（唯一出处）：建片写入、成片连续性 / 五锚核对与
 * 转场判定共用同一组键，避免两处各自写字符串导致「写入键」与「读取键」对不上。
 */
import { asRecord } from "~/lib/is-record";

export const SHOT_PARAM_KEYS = {
  anchors: "anchors",
  characterIds: "characterIds",
  continuityFromShotId: "continuityFromShotId",
  dialogue: "dialogue",
  lipSync: "lipSync",
  sceneHeading: "sceneHeading",
  sceneId: "sceneId",
  tailFrameShotId: "tailFrameShotId",
} as const;

/** 从镜头 params 读取出场角色 id：只收字符串项，形状不对当没有。 */
export function readShotCharacterIds(params: unknown): Array<string> {
  const raw = asRecord(params)?.[SHOT_PARAM_KEYS.characterIds];
  return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
}
