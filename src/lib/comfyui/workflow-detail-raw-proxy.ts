/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
/**
 * RAW 详情构建器的「子图封装 → 内部节点」富化路径（`workflow-detail-raw-inputs` 的拆分件）。
 *
 * 从 `workflow-detail-raw-inputs.ts` 拆出：那份文件已顶到 700 行量级，而「第一趟按
 * `inputs[]` / `widgets_values` 解析」与「第二趟按 `proxyWidgets` 富化」本就是两件事，
 * 拆开之后两份都在可读的体量里。
 *
 * 富化本身的前提：封装节点自己的 `widgets_values[]` 是空的，真正的值存在子图内部节点的
 * 同名字段上；`properties.proxyWidgets` 给的是「暴露槽位 → 内部 (节点 id, 字段名)」的映射。
 * 槽位名常常只是 ComfyUI 自动编号的别名（`value_1`），作者业务名在子图边界 pin 的
 * label 上 —— 两条来源都在本模块里读。
 */
import type { RawNode, RawSubgraphDef, RawWorkflow } from "~/lib/comfyui/raw";
import { isRecord } from "~/lib/is-record";
import { inferIsMultiline } from "~/lib/comfyui/types";
import { fromComfySeedMode } from "~/lib/workflow/seed-mode";
import type { RawInputEntry } from "./workflow-detail-raw-types";

/** 唯一定位一个代理目标 —— 空白槽位与跳过的目标不会互相顶掉。 */
function proxyKey(target: [string, string]): string {
  return `${target[0]}\u0000${target[1]}`;
}

/** 解析 wrapper 节点的 `properties.proxyWidgets`（暴露槽位 → 内部字段映射）。
 *
 *  两种导出形态都要认，它们出现在不同 ComfyUI 版本的工作流里：
 *    · 数组：`[[内部节点id, 字段名], …]`，下标即第 N 个暴露的 widget 槽位
 *      （纯端口不占位）；
 *    · 对象：`{ "槽位名": [内部节点id, 字段名], … }`（部分导出把键一并写下来）。
 *  对象形态的键就是槽位名，可以直接当第一判据用；数组形态只有位置。
 *
 *  一个都解析不出来时返回空数组 —— 调用方据此跳过该 wrapper（保持旧行为：
 *  没有映射就不猜，宁可只显示别名，也不把别的槽位的字段名安到这一行）。 */
function collectProxyWidgetPairs(raw: unknown): Array<{ slot?: string; target: [string, string] }> {
  const pairs: Array<{ slot?: string; target: [string, string] }> = [];
  const asTarget = (pair: unknown): [string, string] | null => {
    if (!Array.isArray(pair) || pair.length < 2) {
      return null;
    }
    if (pair[0] === undefined || pair[0] === null || pair[1] === undefined || pair[1] === null) {
      return null;
    }
    return [String(pair[0]), String(pair[1])];
  };
  if (Array.isArray(raw)) {
    for (const pair of raw) {
      const target = asTarget(pair);
      if (target) {
        pairs.push({ target });
      }
    }
    return pairs;
  }
  if (isRecord(raw)) {
    for (const [slot, value] of Object.entries(raw)) {
      const target = asTarget(value);
      if (target) {
        pairs.push({ slot, target });
      }
    }
  }
  return pairs;
}

/** 节点类名是不是子图封装节点（`class_type` 是子图 UUID）。
 *
 *  封装节点在画布上渲染成紫色整卡，`class_type` 就是子图定义的 UUID ——
 *  ComfyUI 不在这一层放插件类名。用来区分「槽位名是平台自动编号的别名」
 *  与「槽位名是插件作者定义的 pin 名」。 */
export function isUuidLikeClassType(classType: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(classType.trim());
}

