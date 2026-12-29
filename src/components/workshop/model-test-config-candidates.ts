// ── 「测试模型能力」页签的纯逻辑 / 常量（#3590）──────────────────────────
// 这页的定位：用工坊同款通道（/api/workshop-api/generate，远端模型按
// remoteModel 表 + 模式适配器直连）直接试已配置的模型。输入与输出都走
// 工坊那一条链 —— 下列几份只放纯函数与常量，DOM / 网络分居视图与 hook。
//
// #6444 拆件：契约与常量（`-contract`）/ 候选与输入行（`-candidates`）/
// 请求组装与视图派生（`-request`）三份。

import {
  expandContractInputs,
  modeContractInputIdLabel,
  type ModeContractCustomInput,
} from "~/lib/workshop/model-mode-contract";
import type { WorkshopInputType } from "~/lib/workshop/remote-model-adapter";
import type { SizeSource } from "~/lib/workflow/workflow-size-source";
import { workshopInputLabel } from "~/lib/workshop/remote-model-adapter";
import type { ModelCapability } from "~/lib/llm/provider-types";
import type { WorkshopWorkflowOption } from "~/lib/workshop/generation-client";

import {
  LOCAL_INPUT_TYPES,
  RELAY_INPUT_TYPES,
  SIZE_INPUT_TYPES,
  controlForInputType,
  type ModelTestControl,
  type ModelTestKind,
} from "./model-test-config-contract";

/** 统一输入的**一行**（ISSUE #3778：行清单来自模式契约，不再来自适配器映射）。
 *
 *  契约是「统一对外参数」的口径（与工坊生成同一份）；适配器只负责把它们翻译
 *  成接口字段。行上带必备标记（契约 required 的生效集）与承接状态（通道
 *  RELAY_INPUT_TYPES 之外 → 未承接禁用），适配器有没有映射某一行由视图另查
 *  （只影响提示，不影响渲染）。判别联合：复合尺寸口（`kind: "size"`）由
 *  ShotSizePicker 整体渲染，其余行逐行给控件。 */
export type ModelTestInputRow = {
  /** 渲染形态；"size" = 复合尺寸口，由尺寸下拉整体承担。 */
  control: ModelTestControl | "size";
  /** 通道未承接 → 禁用渲染（填了也不会进请求，行上明说）。 */
  disabled: boolean;
  /** 契约口 id（稳定 key；兜底行用 `relay-<type>` 形状）。 */
  id: string;
  /** 行标签（契约口的展示名 / 自定义口作者填的名字）。 */
  label: string;
  /** 必备口（契约 required 的生效集）。 */
  required: boolean;
  /** 表单值键；复合尺寸口为 null（值散在四个尺寸键上），未承接行也为 null
   *  （禁用行不参与必填校验）。 */
  valueKey: WorkshopInputType | null;
};

/** 当前候选走的那条通道真实承接的统一输入集合：远端候选按 API 中继的集合，
 *  工作流候选（#4080 评论 4）按本地 ComfyUI 通道的集合。 */
export function carriedInputTypes(
  kind: ModelTestKind,
  channel: "api" | "local",
): ReadonlyArray<WorkshopInputType> {
  return channel === "local" ? LOCAL_INPUT_TYPES : RELAY_INPUT_TYPES[kind];
}

/** 契约 → 统一输入行清单（顺序 = 契约口的顺序，用户在「模式契约」里排的）。
 *
 *  预制口按 `expandContractInputs` 展开（seed 映射到 `seed`、参考图映射到
 *  `image`）；`size` 复合口整体一行；带序号参考图第 2 张起与自定义口通道没有
 *  对应类型 → 未承接禁用行。 */
