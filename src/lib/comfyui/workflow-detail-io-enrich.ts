/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
import { upperToken } from "~/lib/upper-token";
import { asRecord } from "~/lib/comfyui/raw";
import { inferIsMultiline } from "~/lib/comfyui/types";
import { fromComfySeedMode } from "~/lib/workflow/seed-mode";
import type { WorkflowIOModeOverride } from "~/lib/workflow/workflow-io-types";
import { reconcileOptionValue } from "./workflow-io-option-reconcile";
import { findRawInputEntry, resolveCanonicalNodeId } from "./workflow-detail-io-helpers";
import type { RawInputEntry } from "~/lib/comfyui/workflow-detail-raw";
import type {
  WorkflowIOEnrichParams,
  WorkflowIOEntry,
  WorkflowIORawEntry,
} from "./workflow-detail-io-types";

type EntryState = {
  defaultSeedMode: string | undefined;
  defaultValue: unknown;
  label: string | undefined;
  options: Array<string> | undefined;
  slotLabel: string | undefined;
  type: string;
};

type EnrichedEntryFieldsArgs = {
  classType: string | undefined;
  cleanedModes: Record<string, WorkflowIOModeOverride> | undefined;
  multiline: boolean;
  nodeTitle: string | undefined;
  state: EntryState;
  v: WorkflowIORawEntry;
};

function initialEntryState(v: WorkflowIORawEntry): EntryState {
  const storedType = upperToken(v.type);
  return {
    type: storedType === "" ? "*" : storedType,
    defaultValue: undefined,
    defaultSeedMode: v.defaultSeedMode,
    label: v.label,
    slotLabel: undefined,
    options: undefined,
  };
}

function applyOutputFacts(
  state: EntryState,
  v: WorkflowIORawEntry,
  canonicalNodeId: string,
  params: WorkflowIOEnrichParams,
): void {
  const meta = params.rawNodeMeta.find((nodeMeta) => nodeMeta.id === canonicalNodeId);
  const out = meta?.outputs.find((output) => output.name === v.name);
  if (out) {
    state.type = out.type || "*";
    state.label = state.label ?? out.label ?? out.localized ?? out.name;
  }
}

function resolveSlotLabel(ri: RawInputEntry): string | undefined {
  const f = ri.proxyField;
  const authorSlotLabel = ri.label !== undefined && ri.label !== ri.name ? ri.label : undefined;
  const localizedLabel = f?.localized === ri.name ? undefined : f?.localized;
  const fieldLabel = f?.field === ri.name ? undefined : f?.field;
  const candidate = f?.label ?? localizedLabel ?? authorSlotLabel ?? fieldLabel;
  return candidate !== undefined && candidate !== ri.name ? candidate : undefined;
}

function resolveInputLabel(label: string | undefined, ri: RawInputEntry): string {
  const f = ri.proxyField;
  return label ?? f?.label ?? f?.localized ?? ri.label ?? ri.localized ?? f?.field ?? ri.name;
}

function applyRawInputFacts(state: EntryState, ri: RawInputEntry): boolean {
  if (ri.type === "IMAGEUPLOAD") {
    return false;
  }
  state.type = ri.type || "*";
  state.slotLabel = resolveSlotLabel(ri);
  state.label = resolveInputLabel(state.label, ri);
  if (ri.widgetValue !== undefined) {
    state.defaultValue = ri.widgetValue;
  }
  state.defaultSeedMode = ri.seedMode;
  return true;
}

function inferTypeFromDefaultValue(type: string, defaultValue: unknown): string {
  if (type !== "*" || defaultValue === undefined) {
    return type;
  }
  if (typeof defaultValue === "boolean") {
    return "BOOLEAN";
  }
  if (typeof defaultValue === "number") {
    return Number.isInteger(defaultValue) ? "INT" : "FLOAT";
  }
  if (typeof defaultValue === "string") {
    return "STRING";
  }
  return type;
}