/** ComfyUI 为子图 wrapper 槽位自动编号出的名字（`value_1` / 裸序号 `1`）。
 *
 *  这不是「语法糖」，而是平台的编号产物：作者不会手写它，因此看到这个形状
 *  就可以判定该槽位的业务名要另找来源（子图边界 pin 的作者 label）。 */
export function isWrapperAliasSlot(name: string): boolean {
  const slot = name.trim();
  return /^value_\d+$/.test(slot) || /^\d+$/.test(slot);
}

/**
 * 一个子图定义里「内部节点 id → 节点」的索引。
 *
 * 单独一个函数只为把嵌套降一层（`max-depth`）：它原本内联在「遍历全部子图」的循环体里。
 */
function indexInternalNodes(subDef: RawSubgraphDef | undefined): Map<string, RawNode> {
  const map = new Map<string, RawNode>();
  if (!Array.isArray(subDef?.nodes)) {
    return map;
  }
  for (const inN of subDef.nodes) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    if (inN?.id !== null && inN?.id !== undefined) {
      map.set(String(inN.id), inN);
    }
  }
  return map;
}

/**
 * 从 object_info 解析 COMBO 候选清单，并把富化期的两个临时字段（`comboClass` /
 * `comboField`）丢掉 —— 它们只服务于这一趟。
 *
 * 单独一个函数同样只为降嵌套：原本内联在「遍历封装节点」的循环体里，那一层已经到 5。
 */
async function applyComboOptions(
  entries: Array<RawInputEntry>,
  comboOptionsForClassField: (
    classType: string | undefined,
    field: string,
  ) => Promise<Array<string> | undefined>,
): Promise<void> {
  for (const e of entries) {
    if (e.type === "COMBO" && Boolean(e.comboClass)) {
      const opts = await comboOptionsForClassField(e.comboClass, e.comboField ?? "");
      if (opts) {
        e.comboOptions = opts;
      }
    }
    delete e.comboClass;
    delete e.comboField;
  }
}

/**
 * 子图封装节点的 proxyWidgets 富化（`buildRawInputs` 的第二阶段，独立成函数
 * 以满足 §12.13 的函数长度阈值——两个阶段本就各答一件事：第一趟按节点解析
 * `inputs[]`/`widgets_values`，本函数只处理「封装节点 → 内部节点」的代理）。
 *
 * ComfyUI 导出的子图工作流会在每个封装节点上带一个 `properties.proxyWidgets`
 * 数组，把 wrapper.inputs[i] 映射到「内部节点 id + 字段名」。封装节点自己的
 * `widgets_values[]` 是空的——真正的值存在对应内部节点的 `widgets_values[]`
 * 里，下标按「数到该输入时已见过的 widget 槽位」确定；seed /
 * control_after_generate 的双槽捆绑要一次前进 2。
 *
 * 基础解析器已经给带 widget 标记的输入盖上 `widget: { name }` 与
 * `isConnection`，但对封装节点来说 widgets_values 是空的——这趟富化跑之前，
 * 每一行 widget 都是空白。
 */
type ResolvedSubgraph = { def: RawSubgraphDef; key: string };

type ProxyEntryContext = {
  byName: Map<string, [string, string]>;
  internalById: Map<string, RawNode>;
  ordered: Array<[string, string]>;
  usedProxyTargets: Set<string>;
  widgetSlot: number;
};

type BuildProxyUpdatedListArgs = {
  classType: string;
  comboOptionsForClassField: (
    classType: string | undefined,
    field: string,
  ) => Promise<Array<string> | undefined>;
  existingList: Array<RawInputEntry>;
  internalById: Map<string, RawNode>;
  multilineForClassField: (
    classType: string | undefined,
    field: string,
  ) => Promise<boolean | undefined>;
  resolved: ResolvedSubgraph;
  rn: RawNode;
};

