/** 程序化渲染后端的内置词汇（P4-A）：动作 / 配色 / 天穹 / 场景预设。
 *
 * 与 `action-library.ts` 的分工：那边的招式是**给提示词与 Three 预览**用的姿态描述；
 * 这里是给 **Blender 生产后端**消费的、带数值参数的程序化动作与美术预设。
 * 两者都是数据，不是可执行代码 —— 合同（Zod `.strict()`）只能引用这里的 id 与数值，
 * 渲染器是本仓固定载荷，绝不执行用户脚本（设计规格 §7 的安全红线）。
 *
 * 单位：长度用米、角度用度（写进合同给人看的口径），到渲染计划里再换算成弧度。
 * 颜色一律 `#rrggbb`；渲染端按 sRGB 解释（影棚的 `color()` 把它转成线性）。
 */
import { z } from "zod";

/** `#rrggbb`（合同里只认六位，避免缩写与 alpha 在两端解释不一致）。 */
export const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "颜色必须是 #rrggbb");

/** 三维向量（米 / 度，按字段名区分）。 */
export const vec3Schema = z.object({ x: z.number(), y: z.number(), z: z.number() }).strict();

/** 程序化动作 id（合同 `actionRef` 的白名单）。 */
export const PROCEDURAL_ACTION_IDS = [
  "fold",
  "hover",
  "drift",
  /* 角色动作（P4-D / L2）：骨架侧固定实现，合同只引用 id 与参数。 */
  "walk",
  "idle",
  "wave",
  "sit",
  "turn",
  "run",
  "jump",
  "look_down",
  /* 表情（L2 余项）：眉/嘴通道，合同可按动作引用。 */
  "smile",
  "surprised",
  /* VRM 表情/口型（VRM 后端）：shape key 驱动，参数化角色会忽略。 */
  "viseme",
  "emotion",
] as const;
export type ProceduralActionId = (typeof PROCEDURAL_ACTION_IDS)[number];

/** 一个程序化动作的默认参数。合同可覆盖其中任意数值项，但**不能新增键**（QA 校验）。 */
export const PROCEDURAL_ACTIONS: ReadonlyArray<{
  readonly duration: number;
  readonly id: ProceduralActionId;
  readonly label: string;
  readonly params: Readonly<Record<string, number>>;
}> = [
  {
    duration: 4,
    id: "fold",
    label: "对折（纸）",
    // 两张纸板沿书脊合拢：angle 是合拢角（度），hinge 是脊线距中心的比例（0 = 正好中线）
    params: { angle: 180, hinge: 0 },
  },
  {
    duration: 6,
    id: "hover",
    label: "微风浮动",
    // 上下浮沉 + 左右轻摆（米、赫兹）
    params: { amplitude: 0.06, rate: 0.35, sway: 0.05 },
  },
  {
    duration: 6,
    id: "drift",
    label: "平移漂移",
    // 沿 +X 漂 distance 米，同时抬升 lift 米（纸鹤滑翔/纸片飘走的通用动作）
    params: { distance: 2, lift: 0.35 },
  },
  {
    id: "walk",
    label: "行走",
    duration: 4,
    params: { distance: 2, speed: 1 },
  },
  {
    id: "idle",
    label: "待机呼吸",
    duration: 6,
    params: { breath: 0.02, rate: 0.25 },
  },
  {
    id: "wave",
    label: "挥手",
    duration: 3,
    params: { angle: 45, hand: 0 },
  },
  {
    id: "sit",
    label: "坐下",
    duration: 3,
    params: { height: 0.45 },
  },
  {
    id: "turn",
    label: "转身",
    duration: 2,
    params: { angle: 90 },
  },
  {
    id: "run",
    label: "奔跑",
    duration: 3,
    params: { distance: 4, speed: 2 },
  },
  {
    id: "jump",
    label: "跳跃",
    duration: 2,
    params: { height: 0.4 },
  },
  {
    id: "look_down",
    label: "低头",
    duration: 3,
    params: { angle: 30 },
  },
  {
    id: "smile",
    label: "微笑",
    duration: 2,
    params: { amount: 1 },
  },
  {
    id: "surprised",
    label: "惊讶",
    duration: 2,
    params: { amount: 1 },
  },
  {
    id: "viseme",
    label: "口型（VRM）",
    duration: 2,
    params: { aa: 0, ee: 0, ih: 0, oh: 0, ou: 0 },
  },
  {
    id: "emotion",
    label: "表情（VRM）",
    duration: 2,
    params: { angry: 0, happy: 0, relaxed: 0, sad: 0, surprised: 0 },
  },
];

