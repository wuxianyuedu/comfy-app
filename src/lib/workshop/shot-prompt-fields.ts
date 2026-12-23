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

/** 镜头提示词三段提示（光线 / 曝光 / 质感），缺省不参与十段结构拼装。 */
export const shotPromptHintsSchema = z.object({
  light: z.string().optional(),
  exposure: z.string().optional(),
  texture: z.string().optional(),
});

export type ShotPromptHints = z.output<typeof shotPromptHintsSchema>;