function resolveSubgraphDef(
  subs: Record<string, RawSubgraphDef>,
  classType: string,
): ResolvedSubgraph | null {
  /* 找出封装节点 UUID classType 对应的那个子图定义。 */
  const direct = subs[classType];
  if (direct) {
    return { key: classType, def: direct };
  }
  for (const k of Object.keys(subs)) {
    const cand = subs[k];
    if (cand?.id === classType) {
      return { key: k, def: cand };
    }
  }
  return null;
}

function buildInternalIndex(
  subs: Record<string, RawSubgraphDef>,
): Map<string, Map<string, RawNode>> {
  /* 按 id 给每个子图定义里的内部节点建索引，查找降到 O(1)。 */
  const internalByIdByKey = new Map<string, Map<string, RawNode>>();
  for (const subKey of Object.keys(subs)) {
    internalByIdByKey.set(subKey, indexInternalNodes(subs[subKey]));
  }
  return internalByIdByKey;
}

function collectWrapperNodeIds(
  raw: RawWorkflow,
  rawInputsById: Record<string, Array<RawInputEntry>>,
): Array<string> {
  /* 给每个封装节点预先算好 (subDefKey, proxyWidgets, internalById)，
   * 工作流里封装节点很多时，内层映射的代价仍然很低。 */
  const wrapperNodeIds: Array<string> = [];
  for (const nodeId of Object.keys(rawInputsById)) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    const rn = raw.nodes.find((n) => String(n?.id) === nodeId);
    if (!rn) {
      continue;
    }
    const classType = typeof rn.type === "string" ? rn.type : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(classType)) {
      continue;
    }
    wrapperNodeIds.push(nodeId);
  }
  return wrapperNodeIds;
}

/* 取内部节点上某个 widget 字段的当前值：走 inputs[] 找到对应槽位，
 * 再按它索引 widgets_values[]。seed + control_after_generate 的双槽捆绑
 * 也要处理 —— 碰到 seed / noise_seed widget 时槽位计数器前进两次
 * （这些输入总是带一个隐含的 `control_after_generate` 伙伴槽）。 */
function lookupInternalFieldValue(internalNode: RawNode | undefined, fieldName: string): unknown {
  if (!internalNode || !Array.isArray(internalNode.inputs)) {
    return undefined;
  }
  const inputs = internalNode.inputs;
  const wv: Array<unknown> = Array.isArray(internalNode.widgets_values)
    ? internalNode.widgets_values
    : [];
  /* control_after_generate 永远紧跟在 seed 的**下一个**槽位。 */
  if (fieldName === "control_after_generate") {
    const seedIdx = inputs.findIndex(
      (i) => Boolean(i) && (i.name === "seed" || i.name === "noise_seed"),
    );
    if (seedIdx === -1) {
      return undefined;
    }
    let slot = 0;
    for (let k = 0; k <= seedIdx; k++) {
      if (inputs[k]?.widget) {
        slot++;
      }
    }
    return slot < wv.length ? wv[slot] : undefined;
  }
  /* 通用路径：数出目标输入之前有多少个 widget 槽。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const inputIdx = inputs.findIndex((i) => i?.name === fieldName);
  if (inputIdx === -1) {
    return undefined;
  }
  let slot = 0;
  for (let k = 0; k < inputIdx; k++) {
    const inp = inputs[k];
    if (inp?.widget) {
      slot++;
      /* seed 捆绑要额外占掉一个 control_after_generate 的槽 */
      if (inp.name === "seed" || inp.name === "noise_seed") {
        slot++;
      }
    }
  }
  return slot < wv.length ? wv[slot] : undefined;
}

function applyProxyWidgetValue(
  updated: RawInputEntry,
  internalNode: RawNode | undefined,
  fieldName: string,
): void {
  if (updated.widgetValue === undefined) {
    const value = lookupInternalFieldValue(internalNode, fieldName);
    if (value !== undefined) {
      updated.widgetValue = value;
    }
  }
  if (updated.seedMode === undefined && (fieldName === "seed" || fieldName === "noise_seed")) {
    const seedMode = fromComfySeedMode(
      lookupInternalFieldValue(internalNode, "control_after_generate"),
    );
    if (seedMode !== undefined) {
      updated.seedMode = seedMode;
    }
  }
}

