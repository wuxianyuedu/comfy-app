/** 制片合同的唯一 Zod schema（CodeFilm 的事实源）。
 *
 * 合同是「代码驱动生成」里 LLM 与渲染器之间的唯一契约：它是结构化数据而非自由
 * 代码，渲染后端从它编译出镜头任务。类型由 `z.output` 派生，避免两份声明漂移
 * （规范 §12 / workshop/types 的同一做法）。
 *
 * 纯逻辑、无 IO、无 Node 内建、无 server-only —— 客户端预览与服务端校验共用同一份。 */
import { z } from "zod";

import { poseKeyframeSchema } from "./action-library";
import {
  hexColorSchema,
  lightSpecSchema,
  paletteSchema,
  setPieceSchema,
  skySchema,
  vec3Schema,
} from "./builtins";
import { characterSpecSchema } from "./builtin-characters";
import { cameraMoveSpecSchema } from "./builtin-camera-moves";
import { compositionIdSchema } from "./builtin-compositions";
import { cutSpecSchema } from "./builtin-cuts";
import { lineStyleSchema } from "./builtin-line-styles";

/** 世界里的一个实体（场景 / 道具 / 角色）：共享地图的条目。
 *  id 在镜头动作节拍里被引用，静态 QA 据此判引用可解析。 */
export const layoutEntitySchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(["scene", "prop", "character"]),
    position: z.object({
      x: z.number(),
      y: z.number(),
      z: z.number().default(0),
    }),
    bounds: z
      .object({
        width: z.number().positive(),
        height: z.number().positive(),
      })
      .optional(),
    props: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

/** 动作节拍：镜内某一时刻某实体做的动作。
 *  t 为镜内相对秒数；actorId 必须引用 layout 中的实体（QA 校验）。
 *
 *  P2 起可引用动作库 id（`actionRef`）；`keyframes` 给自定义关键帧覆盖。
 *  两者都不给时退化为 P0 的自由文本 `action`（向后兼容旧合同）。 */
export const actionBeatSchema = z
  .object({
    action: z.string().min(1),
    /** 引用 `action-library` 里的招式 id；QA 校验可解析。 */
    actionRef: z.string().min(1).optional(),
    actorId: z.string().min(1),
    easing: z.string().optional(),
    fxRef: z.string().optional(),
    /** 自定义关键帧（覆盖动作库的默认关键帧）。 */
    keyframes: z.array(poseKeyframeSchema).optional(),
    t: z.number().nonnegative(),
    targetId: z.string().min(1).optional(),
  })
  .strict();

/** 镜头机位（v2，程序化后端按它摆相机）。 */
export const cameraSpecSchema = z
  .object({
    /** v4（L3）：运镜模板引用；省略 = 固定机位。 */
    move: cameraMoveSpecSchema.optional(),
    /** v4（L3）：构图模板；省略 = 机位自带构图。 */
    composition: compositionIdSchema.optional(),
    /** 光圈：省略 = 关景深。 */
    fstop: z.number().positive().max(64).optional(),
    /** 焦距（毫米）。 */
    lens: z.number().positive().max(300).default(35),
    position: vec3Schema,
    target: vec3Schema,
  })
  .strict();

/** 程序化动作的一次使用：`actorId` 必须引用 `props` 里的道具。 */
export const proceduralActionUseSchema = z
  .object({
    actionRef: z.string().min(1),
    actorId: z.string().min(1),
    /** 覆盖内置动作的默认时长（秒）。 */
    duration: z.number().positive().max(30).optional(),
    /** 覆盖内置动作的默认参数（只许覆盖已有键，值必须是数）。 */
    params: z.record(z.string(), z.number()).optional(),
    /** 相对镜头起点的秒数。 */
    t: z.number().nonnegative(),
  })
  .strict();

/** 一个镜头的完整规格。字段对齐工坊 Shot 的对外语义，另加动作编排字段。 */
export const shotSpecSchema = z
  .object({
    /** v6（L3）：本镜线稿档位；enhanced = 启用线压感/干笔（特写用），default = 干净。 */
    lineQuality: z.enum(["default", "enhanced"]).default("default"),
    id: z.string().min(1),
    index: z.number().int().nonnegative(),
    sceneId: z.string().default(""),
    sceneHeading: z.string().default(""),
    shotType: z
      .enum(["extreme_wide", "wide", "full", "medium", "close", "extreme_close", "poi", "pod"])
      .default("medium"),
    description: z.string().default(""),
    characterIds: z.array(z.string()).default([]),
    duration: z.number().positive(),
    transition: z.enum(["cut", "dissolve", "fade"]).default("cut"),
    motion: z.enum(["low", "medium", "high"]).default("medium"),
    camera: z.string().default(""),
    /** v2：机位（程序化后端按它摆相机）。自由文本 `camera` 仍留给提示词。 */
    cameraSpec: cameraSpecSchema.optional(),
    /** v2：本镜的程序化动作（引用内置动作 id，主体是 `props` 里的道具）。 */
    actions: z.array(proceduralActionUseSchema).default([]),
    actionBeats: z.array(actionBeatSchema).default([]),
  })
  .strict();

/** 全局时间轴的一个切片：镜头的帧偏移。 */
export const timelineSliceSchema = z
  .object({
    shotId: z.string().min(1),
    startFrame: z.number().int().nonnegative(),
    endFrame: z.number().int().positive(),
  })
  .strict()
  .refine((slice) => slice.endFrame > slice.startFrame, {
    message: "endFrame 必须大于 startFrame",
  });

