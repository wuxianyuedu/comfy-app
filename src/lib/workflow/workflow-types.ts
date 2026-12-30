import type { WorkflowCategory, WorkflowTypeDefinition } from "./workflow-types-parts";
import { ALL_WORKFLOW_TYPES } from "./workflow-types-parts";
import { tryParseJsonUnknown } from "~/lib/core/json-parse";

export {
  WORKFLOW_CATEGORIES,
  IMAGE_WORKFLOW_TYPES,
  VIDEO_WORKFLOW_TYPES,
  AUDIO_WORKFLOW_TYPES,
  getWorkflowType,
} from "./workflow-types-parts";
export type { WorkflowCategory, WorkflowTypeDefinition };
export { ALL_WORKFLOW_TYPES };

/* ── 图像侧（静态） ── */

/** 按分类查找 */
export function getWorkflowTypesByCategory(cat: WorkflowCategory): Array<WorkflowTypeDefinition> {
  return ALL_WORKFLOW_TYPES.filter((candidate) => candidate.category === cat);
}

/** 获取所有合法的 taskType code 集合（用于校验 DB 字段） */
export const VALID_TASK_TYPE_CODES = new Set<string>(
  ALL_WORKFLOW_TYPES.map((candidate) => candidate.code),
);

/** 大小写不敏感匹配用的规范 code 表（lower → 规范 code）。
 *  规范 code 本身区分大小写（如 Inpaint / Upscale 为混合大小写），
 *  故以 toLowerCase 作键，命中时回写规范 code，保留规范大小写。 */
const CODE_BY_LOWER = new Map<string, string>(
  ALL_WORKFLOW_TYPES.map((def) => [def.code.toLowerCase(), def.code]),
);

/** 已删除的规范 code → 现存 code 的别名表（去重后必须留一份迁移判据）。
 *
 *  「首尾帧生视频」曾同时存在 FLF2V 与 FL2V 两个同义 code，面板上出现两条同名
 *  条目，已删除 FL2V 只留 FLF2V（见别名表下方归一）。库里若已按旧 code 落过
 *  taskType / modes，必须在读取侧归一到 FLF2V，否则该工作流会被判成「未知模式」
 *  而丢掉模式端口。
 *
 *  「图文混合条件生图」（TI2I）与「参考图生图」（R2I）是同一类能力（参考图驱动
 *  生图，适配器里两者本就同分支同输入），已删除 TI2I 只留 R2I；旧数据读取侧
 *  归一到 R2I。 */
const RETIRED_CODE_ALIASES = new Map<string, string>([
  ["fl2v", "FLF2V"],
  ["ti2i", "R2I"],
]);

/** 将用户/前端输入的任务类型码归一到规范 code（大小写不敏感）。
 *
 *  数据自始即使用规范 code 写入，此函数不再承担历史旧值（TXT2IMG 等）的
 *  映射兼容——只把输入统一成规范大小写；已删 code 按 RETIRED_CODE_ALIASES
 *  归一到现存 code；非规范的自定义类型按原样透传。
 */
export function normalizeTaskType(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return trimmed;
  }
  const lower = trimmed.toLowerCase();
  return CODE_BY_LOWER.get(lower) ?? RETIRED_CODE_ALIASES.get(lower) ?? trimmed;
}

/** 一个工作流「当前生效的模式」—— 三处消费方（画布节点 / 工作流库 / 编辑器）
 *  必须得出同一个答案，否则会出现「库里显示单图生视频、卡片却说需要选模式」。
 *
 *  优先级：声明的 defaultMode（且必须仍在 modes 里）→ modes[0] → taskType。
 *  都为空 = 该工作流确实没有模式（此时才谈得上「未声明模式」）。 */
export function resolveWorkflowMode(args: {
  defaultMode?: string | null | undefined;
  modes?: ReadonlyArray<string> | null | undefined;
  taskType?: string | null | undefined;
}): string | null {
  const modes = (args.modes ?? []).filter(
    (mode): mode is string => typeof mode === "string" && mode.length > 0,
  );
  const declared = args.defaultMode;
  /* 模式码落库数据里可能出现空串残留，语义同「没声明模式」 */
  if (
    declared !== undefined &&
    declared !== null &&
    declared !== "" &&
    (modes.length === 0 || modes.includes(declared))
  ) {
    return declared;
  }
  const [firstMode] = modes;
  /* modes 已过滤掉非字符串与空串，非 undefined 即有效模式 */
  if (firstMode !== undefined) {
    return firstMode;
  }
  if (typeof args.taskType === "string" && args.taskType) {
    return normalizeTaskType(args.taskType);
  }
  return null;
}

/* ── 多模式 JSON 编解码────────────────────────────
 * SQLite 没有标量数组列，故 WorkflowTemplate.modes 存为
 * JSON 字符串（与 Skill.tags 同构）。下面两个函数统一在「DB 列 ↔
 * TS 数组」之间转换，并在任何畸形输入下都安全降级为空数组 / 合法
 * JSON，绝不抛错（路由层吞异常比崩溃更安全）。
 *
 * 保留手写收窄（不迁 `JSON_COLUMN_SCHEMAS`）：`modes` 是普通 text 列、不是
 * `mode: "json"` 列，登记表只覆盖后者；且这里的语义是「脏列当没有」而非
 * 「脏列按数据损坏抛出」，两者刻意不同。 */
export function parseModesJson(raw: unknown): Array<string> {
  if (Array.isArray(raw)) {
    return raw.filter((x): x is string => typeof x === "string");
  }
  if (typeof raw === "string" && raw.trim()) {
    const arr = tryParseJsonUnknown(raw);
    if (Array.isArray(arr)) {
      return arr.filter((x): x is string => typeof x === "string");
    }
  }
  return [];
}
export function serializeModesJson(modes: Array<string>): string {
  return JSON.stringify(Array.isArray(modes) ? modes : []);
}