/** 检索：内置程序化动作。 */
export function findProceduralAction(id: string) {
  return PROCEDURAL_ACTIONS.find((action) => action.id === id);
}

/** 程序化动作 id 集合（QA 用）。 */
export function proceduralActionIdSet(): Set<string> {
  return new Set(PROCEDURAL_ACTION_IDS);
}

/** 配色（视觉圣经的机器可读形态）：赛璐璐三个色阶 + 墨线 + 分界阈值。 */
export const paletteSchema = z
  .object({
    base: hexColorSchema,
    deep: hexColorSchema.optional(),
    id: z.string().min(1),
    /** 墨线颜色；省略时用 `#3a1620`。 */
    line: hexColorSchema.default("#3a1620"),
    shadow: hexColorSchema.optional(),
    /** 亮面 / 暗面的读数阈值（0..1）；省略时由引擎按环境光推算。 */
    tDeep: z.number().min(0).max(1).optional(),
    tLit: z.number().min(0).max(1).optional(),
  })
  .strict();

export type PaletteSpec = z.output<typeof paletteSchema>;

/** 内置配色：纸鹤红、云白、房间奶油。 */
export const BUILTIN_PALETTES: ReadonlyArray<PaletteSpec> = z.array(paletteSchema).parse([
  { base: "#d7263d", deep: "#6b1520", id: "paper_red", line: "#3a1620", shadow: "#8e1b2c" },
  { base: "#f6edf1", deep: "#7d73a8", id: "cloud_white", line: "#4a3350", shadow: "#9d92c4" },
  { base: "#d9c4a6", deep: "#8a7a72", id: "room_cream", line: "#3a1620", shadow: "#a8948a" },
]);

export function findPalette(id: string) {
  return BUILTIN_PALETTES.find((palette) => palette.id === id);
}

/** 天穹参数（引擎 `sky.make_sky` 的入参形状；ambient 单独放在这里，便于合同覆盖环境光）。 */
export const skySchema = z
  .object({
    /** 环境光（颜色 + 读数强度）；只被环境光照到的白面读数就是 颜色亮度 × 强度。 */
    ambientColor: hexColorSchema.default("#ffd2c0"),
    ambientStrength: z.number().nonnegative().max(4).default(0.3),
    glowColor: hexColorSchema.default("#ffc48a"),
    glowExp: z.number().positive().default(14),
    glowStrength: z.number().nonnegative().default(1.6),
    ground: hexColorSchema.default("#4a3350"),
    horizon: hexColorSchema.default("#ffb070"),
    id: z.string().min(1),
    low: hexColorSchema.default("#ff8e5e"),
    mid: hexColorSchema.default("#b07ad0"),
    starScale: z.number().positive().default(220),
    stars: z.number().min(0).max(1).default(0),
    /** 穹顶亮度（只影响画出来的天，不影响照明）。 */
    strength: z.number().nonnegative().default(0.72),
    sunColor: hexColorSchema.default("#fff4dc"),
    sunDir: vec3Schema.default({ x: -0.38, y: 0.86, z: 0.16 }),
    sunStrength: z.number().nonnegative().default(26),
    zenith: hexColorSchema.default("#3f55b8"),
  })
  .strict();

export type SkySpec = z.output<typeof skySchema>;

/** 内置天穹：黄昏与夜。数值与已验收短片同一套（校准板实测误差 ≤0.4%）。 */
export const BUILTIN_SKIES: ReadonlyArray<SkySpec> = z.array(skySchema).parse([
  {
    ambientColor: "#ffd2c0",
    ambientStrength: 0.3,
    glowColor: "#ffc48a",
    glowExp: 14,
    glowStrength: 1.6,
    ground: "#4a3350",
    horizon: "#ffb070",
    id: "dusk",
    low: "#ff8e5e",
    mid: "#b07ad0",
    starScale: 220,
    stars: 0,
    strength: 0.72,
    sunColor: "#fff4dc",
    sunDir: { x: -0.38, y: 0.86, z: 0.16 },
    sunStrength: 26,
    zenith: "#3f55b8",
  },
  {
    ambientColor: "#8fa0e0",
    ambientStrength: 0.55,
    glowColor: "#aeb8ff",
    glowExp: 90,
    glowStrength: 0.5,
    ground: "#0b0d1f",
    horizon: "#6a5590",
    id: "night",
    low: "#3d3d80",
    mid: "#1d2558",
    starScale: 220,
    stars: 1,
    strength: 0.5,
    sunColor: "#f2f4ff",
    sunDir: { x: 0.3, y: 0.72, z: 0.55 },
    sunStrength: 7,
    zenith: "#090d30",
  },
]);

