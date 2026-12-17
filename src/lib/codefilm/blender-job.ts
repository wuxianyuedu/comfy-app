import { CAMERA_MOVE_IDS, findCameraMove } from "./builtin-camera-moves";
import { LINE_STYLE_PRESETS } from "./builtin-line-styles";
/** 合同 v2 → Blender 渲染作业（`BlenderJob`）的纯映射（P4-A）。
 *
 * 这一层是「声明式合同」与「固定渲染器」之间唯一的翻译口：合同里的预设 id、度/米、
 * 稀疏参数都在这里**解析成完整数值**，作业里不留任何「为省事让渲染器自己猜」的缺省。
 * 渲染驱动（`scripts/renderer/blender/driver.py`）只按这份 JSON 建场景，不读合同、
 * 不识预设 id、也不执行任何用户代码（规格 §7 的安全红线）。
 *
 * 纯逻辑：无 IO、无 Node 内建、无 server-only —— 客户端预览与服务端渲染共用同一份。
 */
import { z } from "zod";

import {
  BUILTIN_SKIES,
  findPalette,
  findProceduralAction,
  findSetPreset,
  findSky,
  type LightSpec,
  type PaletteSpec,
  type SetPiece,
  type SkySpec,
} from "./builtins";
import type {
  CameraSpec,
  CodeFilmContract,
  ProceduralActionUse,
  RenderSpec,
} from "./contract-schema";

/** 三维 → 数组（作业是给 Python 读的，数组比 {x,y,z} 少一层解析）。 */
function vec(v: { x: number; y: number; z: number }): [number, number, number] {
  return [v.x, v.y, v.z];
}

/** 度 → 弧度。 */
function rad(v: { x: number; y: number; z: number }): [number, number, number] {
  const k = Math.PI / 180;
  return [v.x * k, v.y * k, v.z * k];
}

/** 作业里的一件静态场景（已解析完预设）。 */
export const jobSetSchema = z
  .object({
    castShadow: z.boolean(),
    color: z.string(),
    flat: z.boolean(),
    id: z.string().min(1),
    kind: z.enum(["box", "grid", "cylinder", "plane", "sphere"]),
    position: z.tuple([z.number(), z.number(), z.number()]),
    rotation: z.tuple([z.number(), z.number(), z.number()]),
    shadowColor: z.string().optional(),
    size: z.tuple([z.number(), z.number(), z.number()]),
    smooth: z.boolean(),
  })
  .strict();

/** 作业里的一盏灯（读数强度口径，见引擎 cel.py 文件头）。 */
export const jobLightSchema = z
  .object({
    angleDeg: z.number(),
    color: z.string(),
    direction: z.tuple([z.number(), z.number(), z.number()]),
    keyLight: z.boolean(),
    strength: z.number(),
  })
  .strict();

/** 作业里的一个可动道具（动作参数已与内置默认值合并）。 */
export const jobPropSchema = z
  .object({
    actions: z.array(
      z
        .object({
          duration: z.number().positive(),
          id: z.string().min(1),
          params: z.record(z.string(), z.number()),
          t: z.number().nonnegative(),
        })
        .strict(),
    ),
    color: z.string(),
    id: z.string().min(1),
    kind: z.enum(["sheet", "box"]),
    position: z.tuple([z.number(), z.number(), z.number()]),
    rotation: z.tuple([z.number(), z.number(), z.number()]),
    shadowColor: z.string().optional(),
    size: z.number().positive(),
  })
  .strict();

