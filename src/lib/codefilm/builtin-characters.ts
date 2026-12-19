/** 代码成片 · 参数化角色（P4-D / 合同 v3）的内置词汇表与合同片段。
 *
 *  与 `builtins.ts` 同一安全边界：角色是**参数化规格**（体型 / 头型 / 眼 / 发 / 服装），
 *  词汇表（发型、服装预设）是仓库内置枚举，合同只准引用 id 与数值 —— 不执行用户代码，
 *  不做自由建模。渲染器固定载荷按这份规格搭角色，新增发型/服装 = 引擎发版。
 */
import { z } from "zod";

import { hexColorSchema } from "./builtins";

/** 内置发型 id（引擎侧各有固定实现）。 */
export const HAIR_STYLE_IDS = ["bob", "long", "twin_tails", "short"] as const;

/** 内置服装预设 id（引擎侧按色板拼装，不做自由剪裁）。 */
export const OUTFIT_PRESET_IDS = ["school_uniform", "traveler_coat"] as const;

/** 眼睛形状。 */
export const EYE_SHAPE_IDS = ["round", "almond", "narrow"] as const;

/** 内置 VRM 资产 id（与 `scripts/renderer/blender/assets/vrm/<id>.vrm` 一一对应）。 */
export const VRM_MODEL_IDS = ["seed_san", "vrm1_constraint_twist"] as const;

/** 参数化角色规格（合同 v3 的 `characters[]` 元素）。全部字段带默认值：给个 id 就能出一版。
 * `modelRef` 指向内置 VRM 资产 id（`scripts/renderer/blender/assets/vrm/<id>.vrm`）；
 * 缺省时走原有参数化角色路径，向后兼容。
 */
export const characterSpecSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().default(""),
    /** 可选：内置 VRM 资产 id。存在时渲染走 VRM 路径，外观参数仅作元数据保留。 */
    modelRef: z.enum(VRM_MODEL_IDS).optional(),
    body: z
      .object({
        /** 身高（米）。 */
        height: z.number().min(1.2).max(2).default(1.55),
        /** 体型系数：0.6 瘦 / 1.2 壮。 */
        build: z.number().min(0.6).max(1.2).default(0.9),
      })
      .strict()
      .prefault({}),
    head: z
      .object({
        /** 颌线：0 圆 / 1 尖。 */
        jaw: z.number().min(0).max(1).default(0.5),
        cheek: z.number().min(0).max(1).default(0.5),
        chin: z.number().min(0).max(1).default(0.5),
      })
      .strict()
      .prefault({}),
    eyes: z
      .object({
        /** 相对基准的缩放（0.5 小 / 1.5 大）。 */
        size: z.number().min(0.5).max(1.5).default(1),
        shape: z.enum(EYE_SHAPE_IDS).default("almond"),
        irisColor: hexColorSchema.default("#5a3b2e"),
      })
      .strict()
      .prefault({}),
    hair: z
      .object({
        styleId: z.enum(HAIR_STYLE_IDS).default("bob"),
        color: hexColorSchema.default("#2b1d18"),
      })
      .strict()
      .prefault({}),
    outfit: z
      .object({
        presetId: z.enum(OUTFIT_PRESET_IDS).default("school_uniform"),
        color: hexColorSchema.default("#3a4a6b"),
      })
      .strict()
      .prefault({}),
  })
  .strict();

export type CharacterSpec = z.output<typeof characterSpecSchema>;

/** 内置角色预设：工作台「插入角色」与测试夹具共用这一份（不写库、不落文件）。 */
export const BUILTIN_CHARACTERS: ReadonlyArray<CharacterSpec> = z.array(characterSpecSchema).parse([
  {
    id: "student_girl",
    name: "学生（女）",
    body: { build: 0.8, height: 1.52 },
    eyes: { irisColor: "#6b4a35", shape: "almond", size: 1.1 },
    hair: { color: "#2b1d18", styleId: "long" },
    outfit: { color: "#3a4a6b", presetId: "school_uniform" },
  },
  {
    id: "traveler",
    name: "旅人",
    body: { build: 1, height: 1.72 },
    eyes: { irisColor: "#3f5a46", shape: "narrow", size: 0.95 },
    hair: { color: "#4a3326", styleId: "short" },
    outfit: { color: "#6b5a3a", presetId: "traveler_coat" },
  },
  {
    id: "seed_san",
    name: "Seed-san（VRM）",
    modelRef: "seed_san",
  },
  {
    id: "vrm1_constraint_twist",
    name: "VRM1 Twist（VRM）",
    modelRef: "vrm1_constraint_twist",
  },
]);

/** 外观签名：跨镜/跨集一致性 QA 的比对键（名字与 id 不进签名 —— 改名不算换人）。 */
export function characterSignature(spec: CharacterSpec): string {
  if (spec.modelRef) {
    return JSON.stringify(["vrm", spec.modelRef]);
  }
  return JSON.stringify([
    spec.body.height,
    spec.body.build,
    spec.head.jaw,
    spec.head.cheek,
    spec.head.chin,
    spec.eyes.size,
    spec.eyes.shape,
    spec.eyes.irisColor,
    spec.hair.styleId,
    spec.hair.color,
    spec.outfit.presetId,
    spec.outfit.color,
  ]);
}