function applyGraphFallbackFacts(
  state: EntryState,
  v: WorkflowIORawEntry,
  canonicalNodeId: string,
  graph: Record<string, unknown>,
): void {
  const graphInputs = asRecord(asRecord(graph[canonicalNodeId])?.["inputs"]);
  const gv = graphInputs?.[v.name];
  if (state.defaultValue === undefined && gv !== undefined && !Array.isArray(gv)) {
    state.defaultValue = gv;
  }
  if (state.defaultSeedMode === undefined && /seed/i.test(v.name)) {
    state.defaultSeedMode = fromComfySeedMode(graphInputs?.["control_after_generate"]) ?? "random";
  }
  if (state.defaultValue === undefined && v.defaultValue !== undefined) {
    state.defaultValue = v.defaultValue;
  }
  state.type = inferTypeFromDefaultValue(state.type, state.defaultValue);
}

async function resolveComboOptionsInto(
  state: EntryState,
  ri: RawInputEntry | undefined,
  v: WorkflowIORawEntry,
  canonicalNodeId: string,
  params: WorkflowIOEnrichParams,
): Promise<void> {
  if (state.type !== "COMBO") {
    return;
  }
  if (ri?.comboOptions) {
    state.options = ri.comboOptions;
    return;
  }
  const byClass = await params.comboOptionsForClassField(
    params.nodeTypeById[canonicalNodeId],
    v.name,
  );
  state.options = byClass ?? (await params.comboOptionsForFieldName(v.name));
  if (!state.options && Array.isArray(v.options)) {
    state.options = v.options;
  }
}

type CleanedOverride = {
  changed: boolean;
  entry: WorkflowIOModeOverride | null;
};

function cleanOneModeOverride(override: unknown, options: Array<string>): CleanedOverride {
  if (override === null || override === undefined || typeof override !== "object") {
    return { changed: false, entry: override ?? {} };
  }
  const ov: WorkflowIOModeOverride = { ...(override as WorkflowIOModeOverride) };
  if (ov.defaultValue === undefined) {
    return { changed: false, entry: ov };
  }
  const fixed = reconcileOptionValue(ov.defaultValue, options);
  if (fixed === ov.defaultValue) {
    return { changed: false, entry: ov };
  }
  if (fixed !== undefined) {
    return { changed: true, entry: { ...ov, defaultValue: fixed } };
  }
  delete ov.defaultValue;
  return { changed: true, entry: Object.keys(ov).length > 0 ? ov : null };
}

function cleanModeOverrides(
  source: Record<string, WorkflowIOModeOverride> | null | undefined,
  options: Array<string> | undefined,
): Record<string, WorkflowIOModeOverride> | undefined {
  if (
    source === null ||
    source === undefined ||
    typeof source !== "object" ||
    !options ||
    options.length === 0
  ) {
    return undefined;
  }
  let touched = false;
  const next: Record<string, WorkflowIOModeOverride> = {};
  for (const [mode, override] of Object.entries(source)) {
    const cleaned = cleanOneModeOverride(override, options);
    if (cleaned.changed) {
      touched = true;
    }
    if (cleaned.entry !== null) {
      next[mode] = cleaned.entry;
    }
  }
  return touched ? next : undefined;
}

function resolveEntryClassType(
  canonicalNodeId: string,
  params: WorkflowIOEnrichParams,
): string | undefined {
  const graphClassType = asRecord(params.graph[canonicalNodeId])?.["class_type"];
  const rawClassType = params.nodeTypeById[canonicalNodeId];
  if (rawClassType !== undefined && rawClassType !== "") {
    return rawClassType;
  }
  if (typeof graphClassType === "string" && graphClassType !== "") {
    return graphClassType;
  }
  return undefined;
}

async function resolveEntryMultiline(
  state: EntryState,
  v: WorkflowIORawEntry,
  classType: string | undefined,
  params: WorkflowIOEnrichParams,
): Promise<boolean> {
  if (state.type !== "STRING") {
    return false;
  }
  const declared = await params.multilineForClassField(classType, v.name);
  return inferIsMultiline(declared, state.defaultValue);
}