/** 渲染作业：驱动唯一输入。 */
/** 作业里的角色（合同 v3 展开后的形状：默认值已补齐，引擎按字段搭角色）。 */
const jobCharacterSchema = z
  .object({
    actions: z.array(
      z
        .object({
          duration: z.number().positive(),
          id: z.string().min(1),
          params: z.record(z.string(), z.number()),
          t: z.number().nonnegative(),
        })
        .strict(),
    ),
    id: z.string().min(1),
    name: z.string(),
    modelRef: z.string().min(1).nullable().default(null),
    body: z.object({ height: z.number(), build: z.number() }).strict(),
    head: z.object({ jaw: z.number(), cheek: z.number(), chin: z.number() }).strict(),
    eyes: z
      .object({
        size: z.number(),
        shape: z.enum(["round", "almond", "narrow"]),
        irisColor: z.string(),
      })
      .strict(),
    hair: z.object({ styleId: z.string(), color: z.string() }).strict(),
    outfit: z.object({ presetId: z.string(), color: z.string() }).strict(),
  })
  .strict();

export const blenderJobSchema = z
  .object({
    bloom: z
      .object({
        quality: z.string(),
        size: z.number(),
        strength: z.number(),
        threshold: z.number(),
      })
      .strict()
      .nullable(),
    camera: z
      .object({
        /* 机位安全边界：预设给了就钳制构图 / 运镜，null = 不钳制（开阔场景）。 */
        bounds: z
          .object({
            max: z.tuple([z.number(), z.number(), z.number()]),
            min: z.tuple([z.number(), z.number(), z.number()]),
          })
          .strict()
          .nullable(),
        fstop: z.number().nullable(),
        lens: z.number(),
        /* 构图（L3）：模板 id；null = 机位自带构图。 */
        composition: z
          .enum(["rule_of_thirds", "center", "low_angle", "over_shoulder", "symmetry", "diagonal"])
          .nullable(),
        /* 运镜（L3）：duration + 合并后的参数；null = 固定机位。 */
        move: z
          .object({
            duration: z.number().positive(),
            id: z.enum(CAMERA_MOVE_IDS),
            params: z.record(z.string(), z.number()),
          })
          .strict()
          .nullable(),
        position: z.tuple([z.number(), z.number(), z.number()]),
        target: z.tuple([z.number(), z.number(), z.number()]),
      })
      .strict(),
    fps: z.number().int().positive(),
    frames: z.number().int().positive(),
    lights: z.array(jobLightSchema),
    lineQuality: z.enum(["default", "enhanced"]),
    outline: z.object({ color: z.string(), opacity: z.number(), width: z.number() }).strict(),
    palette: z
      .object({
        base: z.string(),
        deep: z.string().nullable(),
        line: z.string(),
        shadow: z.string().nullable(),
        tDeep: z.number().nullable(),
        tLit: z.number().nullable(),
      })
      .strict(),
    props: z.array(jobPropSchema),
    characters: z.array(jobCharacterSchema).default([]),
    samples: z.number().int().positive(),
    sets: z.array(jobSetSchema),
    shotId: z.string().min(1),
    size: z.tuple([z.number().int().positive(), z.number().int().positive()]),
    sky: z.record(z.string(), z.unknown()),
    version: z.literal(1),
  })
  .strict();

export type BlenderJob = z.output<typeof blenderJobSchema>;

/** 合同里找不到可渲染的内容时抛出（服务层转成 PRECONDITION_FAILED，带可读原因）。 */
export class BlenderJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlenderJobError";
  }
}

/** 解析配色：内联优先，其次引用内置；都没有就用第一套内置（合同 QA 已挡这一档）。 */
function resolvePalette(render: RenderSpec): PaletteSpec {
  if (render.palette !== undefined) {
    return render.palette;
  }
  const preset = render.paletteRef === undefined ? undefined : findPalette(render.paletteRef);
  const fallback = findPalette("paper_red");
  const palette = preset ?? fallback;
  if (palette === undefined) {
    throw new BlenderJobError("找不到可用配色");
  }
  return palette;
}

/** 解析天穹：内联优先，其次引用内置，最后用黄昏（内置顺序的第一套）。 */
function resolveSky(render: RenderSpec): SkySpec {
  if (render.sky !== undefined) {
    return render.sky;
  }
  if (render.skyRef !== undefined) {
    const preset = findSky(render.skyRef);
    if (preset !== undefined) {
      return preset;
    }
  }
  const fallback = BUILTIN_SKIES[0];
  if (fallback === undefined) {
    throw new BlenderJobError("找不到可用天穹预设");
  }
  return fallback;
}