export function findSky(id: string) {
  return BUILTIN_SKIES.find((sky) => sky.id === id);
}

/** 平行光（读数强度口径：白面正对它时比只有环境光时高这么多）。 */
export const lightSpecSchema = z
  .object({
    angleDeg: z.number().positive().max(30).default(1.5),
    color: hexColorSchema.default("#ffe3c4"),
    direction: vec3Schema,
    /** 是否当主光（轮廓光材质按它的方向算边缘光）。一盏场景里只该有一盏为 true。 */
    keyLight: z.boolean().default(false),
    /** 读数强度。 */
    strength: z.number().nonnegative().max(4),
  })
  .strict();

export type LightSpec = z.output<typeof lightSpecSchema>;

/** 场景件：静态几何（盒子 / 平面 / 网格 / 球 / 圆柱）。 */
export const setPieceSchema = z
  .object({
    /** 只投影不接收时的开关：外墙与天花板通常关投影，让补光进得来。 */
    castShadow: z.boolean().default(true),
    color: hexColorSchema,
    flat: z.boolean().default(false),
    id: z.string().min(1),
    kind: z.enum(["box", "grid", "cylinder", "plane", "sphere"]).default("box"),
    position: vec3Schema,
    /** 旋转（度，XYZ 顺序）。 */
    rotationDeg: vec3Schema.default({ x: 0, y: 0, z: 0 }),
    /** 盒子/平面的全尺寸、球/圆柱的半径与高度都用它：x/y 是宽高，z 用于圆柱的深度。 */
    size: vec3Schema,
    smooth: z.boolean().default(false),
  })
  .strict();

export type SetPiece = z.output<typeof setPieceSchema>;

/**
 * 场景预设：一批场景件 + 一套灯。它是最小可用的「程序化场景资产」——
 * 合同用 `sets` 里的 `preset` 引用，或直接用 `pieces` 内联自己摆。
 */
export const setPresetSchema = z
  .object({
    /** 推荐机位（可选）：在室内 / 在场景可拍范围内的机位，工作台「套用场景」会一并写入。
     *  没有它的预设表示「机位随意」；有它的预设从室外拍会拍到墙——这类预设由数据给出可用机位。 */
    camera: z
      .object({
        /** 机位安全边界（可选）：构图 / 运镜不得把相机移出这个盒子；缺省 = 不钳制。
         *  室内预设用它兜住「pull 退到墙外只拍到墙」——边界内退到哪都还能看见角色。 */
        bounds: z
          .object({
            max: vec3Schema,
            min: vec3Schema,
          })
          .strict()
          .optional(),
        /** 推荐焦距：室内空间小，广角能把角色收全。 */
        lens: z.number().positive().max(200).default(40),
        position: vec3Schema,
        target: vec3Schema,
      })
      .strict()
      .optional(),
    id: z.string().min(1),
    label: z.string().min(1),
    lights: z.array(lightSpecSchema).default([]),
    pieces: z.array(setPieceSchema).min(1),
  })
  .strict();

export type SetPreset = z.output<typeof setPresetSchema>;

