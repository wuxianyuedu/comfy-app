/** 程序化动作词汇（从 builtins.ts 拆出，保持文件长度门限）。 */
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
