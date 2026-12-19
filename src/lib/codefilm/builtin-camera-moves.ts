/** 运镜模板（P4-D / L3 第一片）：内置注册表，合同只准引用 id 与数值。
 *
 *  时长缺省取镜头时长；参数合并规则与程序化动作一致（内置默认值 ← 合同覆盖）。
 *  安全边界不变：运镜是声明式数据，driver 按固定曲线烘焙，不执行用户脚本。
 */
import { z } from "zod";

export const CAMERA_MOVE_IDS = [
  "push",
  "pull",
  "pan",
  "tilt",
  "dolly",
  "handheld",
  "orbit",
  "crane",
  "truck",
] as const;

/** 合同里的运镜引用（镜头级）。 */
export const cameraMoveSpecSchema = z
  .object({
    moveRef: z.enum(CAMERA_MOVE_IDS),
    params: z.record(z.string(), z.number()).default({}),
    /** 运镜时长（秒）；缺省 = 镜头时长。必须 ≤ 镜头时长。 */
    duration: z.number().positive().optional(),
  })
  .strict();

export type CameraMoveSpec = z.output<typeof cameraMoveSpecSchema>;

export const cameraMoveDefSchema = z
  .object({
    defaults: z.record(z.string(), z.number()),
    id: z.enum(CAMERA_MOVE_IDS),
    label: z.string().min(1),
  })
  .strict();

export type CameraMoveDef = z.output<typeof cameraMoveDefSchema>;

/** 内置运镜表（参数默认值即「一格没填」时的样子）。 */
export const BUILTIN_CAMERA_MOVES: ReadonlyArray<CameraMoveDef> = z
  .array(cameraMoveDefSchema)
  .parse([
    { defaults: { distance: 0.6 }, id: "push", label: "推镜" },
    { defaults: { distance: 0.6 }, id: "pull", label: "拉镜" },
    { defaults: { angle: 25 }, id: "pan", label: "横摇" },
    { defaults: { angle: 20 }, id: "tilt", label: "俯仰" },
    { defaults: { distance: 0.8, height: 0.1 }, id: "dolly", label: "移镜" },
    { defaults: { amplitude: 0.02, rate: 0.8 }, id: "handheld", label: "手持晃动" },
    { defaults: { angle: 35 }, id: "orbit", label: "环绕" },
    { defaults: { height: 0.6 }, id: "crane", label: "升降" },
    { defaults: { distance: 0.8 }, id: "truck", label: "横移" },
  ]);

/** 按 id 取内置运镜（未知返回 undefined）。 */
export function findCameraMove(id: string): CameraMoveDef | undefined {
  return BUILTIN_CAMERA_MOVES.find((move) => move.id === id);
}

/** 内置运镜 id 集合（QA 消息用）。 */
export function cameraMoveIdSet(): ReadonlySet<string> {
  return new Set(BUILTIN_CAMERA_MOVES.map((move) => move.id));
}