export function contractTestRows(
  contract: {
    customInputs?: Array<ModeContractCustomInput> | undefined;
    inputs: ReadonlyArray<string>;
    required?: ReadonlyArray<string> | undefined;
    sizeSource?: SizeSource | undefined;
  } | null,
  kind: ModelTestKind,
  /** 候选走的通道（#4080 评论 4）：决定「未承接」按哪个集合判。 */
  channel: "api" | "local" = "api",
): Array<ModelTestInputRow> {
  const relay = new Set<string>(carriedInputTypes(kind, channel));
  if (contract === null) {
    return fallbackTestRows(kind, channel);
  }
  return expandContractInputs(contract).map((entry) => {
    const label = modeContractInputIdLabel(entry.id, contract.customInputs);
    if (entry.id === "size") {
      /* 尺寸来源已声明时 `types` 为空（派生口，远端通道没有可映射的输入类型）：
       *  它照常渲染成只读的来源像素展示，不算「通道未承接」。 */
      return {
        control: "size",
        disabled: entry.types.length > 0 && !entry.types.some((t) => relay.has(t)),
        id: entry.id,
        label,
        required: entry.required,
        valueKey: null,
      };
    }
    /* 单类型口（预制口除 size 外都恰好映射一行）；通道没有对应类型
     * （带序号参考图第 2 张起 / 自定义口）→ 未承接禁用。 */
    /* `.at(0)` 而不是 `[0]`：后者在 `noUncheckedIndexedAccess` 关着时被读成
     * 「一定有值」，于是下面那两处 `type !== undefined` 会被 `no-unnecessary-condition`
     * 判成恒真 —— 而「零类型口」确实是会出现的（见上一段注释）。 */
    const type = entry.types.at(0);
    const carried = type !== undefined && relay.has(type);
    return {
      control: type === undefined ? "text" : controlForInputType(type),
      disabled: !carried,
      id: entry.id,
      label,
      required: entry.required,
      /* `carried` 已含 `type !== undefined`（TS 的别名条件收窄），不必再判一次。 */
      valueKey: carried ? type : null,
    };
  });
}

/** 契约读数未到时的兜底行：该用途通道承接集合（OpenAI 兼容默认映射的形状）。
 *  尺寸族类型聚成一行，其余逐行；必备只认提示词（契约缺省的内置默认）。 */
export function fallbackTestRows(
  kind: ModelTestKind,
  channel: "api" | "local" = "api",
): Array<ModelTestInputRow> {
  const rows: Array<ModelTestInputRow> = [];
  let sizePending = false;
  for (const type of carriedInputTypes(kind, channel)) {
    if (SIZE_INPUT_TYPES.includes(type)) {
      if (!sizePending) {
        sizePending = true;
        rows.push({
          control: "size",
          disabled: false,
          id: "size",
          label: "尺寸",
          required: false,
          valueKey: null,
        });
      }
      continue;
    }
    rows.push({
      control: controlForInputType(type),
      disabled: false,
      id: `relay-${type}`,
      label: workshopInputLabel(type),
      required: type === "prompt",
      valueKey: type,
    });
  }
  return rows;
}

/** configGet 下发的脱敏条目里本页关心的最小形状。
 *  `local` = 本地模型（#4080）：两种来源 —— extraModels 里的**字符串**条目
 *  （Ollama 文本候选，只能做对话测试）与**工作流提供的图片/视频模型**（#4080
 *  评论 4：工作流库条目，带 `workflow`，走工坊本地 ComfyUI 通道测试）；远端条目
 *  按 kind 过滤。 */
export type TestCandidate = {
  baseUrl: string | null;
  /** 模型明确声明的能力；未知时不伪装成已验证支持。 */
  capabilities?: ReadonlyArray<ModelCapability>;
  kind: string;
  local: boolean;
  name: string;
  /** 所属供应商名（设置页 providersGet 的 provider.name，#5896）。对话模型按
   *  用途布局时用它做二级目录；本地 Ollama / 工作流候选没有供应商，留空。 */
  supplier?: string | null;
  /** 工作流提供的本地候选：工作流库条目（id / 模式 / 封装就绪都在上面）。 */
  workflow?: WorkshopWorkflowOption;
};

/** 工作流候选在下拉里的取值前缀：与远端模型名共用一个取值空间，前缀避免撞名
 *（模型名和工作流名都可能叫「z-Image」）。 */
export const WORKFLOW_CANDIDATE_PREFIX = "wf::";

/** 从候选取值里解出本地工作流 id：`wf::<id>` → `<id>`；其余（模型名 / 空串）
 *  一律回空串 —— 调用侧据此分流本地工作流通道与远端 API 通道（#4834）。 */
export function workflowIdFromCandidateValue(value: string): string {
  return value.startsWith(WORKFLOW_CANDIDATE_PREFIX)
    ? value.slice(WORKFLOW_CANDIDATE_PREFIX.length)
    : "";
}

/** 候选在下拉里的选项值：工作流候选用 `wf::<id>`，其余用模型名。 */
export function candidateValue(candidate: TestCandidate): string {
  return candidate.workflow
    ? `${WORKFLOW_CANDIDATE_PREFIX}${candidate.workflow.id}`
    : candidate.name;
}

/** 工作流候选的模型显示名：只认「管理模型」挂的模型标签。
 *  未配置模型的工作流不是可测模型，返回空串并由候选过滤挡下。 */