function applyProxyInternalMeta(
  updated: RawInputEntry,
  internalNode: RawNode | undefined,
  internalNodeId: string,
  fieldName: string,
): void {
  /* 封装条目自己没带类型时，采用内部节点该槽位的类型作为权威值
   *  （防御性 —— 通常原始 JSON 里本来就有）。 */
  if (internalNode && Array.isArray(internalNode.inputs)) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    const inp = internalNode.inputs.find((i) => i?.name === fieldName);
    if (typeof inp?.type === "string") {
      updated.type = inp.type;
    }
    if (
      (updated.label === undefined || updated.label === "") &&
      typeof inp?.localized_name === "string"
    ) {
      updated.label = inp.localized_name;
    }
    /* 记录内部真实字段（业务名的唯一来源）。wrapper 本层槽位名是
     *  ComfyUI 自动编号的别名（value_1），富化据此才能在别名之外
     *  找到真实字段名与其 label / localized。 */
    if (internalNodeId && fieldName) {
      updated.proxyField = {
        nodeId: internalNodeId,
        field: fieldName,
        ...(typeof inp?.label === "string" ? { label: inp.label } : {}),
        ...(typeof inp?.localized_name === "string" ? { localized: inp.localized_name } : {}),
      };
    }
    /* 存下代理目标（内部节点的 class + 字段），下面那趟异步 COMBO
     *  候选值处理便能为本封装节点上的 COMBO widget 从
     *  /api/object_info 解析候选清单。 */
    updated.comboClass = internalNode.type;
    updated.comboField = fieldName;
  } else if (internalNodeId && fieldName) {
    /* 内部节点缺失（子图定义不完整 / 同名冲突）时也要留下字段名——
     *  它仍比别名 value_1 有信息量，富化按 field 兜底。 */
    updated.proxyField = { nodeId: internalNodeId, field: fieldName };
  }
}

function enrichProxyEntry(entry: RawInputEntry, ctx: ProxyEntryContext): RawInputEntry {
  /* 只富化**已经**带 widget 标记的输入（即被暴露的 widget 槽，
   *  而不是纯连线端口）。纯端口在客户端正确地留在 connInputs 里。 */
  if (!entry.widget) {
    return entry;
  }
  /* 首选按槽位名匹配：`value_1` 直取自己的目标，比位置更抗得住导出差异。
   *  名字对不上（命名不是 value_N 的私有导出）时退回位置序。 */
  const proxy = ctx.byName.get(entry.name) ?? ctx.ordered[ctx.widgetSlot];
  ctx.widgetSlot += 1;
  /* 位置序只能全表唯一地成立：一旦拿到的目标已被别的槽位占用，说明顺序
   *  不可信 —— 宁可给空，也不把别的槽位的字段名安到这一行上。 */
  if (!proxy || ctx.usedProxyTargets.has(proxyKey(proxy))) {
    return entry;
  }
  ctx.usedProxyTargets.add(proxyKey(proxy));
  const [internalNodeId, fieldName] = proxy;
  const internalNode = ctx.internalById.get(internalNodeId);
  const updated: RawInputEntry = { ...entry };
  applyProxyWidgetValue(updated, internalNode, fieldName);
  applyProxyInternalMeta(updated, internalNode, internalNodeId, fieldName);
  return updated;
}

