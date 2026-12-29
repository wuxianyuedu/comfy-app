"use client";

// ── 工坊「工作流 / 风格卡」清单拉取（从 generation-client 拆出，ISSUE #6602）──
// generation-client 越过文件规模收缩棘轮（基线 789 行），按职责先把这条独立关注点
// 搬出来：拉工作流库列表（→ WorkshopWorkflowOption）与拉技能/风格卡（→ StyleRef）
// 都只依赖 vanillaApi 与几个叶子模块，与「本地任务提交 / SSE 观察 / 封装入参折算」
// 正相反，各自变化。generation-client 原样再导出，既有调用点 import 不改。
// 与主文件同为浏览器侧模块（vanillaApi 走浏览器 tRPC 口），首行 "use client"。

import { vanillaApi } from "~/trpc/vanilla";
import { upperToken } from "~/lib/upper-token";
import { isSizeSource, type SizeSource } from "~/lib/workflow/workflow-size-source";
import { isPlainRecord, isRecord } from "~/lib/is-record";
import type { StyleRef } from "./types";
import { isVideoMode } from "~/lib/workflow/workflow-exposed-params";
import { parseWorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { deriveEncapsulationStatus } from "./workshop-encapsulation-status";
import {
  normalizePromptDialect,
  resolvePromptDialect,
  type PromptDialect,
  type PromptDialectResolution,
} from "./prompt-dialect";

/** 工坊里可选的生成模式：先把工作流按「内容类别（图 / 视频）」分栏，
 *  再在栏内按具体模式（文生图 / 图生图 / 文生视频 / 图生视频…）分类。
 *  工坊按当前阶段只展示对应类别下的工作流。 */
export type WorkshopWorkflowCategory = "image" | "video";

/** 工作流库来源：磁盘临时版 / 官方固件 / 用户云端存档。 */
export type WorkshopWorkflowSource = "disk" | "official" | "cloud";

/** 工作流库里的一个可选工作流（工坊「生成资源」下拉用）。 */
export type WorkshopWorkflowOption = {
  /** 服务端富化的内容类别（image / video / audio；未知按 image 处理）。 */
  category: WorkshopWorkflowCategory;
  /** 对外参数封装就绪：契约必备口「提示词」已有落点，工坊可直接驱动。 */
  encapsulationReady: boolean;
  id: string;
  /** 挂在条目上的模型标签（工作流库「管理模型」维护，如 z-Image）。 */
  modelTags: Array<string>;
  /** 该工作流可跑的全部模式码（taskType 常是其中的默认模式）。 */
  modes: Array<string>;
  name: string;
  /** 工作流库落库的 paramMap（含落点线与尺寸来源声明）——测试页据此判断
   *  「尺寸是否由首张参考图决定」，与封装页读同一份事实。 */
  paramMap?: Record<string, unknown>;
  /** 模型提示词方言声明（工作流库「模型提示词方言」）；缺省按底模族/模型标签推断。 */
  promptDialect?: PromptDialect;
  /** 工作流库来源；测试模型树据此区分磁盘 / 官方 / 云端。 */
  source: WorkshopWorkflowSource;
  taskType?: string;
};

/** 工作流选项 → 方言解析结果（界面与 MCP 同一份口径：显式声明 > 底模族/任务推断）。 */
export function resolveWorkflowOptionDialect(
  option: Pick<WorkshopWorkflowOption, "modelTags" | "modes" | "name" | "taskType"> & {
    promptDialect?: PromptDialect;
  },
): PromptDialectResolution {
  return resolvePromptDialect(option.promptDialect, {
    modes: option.modes,
    modelTags: option.modelTags,
    taskType: option.taskType,
    workflowName: option.name,
  });
}

/** 工作流列表项 → 工坊选项；字段缺失/异常时给出安全缺省。
 *
 *  类别优先取服务端富化的 typeCategory（由 taskType 在类型体系里查到），
 *  查不到则退到「模式码是否视频」。
 *
 *  `contractSizeSource` 是模式契约声明的尺寸来源（模式级默认）：封装状态派生要
 *  与详情页读同一份事实，否则「契约声明尺寸由首帧图决定 + 尺寸是必备口」那条
 *  工作流的列表徽标会说「未配置」，而详情说「已配置」。 */
function toWorkflowOption(
  row: Record<string, unknown>,
  contractSizeSources: ReadonlyMap<string, SizeSource>,
): WorkshopWorkflowOption | null {
  const id = row["id"];
  const name = row["name"];
  if (typeof id !== "string" || typeof name !== "string") {
    return null;
  }
  const taskType = typeof row["taskType"] === "string" ? row["taskType"] : undefined;
  const modes = stringArrayOf(row["modes"]);
  const category = categoryOf(row["typeCategory"], taskType, modes);
  const modelTags = nonEmptyStringArrayOf(row["modelTags"]);
  const mode = modeOf(row, taskType, modes);
  const promptDialect = normalizePromptDialect(row["promptDialect"]);
  const paramMap = isPlainRecord(row["paramMap"]) ? row["paramMap"] : null;
  const encapsulationReady = deriveEncapsulationStatus({
    contractSizeSource: contractSizeSources.get(upperToken(mode)) ?? null,
    io: parseWorkflowIOMap(row["workflowIO"]),
    paramMap,
    mode,
  }).ready;
  const source = sourceOf(row);
  return {
    id,
    name,
    ...(taskType === undefined ? {} : { taskType }),
    category,
    modes,
    modelTags,
    encapsulationReady,
    source,
    ...(promptDialect === null ? {} : { promptDialect }),
    ...(paramMap === null ? {} : { paramMap }),
  };
}

function stringArrayOf(value: unknown): Array<string> {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

function nonEmptyStringArrayOf(value: unknown): Array<string> {
  return stringArrayOf(value).filter((item) => item !== "");
}

function categoryOf(
  declared: unknown,
  taskType: string | undefined,
  modes: Array<string>,
): WorkshopWorkflowCategory {
  if (declared === "video" || declared === "image") {
    return declared;
  }
  if (isVideoMode(taskType) || modes.some((mode) => isVideoMode(mode))) {
    return "video";
  }
  return "image";
}

function modeOf(
  row: Record<string, unknown>,
  taskType: string | undefined,
  modes: Array<string>,
): string | null {
  const mode = row["defaultMode"] ?? taskType ?? modes[0];
  return typeof mode === "string" ? mode : null;
}

/* 有磁盘路径的一律是临时版；在线行再按官方 / 云端分档。
 * 老载荷缺 source 时用 origin 兜底，默认与工作流库一致落云端。 */
function sourceOf(row: Record<string, unknown>): WorkshopWorkflowSource {
  const sourcePath = row["sourcePath"];
  if (typeof sourcePath === "string" && sourcePath !== "") {
    return "disk";
  }
  const source = row["source"];
  if (source === "disk" || source === "official" || source === "cloud") {
    return source;
  }
  return row["origin"] === "official" ? "official" : "cloud";
}

/** 各模式契约声明的尺寸来源（模式码大写 → 来源）。契约读不到 / 查询失败 ⇒ 空表
 *  （按「没声明」处理，与 `loadEffectiveContract` 的失败口径一致）。 */
async function loadContractSizeSources(): Promise<Map<string, SizeSource>> {
  const out = new Map<string, SizeSource>();
  try {
    const rows = await vanillaApi.llm.modeContractsGet.query();
    for (const contract of rows.contracts) {
      const code = upperToken(contract.mode);
      if (code !== "" && isSizeSource(contract.sizeSource)) {
        out.set(code, contract.sizeSource);
      }
    }
  } catch {
    return out;
  }
  return out;
}

/** 拉取工作流列表，供工坊选择「用哪个工作流库工作流生成」。
 *
 *  workflow.list 的返回形状是 `{ workflows, localPending, localRoots }`
 *  （本地工作流根目录跟踪加入后，#4119）；历史上是裸数组 —— 两种形状都认，
 *  取 `workflows` 数组，否则「生成资源」与测试模型页的候选会恒为空。 */
export async function fetchWorkshopWorkflows(): Promise<Array<WorkshopWorkflowOption>> {
  const res = await vanillaApi.workflow.list.query({});
  /* `workflow.list` 的返回形状演进过（ISSUE #4119）：早期是裸数组，现在是
   * `{ workflows, localPending, localRoots }`（带本地工作流根目录跟踪字段）。
   * 两种都认、取 `workflows` 数组 —— 客户端只用得到列表本身；都不是 ⇒ 空列表
   * （调用点把空当「没有工作流」渲染空态，不抛）。 */
  const rows: Array<unknown> = Array.isArray(res)
    ? res
    : isRecord(res) && Array.isArray(res.workflows)
      ? res.workflows
      : [];
  /* 模式契约注册表：只取「按模式声明的尺寸来源」这一格（读不到按没声明处理，
   * 不阻断工作流清单）。 */
  const contractSizeSources = await loadContractSizeSources();
  const out: Array<WorkshopWorkflowOption> = [];
  for (const row of rows) {
    if (!isRecord(row)) {
      continue;
    }
    const option = toWorkflowOption(row, contractSizeSources);
    if (option) {
      out.push(option);
    }
  }
  return out;
}

/** 技能行 → 风格卡；缺字段的行**丢掉**而不是抛错 —— 少一张风格卡比整块面板
 *  空白好，且这条口在挂载期的三路拉取里，抛出去会被调用点的 catch 吞成「没有技能」。 */
function toStyleRef(row: Record<string, unknown>): StyleRef | null {
  const slug = row["slug"];
  const name = row["name"];
  const promptTemplate = row["promptTemplate"];
  if (typeof slug !== "string" || typeof name !== "string" || typeof promptTemplate !== "string") {
    return null;
  }
  return {
    slug,
    name,
    icon: typeof row["icon"] === "string" ? row["icon"] : "✨",
    promptTemplate,
    negativePrompt: typeof row["negativePrompt"] === "string" ? row["negativePrompt"] : undefined,
    defaultParams: isRecord(row["defaultParams"]) ? row["defaultParams"] : undefined,
  };
}

/** 拉取技能（风格卡）清单。
 *
 *  口是 tRPC 的 `skill.list`，与成片工作室同一扇门 —— 内置技能种子因此只有一份
 *  （`~/lib/skills/skills-seed`，由仓储的 `ensureBuiltIns` 落库）。
 *
 *  这里原先发的是 `fetch("/api/skills")`，而仓库里**没有这个路由**：请求必然 404，
 *  404 的 HTML 又让 `res.json()` 抛错，被调用点那句 `catch {}` 吞成「没有技能」，
 *  于是工坊的风格卡常年空态、全仓库没有一条判据红过。「客户端写的地址有没有落点」
 *  由 `tests/rest-endpoint-targets.test.ts` 钉住。 */
export async function fetchWorkshopStyles(): Promise<Array<StyleRef>> {
  const res = await vanillaApi.skill.list.query();
  const rows: unknown = res.skills;
  if (!Array.isArray(rows)) {
    return [];
  }
  const out: Array<StyleRef> = [];
  for (const row of rows) {
    if (!isRecord(row)) {
      continue;
    }
    const style = toStyleRef(row);
    if (style) {
      out.push(style);
    }
  }
  return out;
}