function buildEnrichedEntry({
  classType,
  cleanedModes,
  multiline,
  nodeTitle,
  state,
  v,
}: EnrichedEntryFieldsArgs): WorkflowIOEntry {
  return {
    direction: v.direction,
    kind: v.kind,
    nodeId: String(v.nodeId),
    name: v.name,
    label: state.label ?? v.name,
    type: state.type,
    /* 节点类名随条目下发：端口分类的个别例外（LoadImage 的 image COMBO
     * 文件选择器按图片族对待）要按它判定。 */
    ...(classType === undefined ? {} : { classType }),
    ...(state.defaultSeedMode === undefined ? {} : { defaultSeedMode: state.defaultSeedMode }),
    ...(state.defaultValue === undefined ? {} : { defaultValue: state.defaultValue }),
    ...(state.options ? { options: state.options } : {}),
    nodeTitle,
    /* 多行 = 节点自己声明的 `("STRING", {"multiline": true})`（查 object_info），
     *  查不到时只剩「值很长」这条数据判据 —— 不再按字段名/显示名猜：
     *  `prompt_width_of_thing` 这类单行输入不会被升级成 textarea，作者改过名的
     *  提示词框也不会因为名字里没「prompt」而掉回单行。 */
    ...(multiline ? { multiline: true } : {}),
    /* 把用户自定义的 displayOrder 透传出去。它是用户在之前的会话里通过
     *  IO 编辑预览的「拖拽排序」手势写下的、经 PATCH 落库，现在在这里读回来，
     *  让消费方能按它排序。这里强转成数字
     *  （PATCH 有可能出于各种原因序列化成字符串），
     *  且只向下游传有限整数，
     *  避免一个损坏的值毒害下游的排序比较器。
     *  见 rawInputsById 的消费方。 */
    ...(typeof v.displayOrder === "number" && Number.isFinite(v.displayOrder)
      ? { displayOrder: v.displayOrder }
      : {}),
    /* 历史 `value`（旧「通用页签」写的全局覆盖）**读到即丢**：该概念已随通用
     *  页签删除，这里不再透传 —— 下一次 PATCH 把残留一并清掉（整个 workflowIO
     *  对象原样落库）。 */
    /* required / seedMode / modeOverrides 同 value 一样是作者编辑态（PATCH 原样
     *  落库），GET 重建必须原样透传 —— 此前 required 被丢掉，导致
     *  「改成必填 → 保存 → 重开又变回可选」。modeOverrides 走存量清洗，且旧
     *  数据 `modes` 键已在上文归一进 `modeOverridesSource`。 */
    ...(v.required === undefined ? {} : { required: v.required }),
    ...(v.seedMode === undefined ? {} : { seedMode: v.seedMode }),
    ...(v.modeOverrides === undefined ? {} : { modeOverrides: cleanedModes ?? v.modeOverrides }),
    /* 宿主（外层封装）节点 id 纯透传 —— 它只在「下钻到子图内部」勾选时写入，
     *  运行期靠它把内部节点 id 还原成 comfy-cli 展开后的 `host:inner`。 */
    ...(v.hostNodeId === undefined ? {} : { hostNodeId: v.hostNodeId }),
    /* 本层作者名：只在真的与槽位名不同时下发，避免给「label 就是 pin 名」
     *  的普通节点塞一份无信息量的副本。 */
    ...(state.slotLabel === undefined ? {} : { slotLabel: state.slotLabel }),
  };
}

export async function enrichWorkflowIOEntry(
  params: WorkflowIOEnrichParams,
  v: WorkflowIORawEntry,
): Promise<WorkflowIOEntry | null> {
  const canonicalNodeId = resolveCanonicalNodeId(
    String(v.nodeId),
    params.rawInputsById,
    params.rawNodeMeta,
    params.graph,
  );
  const state = initialEntryState(v);
  if (v.direction === "output") {
    applyOutputFacts(state, v, canonicalNodeId, params);
  } else {
    const ri = findRawInputEntry(v, canonicalNodeId, params.rawInputsById, params.innerInputsById);
    if (ri && !applyRawInputFacts(state, ri)) {
      return null;
    }
    applyGraphFallbackFacts(state, v, canonicalNodeId, params.graph);
    await resolveComboOptionsInto(state, ri ?? undefined, v, canonicalNodeId, params);
  }
  const cleanedModes = cleanModeOverrides(v.modeOverrides, state.options);
  const classType = resolveEntryClassType(canonicalNodeId, params);
  const multiline = await resolveEntryMultiline(state, v, classType, params);
  const nodeTitle = params.nodeTitleById[canonicalNodeId] ?? params.nodeTitleById[String(v.nodeId)];
  return buildEnrichedEntry({ state, v, classType, multiline, cleanedModes, nodeTitle });
}