async function buildProxyUpdatedList(
  args: BuildProxyUpdatedListArgs,
): Promise<Array<RawInputEntry> | undefined> {
  const {
    classType,
    comboOptionsForClassField,
    existingList,
    internalById,
    multilineForClassField,
    resolved,
    rn,
  } = args;
  /* proxyWidgets 的键形态有两种：官方是 `[[内部节点id, 字段名]]`，也有导出
   *  写成 `{ 槽位名: [内部节点id, 字段名] }`。两种都读，否则这类工作流会被
   *  整段跳过 —— 别名清不掉、内部字段名也取不到。 */
  const proxyPairs = collectProxyWidgetPairs(rn.properties?.["proxyWidgets"]);
  const byName = new Map<string, [string, string]>();
  const ordered: Array<[string, string]> = [];
  for (const pair of proxyPairs) {
    if (pair.slot !== undefined && !byName.has(pair.slot)) {
      byName.set(pair.slot, pair.target);
    }
    ordered.push(pair.target);
  }
  if (ordered.length === 0) {
    return undefined;
  }

  const subNodeType =
    typeof resolved.def.name === "string" && resolved.def.name.trim()
      ? resolved.def.name
      : classType;

  /* `proxyWidgets` 是按**widget 输入的次序**（第 i 个暴露的 widget 槽）
   *  索引的，**不是**原始输入数组的下标 —— ComfyUI 构建这个数组时会跳过
   *  纯连线端口。因此必须用**专门的** `widgetSlot` 计数器走 widget 槽，
   *  不能复用映射里的 `idx`（它把每个输入都数进去，端口也在内）。
   *  复用 `idx` 的后果：封装节点只要在首尾有非 widget 端口，
   *  映射就整体错位 —— 每个被封装的值都落到错误的行上，
   *  末尾的 widget 输入则掉出数组尾部，渲染成空占位格。 */
  const ctx: ProxyEntryContext = {
    byName,
    internalById,
    ordered,
    usedProxyTargets: new Set<string>(),
    widgetSlot: 0,
  };
  const updatedList = existingList.map((entry) => enrichProxyEntry(entry, ctx));
  /* Re-stamp multiline 现在才知道值（基础解析跑在这一趟之前，可能整段跳过）。
   *  声明查的是**内部节点**的类与字段（业务语义在那一侧），wrapper 本层的
   *  槽位名只是别名。必须排在下面的 COMBO 趟之前：那一趟会把
   *  `comboClass` / `comboField` 临时字段删掉。 */
  for (const e of updatedList) {
    if (e.type !== "STRING" || e.multiline === true) {
      continue;
    }
    const declared = await multilineForClassField(
      e.comboClass ?? subNodeType,
      e.comboField ?? e.name,
    );
    if (inferIsMultiline(declared, e.widgetValue)) {
      e.multiline = true;
    }
  }
  /* 从 /api/object_info 解析 COMBO 候选清单（每次请求只取一次，带缓存）。
   *  只有是 COMBO 的封装 widget 输入才会拿到 `comboOptions` 数组，
   *  其余一律不动。ComfyUI 不可达时，这些临时字段直接丢掉，
   *  消费方回落到普通文本控件。 */
  await applyComboOptions(updatedList, comboOptionsForClassField);
  return updatedList;
}

export async function enrichSubgraphProxyWidgets(input: {
  comboOptionsForClassField: (
    classType: string | undefined,
    field: string,
  ) => Promise<Array<string> | undefined>;
  multilineForClassField: (
    classType: string | undefined,
    field: string,
  ) => Promise<boolean | undefined>;
  raw: RawWorkflow | null;
  /** 原地更新：每个封装节点的条目列表会被整体替换。 */
  rawInputsById: Record<string, Array<RawInputEntry>>;
}): Promise<void> {
  const { raw, rawInputsById, comboOptionsForClassField, multilineForClassField } = input;
  const subs = raw?.definitions?.subgraphs;
  if (!raw || !subs) {
    return;
  }
  const internalByIdByKey = buildInternalIndex(subs);
  const wrapperNodeIds = collectWrapperNodeIds(raw, rawInputsById);
  for (const nodeId of wrapperNodeIds) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    const rn = raw.nodes.find((n) => String(n?.id) === nodeId);
    if (!rn) {
      continue;
    }
    const classType = typeof rn.type === "string" ? rn.type : "";
    const resolved = resolveSubgraphDef(subs, classType);
    if (!resolved) {
      continue;
    }
    const internalById = internalByIdByKey.get(resolved.key);
    if (!internalById) {
      continue;
    }
    const updated = await buildProxyUpdatedList({
      classType,
      comboOptionsForClassField,
      existingList: rawInputsById[nodeId] ?? [],
      internalById,
      multilineForClassField,
      resolved,
      rn,
    });
    if (!updated) {
      continue;
    }
    rawInputsById[nodeId] = updated;
  }
}