/** 机位安全边界（作业里是元组：驱动按 [x,y,z] 读）。 */
type CameraBounds = { max: [number, number, number]; min: [number, number, number] };

/** 场景件 + 预设件合并（预设在前，内联件可覆盖同名 id）；灯按「内联 + 预设」顺序合并。
 *  机位边界取第一个带 bounds 的预设（同一镜头一般只用一个场景）。 */
function resolveSets(
  render: RenderSpec,
  inline: ReadonlyArray<SetPiece>,
): { bounds: CameraBounds | null; lights: Array<LightSpec>; sets: Array<SetPiece> } {
  const pieces = new Map<string, SetPiece>();
  const lights: Array<LightSpec> = [...render.lights];
  let bounds: CameraBounds | null = null;
  for (const ref of render.setPresetRefs) {
    const preset = findSetPreset(ref);
    if (preset === undefined) {
      throw new BlenderJobError(`未知场景预设 ${ref}`);
    }
    for (const piece of preset.pieces) {
      pieces.set(piece.id, piece);
    }
    lights.push(...preset.lights);
    if (bounds === null && preset.camera?.bounds !== undefined) {
      const box = preset.camera.bounds;
      bounds = {
        max: [box.max.x, box.max.y, box.max.z],
        min: [box.min.x, box.min.y, box.min.z],
      };
    }
  }
  for (const piece of inline) {
    pieces.set(piece.id, piece);
  }
  if (pieces.size === 0) {
    throw new BlenderJobError("场景为空：合同既没有内联 sets，也没有可解析的 setPresetRefs");
  }
  if (lights.length === 0) {
    throw new BlenderJobError("没有灯：场景预设里至少要有一盏平行光");
  }
  return { bounds, lights, sets: [...pieces.values()] };
}

/** 动作参数：内置默认值 + 合同覆盖，缺键补默认；未知键由 QA 拦截。 */
function resolveAction(use: ProceduralActionUse): {
  duration: number;
  id: string;
  params: Record<string, number>;
  t: number;
} {
  const def = findProceduralAction(use.actionRef);
  if (def === undefined) {
    throw new BlenderJobError(`未知程序化动作 ${use.actionRef}`);
  }
  const params: Record<string, number> = { ...def.params };
  for (const [key, value] of Object.entries(use.params ?? {})) {
    params[key] = value;
  }
  return {
    duration: use.duration ?? def.duration,
    id: def.id,
    params,
    t: use.t,
  };
}

/** `1280x720` → `[1280, 720]`，并挡住会拖爆显存/时长的超大尺寸。 */
function parseSize(size: string): [number, number] {
  const match = /^(?<width>\d{2,4})x(?<height>\d{2,4})$/.exec(size);
  if (match === null) {
    throw new BlenderJobError(`尺寸写法不合法：${size}（形如 1280x720）`);
  }
  const parts = match.groups ?? {};
  const width = Number(parts.width ?? 0);
  const height = Number(parts.height ?? 0);
  if (width * height > 3840 * 2160) {
    throw new BlenderJobError(`尺寸 ${size} 超过 4K 上限`);
  }
  return [width, height];
}

/**
 * 合同 → 作业。`shotId` 决定镜头、帧数与机位；时间轴帧数按合同 `meta.fps` 计。
 * 失败（缺镜头 / 缺机位 / 空场景 / 未知 id）抛 `BlenderJobError`，由调用方转成可读错误。
 */
