// ── 镜头提示词的运镜词表与提示字段 schema ──
// 纯数据 / 纯函数；`types.ts` 再导出，使景别与运镜在同一入口取用。

import { z } from "zod";

/** 运镜词表的唯一取值清单（与景别并列）。 */
export const CAMERA_MOVES = [
  "static",
  "pan",
  "tilt",
  "dolly",
  "zoom",
  "handheld",
  "tracking",
  "crane",
] as const;

export type CameraMove = (typeof CAMERA_MOVES)[number];

/** 默认运镜：清单里的那一档（`normalizeCameraMove` 的回落值）。 */
export const DEFAULT_CAMERA_MOVE: CameraMove = "static";

/** 把外来的运镜值收进清单（容忍大小写 / 首尾空白），不在清单里回落固定镜头。 */
export function normalizeCameraMove(raw: unknown): CameraMove {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return CAMERA_MOVES.find((move) => move === value) ?? DEFAULT_CAMERA_MOVE;
}

export const CAMERA_MOVE_LABELS: Record<CameraMove, string> = {
  static: "固定镜头",
  pan: "横摇",
  tilt: "纵摇",
  dolly: "推拉移",
  zoom: "变焦",
  handheld: "手持",
  tracking: "跟随",
  crane: "升降",
};

/**
 * 机位角度的唯一取值清单（与景别正交）。
 *
 * 景别回答「拍多大」（远 / 中 / 近），机位角度回答「从哪儿拍」（平视 / 仰拍 / 俯拍…）。
 * 此前两者混在 `SHOT_TYPES` 里（`poi` = 仰拍 / `pod` = 俯拍），于是「低角度特写」这种
 * 最常用的表达没法写：景别一格只能填一个值。拆开后两者可自由组合，评审也能分别打分。
 */
export const CAMERA_ANGLES = [
  "eye_level", // 平视
  "low_angle", // 仰拍（低角度）
  "high_angle", // 俯拍（高角度）
  "bird_eye", // 顶拍
  "dutch", // 斜角（荷兰角）
] as const;

export type CameraAngle = (typeof CAMERA_ANGLES)[number];

/** 把外来机位角度值收进清单；认不出（含缺省）→ undefined（这一镜不参与角度评审）。 */
export function normalizeCameraAngle(raw: unknown): CameraAngle | undefined {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return CAMERA_ANGLES.find((angle) => angle === value);
}

/** 旧数据里的机位类景别值（`poi` / `pod`）→ 拆出的机位角度；不是机位类 → undefined。 */
export function legacyCameraAngleOf(shotType: unknown): CameraAngle | undefined {
  if (shotType === "poi") {
    return "low_angle";
  }
  if (shotType === "pod") {
    return "high_angle";
  }
  return undefined;
}

/**
 * 机位角度的统一归一出口：新数据读 `cameraAngle`，老数据把仰拍 / 俯拍塞在 `shotType` 里
 * （`poi` / `pod`）就拆回角度。提示词拼装、模型提示词编译与 LLM 解析共用这一份。
 */
export function resolveCameraAngle(
  rawAngle: unknown,
  legacyShotType?: unknown,
): CameraAngle | undefined {
  return normalizeCameraAngle(rawAngle) ?? legacyCameraAngleOf(legacyShotType);
}

export const CAMERA_ANGLE_LABELS: Record<CameraAngle, string> = {
  eye_level: "平视",
  low_angle: "仰拍",
  high_angle: "俯拍",
  bird_eye: "顶拍",
  dutch: "斜角",
};

/** 机位角度字段：写读两侧共用（`types.ts` 的 `shotBaseSchema` 直接铺开这一项）。 */
export const cameraAngleField = z
  .unknown()
  .transform((value) => normalizeCameraAngle(value))
  .optional()
  .describe(
    "机位角度：eye_level（平视）/ low_angle（仰拍）/ high_angle（俯拍）/ bird_eye（顶拍）/ dutch（斜角）；与景别 shotType 正交，可组合成「低角度特写」",
  );

/** 镜头提示词三段提示（光线 / 曝光 / 质感），缺省不参与十段结构拼装。 */
export const shotPromptHintsSchema = z.object({
  light: z.string().optional(),
  exposure: z.string().optional(),
  texture: z.string().optional(),
});

export type ShotPromptHints = z.output<typeof shotPromptHintsSchema>;