/** 内置场景预设：窗边房间（纸鹤开场）与云地板（滑翔段）。 */
export const BUILTIN_SETS: ReadonlyArray<SetPreset> = z.array(setPresetSchema).parse([
  {
    id: "window_room",
    label: "窗边房间（黄昏）",
    /* 推荐机位：站在后墙（y=-2.6）内侧 0.6 m、略高于台面，朝角色/窗台看。
     * 24mm 是「静态构图」基准：两名角色与头部都在画幅内；运镜退到 bounds 就停，
     * 不会穿过后墙变成整片墙面。 */
    camera: {
      bounds: {
        max: { x: 2.2, y: 1.6, z: 1.85 },
        min: { x: -2.2, y: -2.42, z: 0.3 },
      },
      lens: 24,
      position: { x: 0, y: -2, z: 1.15 },
      target: { x: 0, y: 0, z: 0.85 },
    },
    lights: [
      // 室内补光：从相机这一侧左上打进来，读数 0.55；外墙不投影，所以进得来
      {
        angleDeg: 2,
        color: "#ffe3c4",
        direction: { x: -0.5, y: -0.6, z: 0.62 },
        keyLight: false,
        strength: 0.55,
      },
      // 窗外的夕阳：低角度，只照进窗洞、只做轮廓光
      {
        angleDeg: 1.5,
        color: "#ffd2a1",
        direction: { x: -0.38, y: 0.86, z: 0.16 },
        keyLight: true,
        strength: 0.45,
      },
    ],
    pieces: [
      // 地板
      {
        color: "#8a6248",
        id: "floor",
        kind: "box",
        position: { x: 0, y: 0, z: -0.95 },
        size: { x: 5.2, y: 4.7, z: 0.1 },
      },
      // 窗台（面在 z=0）
      {
        color: "#d9c4a6",
        id: "sill",
        kind: "box",
        position: { x: 0, y: 1.65, z: -0.035 },
        size: { x: 2.3, y: 1.1, z: 0.07 },
      },
      // 窗墙四块，中间留出 1.7 × 1.9 的窗洞
      {
        color: "#e9d7c0",
        id: "wall_left",
        kind: "box",
        position: { x: -1.725, y: 2.1, z: 0.8 },
        size: { x: 1.75, y: 0.2, z: 3.4 },
      },
      {
        color: "#e9d7c0",
        id: "wall_right",
        kind: "box",
        position: { x: 1.725, y: 2.1, z: 0.8 },
        size: { x: 1.75, y: 0.2, z: 3.4 },
      },
      {
        color: "#e9d7c0",
        id: "wall_top",
        kind: "box",
        position: { x: 0, y: 2.1, z: 2.2 },
        size: { x: 1.7, y: 0.2, z: 0.6 },
      },
      {
        color: "#e9d7c0",
        id: "wall_bottom",
        kind: "box",
        position: { x: 0, y: 2.1, z: -0.45 },
        size: { x: 1.7, y: 0.2, z: 0.9 },
      },
      // 其余墙与天花板不投影：补光从相机一侧来，挡住就全黑了
      {
        castShadow: false,
        color: "#e9d7c0",
        id: "wall_back",
        kind: "box",
        position: { x: 0, y: -2.6, z: 0.8 },
        size: { x: 5.4, y: 0.2, z: 3.4 },
      },
      {
        castShadow: false,
        color: "#e9d7c0",
        id: "wall_side_l",
        kind: "box",
        position: { x: -2.7, y: 0, z: 0.8 },
        size: { x: 0.2, y: 5.4, z: 3.4 },
      },
      {
        castShadow: false,
        color: "#e9d7c0",
        id: "wall_side_r",
        kind: "box",
        position: { x: 2.7, y: 0, z: 0.8 },
        size: { x: 0.2, y: 5.4, z: 3.4 },
      },
      {
        castShadow: false,
        color: "#e9d7c0",
        id: "ceiling",
        kind: "box",
        position: { x: 0, y: 0, z: 2.55 },
        size: { x: 5.4, y: 5.4, z: 0.1 },
      },
    ],
  },
  {
    id: "cloud_floor",
    label: "云海（高空）",
    camera: { position: { x: 0, y: -3.2, z: 1.3 }, target: { x: 0, y: 0, z: 0.9 } },
    lights: [
      // 室外：夕阳是主光，补光压到 0.04，云海的暗面才分得出来（已验收短片的口径）
      {
        angleDeg: 2,
        color: "#ffe3c4",
        direction: { x: -0.5, y: -0.6, z: 0.62 },
        keyLight: false,
        strength: 0.04,
      },
      {
        angleDeg: 1.5,
        color: "#ffd2a1",
        direction: { x: -0.38, y: 0.86, z: 0.16 },
        keyLight: true,
        strength: 0.7,
      },
    ],
    pieces: [
      {
        castShadow: false,
        color: "#f6edf1",
        id: "cloud_sea",
        kind: "grid",
        position: { x: 0, y: 60, z: -90 },
        size: { x: 400, y: 400, z: 0 },
      },
    ],
  },
]);

export function findSetPreset(id: string) {
  return BUILTIN_SETS.find((preset) => preset.id === id);
}

/** 内置预设 id 集合（QA 用）。 */
export function builtinPresetIds() {
  return {
    palettes: new Set(BUILTIN_PALETTES.map((palette) => palette.id)),
    sets: new Set(BUILTIN_SETS.map((preset) => preset.id)),
    skies: new Set(BUILTIN_SKIES.map((sky) => sky.id)),
  };
}