export function compileBlenderJob(contract: CodeFilmContract, shotId: string): BlenderJob {
  const render = contract.render;
  if (render === undefined) {
    throw new BlenderJobError("合同没有 render 块：先给程序化渲染参数（render.backend = blender）");
  }
  if (render.backend !== "blender") {
    throw new BlenderJobError(`render.backend=${render.backend}，这份作业只给 blender 后端用`);
  }
  const shot = contract.shots.find((item) => item.id === shotId);
  if (shot === undefined) {
    throw new BlenderJobError(`合同里没有镜头 ${shotId}`);
  }
  const slice = contract.timeline.shots.find((item) => item.shotId === shotId);
  if (slice === undefined) {
    throw new BlenderJobError(`时间轴里没有镜头 ${shotId} 的切片`);
  }
  const camera: CameraSpec | undefined = shot.cameraSpec;
  if (camera === undefined) {
    throw new BlenderJobError(`镜头 ${shotId} 没有机位（cameraSpec）`);
  }

  const { bounds, lights, sets } = resolveSets(render, contract.sets);
  const palette = resolvePalette(render);
  const sky = resolveSky(render);
  const frames = slice.endFrame - slice.startFrame;
  if (frames <= 0) {
    throw new BlenderJobError(`镜头 ${shotId} 的帧数为 ${frames}，必须大于 0`);
  }

  const job: BlenderJob = {
    bloom:
      render.bloom === undefined
        ? null
        : {
            quality: render.bloom.quality,
            size: render.bloom.size,
            strength: render.bloom.strength,
            threshold: render.bloom.threshold,
          },
    camera: {
      bounds,
      composition: camera.composition ?? null,
      fstop: camera.fstop ?? null,
      lens: camera.lens,
      move: (() => {
        const move = camera.move;
        if (move === undefined) {
          return null;
        }
        const def = findCameraMove(move.moveRef);
        if (def === undefined) {
          return null;
        }
        return {
          duration: move.duration ?? shot.duration,
          id: def.id,
          params: { ...def.defaults, ...move.params },
        };
      })(),
      position: vec(camera.position),
      target: vec(camera.target),
    },
    fps: contract.meta.fps,
    frames,
    lineQuality: shot.lineQuality,
    lights: lights.map((light) => ({
      angleDeg: light.angleDeg,
      color: light.color,
      direction: vec(light.direction),
      keyLight: light.keyLight,
      strength: light.strength,
    })),
    outline: (() => {
      const style = render.lineStyle;
      const preset =
        style?.presetRef === undefined ? undefined : LINE_STYLE_PRESETS[style.presetRef];
      return {
        color: render.outlineColor,
        opacity: style?.opacity ?? preset?.opacity ?? 1,
        width: style?.width ?? preset?.width ?? render.outlineWidth,
      };
    })(),
    palette: {
      base: palette.base,
      deep: palette.deep ?? null,
      line: palette.line,
      shadow: palette.shadow ?? null,
      tDeep: palette.tDeep ?? null,
      tLit: palette.tLit ?? null,
    },
    props: contract.props.map((prop) => ({
      actions: shot.actions.filter((use) => use.actorId === prop.id).map(resolveAction),
      color: prop.color,
      id: prop.id,
      kind: prop.kind,
      position: vec(prop.position),
      rotation: rad(prop.rotationDeg),
      shadowColor: prop.shadowColor,
      size: prop.size,
    })),
    characters: contract.characters.map((character) => ({
      actions: shot.actions.filter((use) => use.actorId === character.id).map(resolveAction),
      id: character.id,
      name: character.name,
      modelRef: character.modelRef ?? null,
      body: character.body,
      head: character.head,
      eyes: character.eyes,
      hair: character.hair,
      outfit: character.outfit,
    })),
    samples: render.samples,
    sets: sets.map((piece) => ({
      castShadow: piece.castShadow,
      color: piece.color,
      flat: piece.flat,
      id: piece.id,
      kind: piece.kind,
      position: vec(piece.position),
      rotation: rad(piece.rotationDeg),
      size: vec(piece.size),
      smooth: piece.smooth,
    })),
    shotId,
    size: parseSize(render.size),
    sky: { ...sky },
    version: 1,
  };
  // 作业再自检一遍：合同与映射任何一处漂移都在这里当场红，而不是让 Python 端读半份。
  return blenderJobSchema.parse(job);
}
