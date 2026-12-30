/* ── 工作流 / 音色目录的纯判据（无 IO） ──
 *
 * MCP 目录工具（workshop_list_workflows / workshop_list_voices）与音频执行器共用
 * 同一套分类口径：工作流属于图 / 视频 / TTS / 口型哪一类、参考口数怎么算、音色
 * 选项从工作流对外 IO 的枚举项里怎么取。这里不碰数据库，只做形状与归一化。
 */
import { hasAudioPlaceholder } from "~/lib/film/lip-sync";
import { modeContractEntries } from "~/lib/workshop/model-mode-contract";
import type { ModeContract } from "~/lib/workshop/mode-contract-shape";
import { configuredModeContracts } from "~/lib/workshop/mode-contract-shape";
import { referenceLoaderMax } from "~/lib/workshop/reference-loader-binding";
import { parseWorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import {
  getWorkflowType,
  normalizeTaskType,
  parseModesJson,
  resolveWorkflowMode,
} from "~/lib/workflow/workflow-types";
import type { WorkflowCategory } from "~/lib/workflow/workflow-types-parts";

export const WORKFLOW_CATALOG_KINDS = ["image", "video", "tts", "lipsync"] as const;
export type WorkflowCatalogKind = (typeof WORKFLOW_CATALOG_KINDS)[number];

/** 与音频执行器原先的自动匹配口径保持一致（兼容名称里写 TTS / 配音 / 语音的存量工作流）。 */
const TTS_WORKFLOW_PATTERN = /(?:tts|text[_-]?to[_-]?speech|audio|voice|speech|配音|语音)/i;

export type WorkflowCatalogRowLike = {
  defaultMode?: string | null | undefined;
  enabled?: boolean | null | undefined;
  modes?: unknown;
  name: string;
  paramMap?: unknown;
  rawJson?: unknown;
  taskType?: string | null | undefined;
  workflowIO?: unknown;
};

export type VoiceCatalogOption = {
  id: string;
  name: string;
  workflowIds: Array<string>;
};

/** 工作流当前声明的全部模式码（modes 优先；没写 modes 时回落 taskType）。 */
export function workflowModesOf(
  row: Pick<WorkflowCatalogRowLike, "modes" | "taskType">,
): Array<string> {
  const modes: Array<string> = [];
  for (const raw of parseModesJson(row.modes)) {
    const mode = normalizeTaskType(raw);
    if (mode !== "") {
      modes.push(mode);
    }
  }
  if (modes.length > 0) {
    return modes;
  }
  const taskType = typeof row.taskType === "string" ? normalizeTaskType(row.taskType) : "";
  return taskType === "" ? [] : [taskType];
}

/** 工作流声明覆盖的分类（image / video / audio）。 */
function workflowCategoriesOf(row: WorkflowCatalogRowLike): Array<WorkflowCategory> {
  const categories = new Set<WorkflowCategory>();
  for (const code of workflowModesOf(row)) {
    const category = getWorkflowType(code)?.category;
    if (category !== undefined) {
      categories.add(category);
    }
  }
  return [...categories];
}

/** TTS 工作流判据：启用 + 名称 / 类型命中配音关键词，或任务类型明确是 T2S。 */
export function isTtsWorkflowRow(
  row: Pick<WorkflowCatalogRowLike, "enabled" | "name" | "modes" | "taskType">,
): boolean {
  if (row.enabled === false) {
    return false;
  }
  if (TTS_WORKFLOW_PATTERN.test(row.name) || TTS_WORKFLOW_PATTERN.test(row.taskType ?? "")) {
    return true;
  }
  return workflowModesOf(row).some((code) => code === "T2S");
}

/** 口型工作流判据：启用 + 视频分类 + 模板声明了 {{audio}} 占位。 */
export function isLipSyncWorkflowRow(row: WorkflowCatalogRowLike): boolean {
  if (row.enabled === false) {
    return false;
  }
  const taskType = typeof row.taskType === "string" ? normalizeTaskType(row.taskType) : "";
  if (getWorkflowType(taskType)?.category !== "video") {
    return false;
  }
  return hasAudioPlaceholder(row.rawJson);
}

/** 工作流是否属于某个目录类别。 */
export function matchesWorkflowCatalogKind(
  row: WorkflowCatalogRowLike,
  kind: WorkflowCatalogKind,
): boolean {
  if (row.enabled === false) {
    return false;
  }
  if (kind === "tts") {
    return isTtsWorkflowRow(row);
  }
  if (kind === "lipsync") {
    return isLipSyncWorkflowRow(row);
  }
  return workflowCategoriesOf(row).includes(kind);
}

/** 带工作流模式入参的参考口数计算（catalog 列表与单测共用的主入口）。 */
function referenceSlotsWithMode(args: {
  contracts?: ReadonlyArray<ModeContract> | null | undefined;
  mode: string | null | undefined;
  paramMap: unknown;
}): number {
  const { contracts, mode, paramMap } = args;
  const entries = modeContractEntries(mode, contracts ?? configuredModeContracts());
  const baseSlots = entries.filter(
    (entry) => entry.id === "reference-image" || entry.id.startsWith("reference-image-"),
  ).length;
  const cap = referenceLoaderMax(paramMap);
  return cap === null ? baseSlots : Math.min(baseSlots, cap);
}

/** 工作流级参考口数：按当前模式解析后计算。 */
export function referenceSlotsOfWorkflow(args: {
  contracts?: ReadonlyArray<ModeContract> | null;
  row: Pick<WorkflowCatalogRowLike, "defaultMode" | "modes" | "paramMap" | "taskType">;
}): number {
  const { contracts, row } = args;
  const mode = resolveWorkflowMode({
    defaultMode: row.defaultMode,
    modes: workflowModesOf(row),
    taskType: row.taskType,
  });
  return referenceSlotsWithMode({ contracts, mode, paramMap: row.paramMap });
}

/** 从工作流对外 IO 的枚举项里取可选音色 id（COMBO 选项 + 字符串默认值）。 */
function voiceOptionsFromWorkflowIO(workflowIO: unknown): Array<{ id: string; name: string }> {
  const map = parseWorkflowIOMap(workflowIO);
  const out: Array<{ id: string; name: string }> = [];
  const seen = new Set<string>();
  for (const [key, entry] of Object.entries(map)) {
    if (entry.direction !== "input") {
      continue;
    }
    const haystack = `${key} ${entry.name} ${entry.label ?? ""} ${entry.slotLabel ?? ""}`;
    if (!/voice|timbre|speaker|音色|嗓音/i.test(haystack)) {
      continue;
    }
    const options = Array.isArray(entry.options)
      ? entry.options.filter(
          (value): value is string => typeof value === "string" && value.trim() !== "",
        )
      : [];
    const defaultValue =
      typeof entry.defaultValue === "string" && entry.defaultValue.trim() !== ""
        ? [entry.defaultValue.trim()]
        : [];
    for (const value of [...options, ...defaultValue]) {
      const id = value.trim();
      if (id === "" || seen.has(id)) {
        continue;
      }
      seen.add(id);
      out.push({ id, name: id });
    }
  }
  return out;
}

/** 汇总多个工作流的音色选项（同 id 合并来源工作流，保持首次出现顺序）。 */
export function voiceCatalogFromWorkflows(
  workflows: ReadonlyArray<{ id: string; workflowIO?: unknown }>,
): Array<VoiceCatalogOption> {
  const byId = new Map<string, VoiceCatalogOption>();
  for (const workflow of workflows) {
    for (const option of voiceOptionsFromWorkflowIO(workflow.workflowIO)) {
      const existing = byId.get(option.id);
      if (existing) {
        if (!existing.workflowIds.includes(workflow.id)) {
          existing.workflowIds.push(workflow.id);
        }
        continue;
      }
      byId.set(option.id, {
        id: option.id,
        name: option.name,
        workflowIds: [workflow.id],
      });
    }
  }
  return [...byId.values()];
}