/** 静态 QA 的阈值与开关。 */
export const qaRulesSchema = z
  .object({
    checkContinuity: z.boolean().default(true),
    checkDurationSum: z.boolean().default(true),
    maxShots: z.number().int().positive().default(64),
    maxFrames: z.number().int().positive().default(10_000),
  })
  .strict();

/** 程序化道具：镜头里可动的实体（纸张 / 盒子）。动作写在**镜头**的 `actions` 里。 */
export const propSpecSchema = z
  .object({
    color: hexColorSchema,
    id: z.string().min(1),
    kind: z.enum(["sheet", "box"]).default("sheet"),
    position: vec3Schema,
    rotationDeg: vec3Schema.default({ x: 0, y: 0, z: 0 }),
    shadowColor: hexColorSchema.optional(),
    /** 纸张边长 / 盒子边长（米）。 */
    size: z.number().positive().max(10).default(0.7),
  })
  .strict();

/** 渲染规格（v2）：程序化后端一次成片的画质与美术参数。省略整块 = 旧合同行为。 */
export const renderSpecSchema = z
  .object({
    backend: z.enum(["blender", "ffmpeg", "three"]).default("blender"),
    bloom: z
      .object({
        quality: z.enum(["High", "Medium", "Low"]).default("High"),
        size: z.number().min(0).max(1).default(0.5),
        strength: z.number().nonnegative().max(4).default(0.3),
        threshold: z.number().nonnegative().max(4).default(1),
      })
      .strict()
      .optional(),
    /** 内联灯（与场景预设自带的灯合并；一盏都不给就是黑场，QA 会拦）。 */
    lights: z.array(lightSpecSchema).default([]),
    /** 墨线颜色（省略用 `#3a1620`）。 */
    outlineColor: hexColorSchema.default("#3a1620"),
    /** 墨线宽度（像素）。 */
    outlineWidth: z.number().positive().max(12).default(2),
    /** v5（L3）：线稿样式；省略 = 沿用 outlineWidth 的干净墨线。 */
    lineStyle: lineStyleSchema.optional(),
    /** 程序化配乐（L3 声音）：`dusk` / `night` = 内置 80 BPM 循环谱面（日/夜两套）；省略 = 无声成片。 */
    musicRef: z.enum(["dusk", "night"]).optional(),
    /** 内联配色（与 paletteRef 二选一）。 */
    palette: paletteSchema.optional(),
    /** 引用内置配色 id（`builtins.BUILTIN_PALETTES`）。 */
    paletteRef: z.string().optional(),
    /** EEVEE 采样数。 */
    samples: z.number().int().positive().max(256).default(24),
    /** 引用内置场景预设 id（`builtins.BUILTIN_SETS`），与 `sets` 内联件并存。 */
    setPresetRefs: z.array(z.string()).default([]),
    /** 画面尺寸 `宽x高`。 */
    size: z
      .string()
      .regex(/^\d{2,4}x\d{2,4}$/, "尺寸形如 1280x720")
      .default("1280x720"),
    /** 内联天穹（与 skyRef 二选一）。 */
    sky: skySchema.optional(),
    /** 引用内置天穹 id（`builtins.BUILTIN_SKIES`）。 */
    skyRef: z.string().optional(),
  })
  .strict();

/** 制片合同顶层。renderBackend 在 P0 只接受 "comfy"，代码渲染后端 P3 才开放。 */
export const codeFilmContractSchema = z
  .object({
    meta: z
      .object({
        title: z.string().min(1),
        type: z
          .enum(["short_video", "micro_film", "animation", "ad", "comic", "other"])
          .default("animation"),
        tone: z.string().default(""),
        logline: z.string().default(""),
        fps: z.number().int().positive().default(24),
      })
      .strict(),
    layout: z.array(layoutEntitySchema).default([]),
    shots: z.array(shotSpecSchema).min(1),
    /** v2：整片共用的静态场景件（程序化后端消费；旧合同为空数组）。 */
    sets: z.array(setPieceSchema).default([]),
    /** v2：镜头里可动的道具（纸张 / 盒子）。 */
    props: z.array(propSpecSchema).default([]),
    /** v3（P4-D / L2）：参数化角色；旧合同为空数组（逐字节等价）。 */
    characters: z.array(characterSpecSchema).default([]),
    /** v2：程序化渲染规格；省略 = 不启用程序化后端（旧合同逐字节等价）。 */
    render: renderSpecSchema.optional(),
    timeline: z
      .object({
        totalFrames: z.number().int().positive(),
        shots: z.array(timelineSliceSchema),
        /** v4（L3）：切点；省略 = 全硬切。 */
        cuts: z.array(cutSpecSchema).default([]),
      })
      .strict(),
    qaRules: qaRulesSchema.default({
      checkContinuity: true,
      checkDurationSum: true,
      maxShots: 64,
      maxFrames: 10_000,
    }),
    renderBackend: z.enum(["comfy", "code"]).default("comfy"),
  })
  .strict();

export type LayoutEntity = z.output<typeof layoutEntitySchema>;
export type ActionBeat = z.output<typeof actionBeatSchema>;
export type CameraSpec = z.output<typeof cameraSpecSchema>;
export type ProceduralActionUse = z.output<typeof proceduralActionUseSchema>;
export type Character = z.output<typeof characterSpecSchema>;
export type PropSpec = z.output<typeof propSpecSchema>;
export type RenderSpec = z.output<typeof renderSpecSchema>;
export type ShotSpec = z.output<typeof shotSpecSchema>;
export type TimelineSlice = z.output<typeof timelineSliceSchema>;
export type QaRules = z.output<typeof qaRulesSchema>;
export type CodeFilmContract = z.output<typeof codeFilmContractSchema>;
