/** RenderPlan（P3）：合同 → 声明式渲染计划。
 *
 *  这是「合同是代码」里渲染后端消费的中间表示：纯数据（实体几何 + 每帧指令），
 *  不含任何可执行代码、不拼 rawJson、不碰文件系统。Three.js worker 后续按这份
 *  计划逐帧画；headless 缺位时计划本身仍可离线验证。
 *
 *  与 `contract-to-shots` 的区别：后者落 production（工坊既有草稿），前者面向
 *  代码渲染后端，按全局帧组织，含几何与特效。 */
import { expandKeyframes } from "./keyframe-expander";
import type { CodeFilmContract } from "./contract-schema";

/** 渲染原语：实体在场景里的几何形状。 */
export type RenderPrimitive = {
  id: string;
  kind: "box" | "sphere";
  /** 季级共享地图里的世界坐标。 */
  position: { x: number; y: number; z: number };
  size: { height: number; width: number };
};

/** 单帧指令：某实体在某全局帧的姿态 / 特效。 */
export type FrameCommand = {
  actorId: string;
  frame: number;
  fxRef: string | null;
  pose: string;
  shotId: string;
};

/** VRM 角色预览输入（three 预览用；dataUrl 为内嵌 VRM/GLB）。 */
export type RenderVrmCharacter = {
  actorId: string;
  dataUrl: string;
  modelRef: string;
};

/** 渲染计划：后端唯一输入。 */
export type RenderPlan = {
  entities: Array<RenderPrimitive>;
  fps: number;
  frames: Array<FrameCommand>;
  shots: Array<{ endFrame: number; id: string; startFrame: number }>;
  title: string;
  totalFrames: number;
  vrmCharacters?: Array<RenderVrmCharacter>;
};

/** 合同 → 渲染计划。bounds 缺省时用 1×1 的默认体积（渲染后端的占位档）。 */
export function compileRenderPlan(contract: CodeFilmContract): RenderPlan {
  const entities: Array<RenderPrimitive> = contract.layout.map((entity) => ({
    id: entity.id,
    kind: entity.kind === "character" ? "box" : "sphere",
    position: { x: entity.position.x, y: entity.position.y, z: entity.position.z },
    size: {
      height: entity.bounds?.height ?? 1,
      width: entity.bounds?.width ?? 1,
    },
  }));
  const frames: Array<FrameCommand> = expandKeyframes(contract).map((kf) => ({
    actorId: kf.actorId,
    fxRef: kf.fxRef,
    frame: kf.frame,
    pose: kf.pose,
    shotId: kf.shotId,
  }));
  return {
    entities,
    fps: contract.meta.fps,
    frames,
    shots: contract.timeline.shots.map((slice) => ({
      endFrame: slice.endFrame,
      id: slice.shotId,
      startFrame: slice.startFrame,
    })),
    title: contract.meta.title,
    totalFrames: contract.timeline.totalFrames,
  };
}