export function candidateModelName(candidate: TestCandidate): string {
  if (candidate.workflow === undefined) {
    return candidate.name;
  }
  return candidate.workflow.modelTags.find((tag) => tag.trim() !== "")?.trim() ?? "";
}

/** 候选的显示文案：工作流候选显示**模型名**（#4080 评论 17）；未完成工坊封装
 *  的明说（封装页签补线后才能被统一输入驱动）。 */
export function candidateLabel(candidate: TestCandidate): string {
  const base = candidateModelName(candidate);
  if (candidate.workflow === undefined) {
    return base;
  }
  return candidate.workflow.encapsulationReady ? base : `${base}（未封装）`;
}

/** 未完成工坊封装、因而当前不可测的工作流（#5713）：不进候选树，但页面上给
 *  「去工作流库封装」的直达入口。只列挂了模型标签的行 —— 没挂标签的工作流
 *  即使封装完成也不是可测模型，不把两类不可用混在一起。 */
export type UnencapsulatedWorkflow = { id: string; name: string };

export function unencapsulatedWorkflowsForKind(
  kind: ModelTestKind,
  workflows: ReadonlyArray<WorkshopWorkflowOption>,
): Array<UnencapsulatedWorkflow> {
  if (kind === "chat") {
    return [];
  }
  return workflows.flatMap((workflow) => {
    if (workflow.category !== kind || workflow.encapsulationReady) {
      return [];
    }
    const name = workflow.modelTags.find((tag) => tag.trim() !== "")?.trim() ?? "";
    return name === "" ? [] : [{ id: workflow.id, name }];
  });
}

/** 工作流来源的统一短标签（与模型树来源目录同口径）。 */
export const MODEL_TEST_SOURCE_LABELS = {
  cloud: "云端",
  disk: "磁盘",
  local: "本地",
  official: "官方",
  remote: "远端",
} as const;

/** 下拉选项的显示名索引：同名模型仍只显示模型名，来源由树目录承担消歧。 */
export function buildCandidateLabels(
  candidates: ReadonlyArray<TestCandidate>,
): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const candidate of candidates) {
    labels[candidateValue(candidate)] = candidateLabel(candidate);
  }
  return labels;
}

/** 工作流是否支持某个生成模式：模式码是工坊与库之间唯一的生成模式判据
 *  （workflow-library-flow §7 红线）—— 只认 modes / taskType 声明，不从内容
 *  类别反推。modes 缺失的老条目退 taskType。 */
export function workflowSupportsMode(
  workflow: Pick<WorkshopWorkflowOption, "modes" | "taskType">,
  mode: string,
): boolean {
  if (workflow.modes.includes(mode)) {
    return true;
  }
  return workflow.taskType !== undefined && workflow.taskType === mode;
}

/** 候选过滤：本地候选两种来源（#4080 评论 4）—— 工作流候选按 kind 对上
 *  （image / video），Ollama 字符串候选只能做对话测试；远端条目按 kind 对上
 *  （chat 不参与生图 / 生视频）。远端条目还要求 baseUrl 非空 —— 按名解析对
 *  空址条目会回落到全局通道设置，那样「测的就不是一个具体模型」了。 */
export function testCandidatesForKind(
  kind: ModelTestKind,
  entries: ReadonlyArray<TestCandidate>,
): Array<TestCandidate> {
  return entries.filter((e) => {
    if (e.name === "" && e.workflow === undefined) {
      return false;
    }
    if (e.workflow !== undefined && candidateModelName(e) === "") {
      return false;
    }
    /* 未完成工坊封装的工作流不可测（#5713）：选择阶段就隐藏，而不是让用户
     * 填完参数、点生成才收到「还没有完成工坊封装」。 */
    if (e.workflow !== undefined && !e.workflow.encapsulationReady) {
      return false;
    }
    if (e.local) {
      return e.workflow === undefined ? kind === "chat" : e.kind === kind;
    }
    return e.kind === kind && (e.baseUrl ?? "").trim() !== "";
  });
}

/** 数字统一输入的组装：空白 = 不带；非数字文本 = 不带（由必填项校验兜底）。
 *  本地（工作流）通道的时长组装同用这一份（workflow-model-test）。 */
export function numericValue(raw: string | undefined): number | undefined {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") {
    return undefined;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** 种子统一输入的组装：空白 = 不带；非负整数才带（0 也是合法种子）。
 *  本地（工作流）通道的组装同用这一份（workflow-model-test）。 */
export function seedValue(raw: string | undefined): number | undefined {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") {
    return undefined;
  }
  const n = Number(trimmed);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}