/** 子图边界 pin 的作者名表：`槽位名 → 作者 label`（按子图 UUID 分组）。
 *
 *  ComfyUI 把子工作流封装节点（wrapper）的暴露槽位逐槽自动编号成 `value_1` /
 *  `value_2`（部分导出是裸序号 `1` / `2`），作者写的业务名（`Seed`）只留在子图
 *  定义的边界 pin（`definitions.subgraphs[uid].inputs[].label`）上。wrapper 自身
 *  的 `inputs[]` 常常只有别名，甚至 `properties.proxyWidgets` 被整体隔离
 *  （`proxyWidgetErrorQuarantine`）—— 两条常规来源都拿不到作者名时，富化链
 *  只能停在别名上，名字随即被当成「作者命名」固化回库（ISSUE #349）。
 *
 *  这里把边界 pin 的作者名按「槽位名」预先索引好，供下面的 wrapper 分支回填；
 *  槽位名与边界 pin 的 `name` 同名是 ComfyUI 的约定（wrapper 本层槽位即边界
 *  pin）。子图定义缺失 / pin 没写 label 时整表为空，行为与旧版逐值一致。 */
function subgraphEntriesOf(
  subgraphs: Record<string, RawSubgraphDef>,
): Array<[string, RawSubgraphDef]> {
  /* `subgraphs` 有两种形态：以 UUID 为键的对象，或按顺序排列的数组（旧导出）。
   * 键也可能是数字序号，真 UUID 藏在定义自身的 `id` 上 —— 两种都登记，让
   * 上层按 wrapper 的 `class_type` 查得到。 */
  /* SAFETY: 类型断言已复核 */
  return Array.isArray(subgraphs)
    ? (subgraphs as Array<RawSubgraphDef>).map((subDef, index): [string, RawSubgraphDef] => [
        String(index),
        subDef,
      ])
    : Object.entries(subgraphs);
}

function authorLabelTable(subDef: RawSubgraphDef): Record<string, string> | undefined {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
  if (!subDef || !Array.isArray(subDef.inputs)) {
    return undefined;
  }
  const table: Record<string, string> = {};
  for (const pinRaw of subDef.inputs) {
    if (!isRecord(pinRaw)) {
      continue;
    }
    const slot = typeof pinRaw["name"] === "string" ? pinRaw["name"].trim() : "";
    const label = typeof pinRaw["label"] === "string" ? pinRaw["label"].trim() : "";
    if (!slot || !label || slot === label) {
      continue;
    }
    table[slot] = label;
  }
  return Object.keys(table).length === 0 ? undefined : table;
}

export function subgraphAuthorLabelsByUid(
  raw: RawWorkflow | null,
): Record<string, Record<string, string>> {
  const byUid: Record<string, Record<string, string>> = {};
  const subgraphs = raw?.definitions?.subgraphs;
  if (!subgraphs || typeof subgraphs !== "object") {
    return byUid;
  }
  for (const [key, subDef] of subgraphEntriesOf(subgraphs)) {
    const table = authorLabelTable(subDef);
    if (!table) {
      continue;
    }
    const uid = typeof subDef.id === "string" ? subDef.id : "";
    if (uid) {
      byUid[uid] = table;
    }
    byUid[key] = table;
  }
  return byUid;
}
