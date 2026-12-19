/**
 * RAW 详情构建器的「单个原始节点 → 输入条目」这一趟（`workflow-detail-raw-inputs` 的拆分件）。
 *
 * 一个节点的处理本来有四个阶段，全内联在 `buildRawInputs` 的循环体里，嵌套到 5–8 层：
 *   ① **旧配对**（兜底）：按 `inputs[]` 里 widget 出现的顺序拿游标去 `widgets_values`；
 *   ② **顺序表配对**：用该类的控件顺序表反查「控件名 → 值」，补上 `inputs[]` 里没有的控件；
 *   ③ **逐输入成条目**：`isConnection` / `widget` / `widgetValue` / `multiline` / 作者名回填；
 *   ④ **LoadImage 预览**：在 LoadImage 一族节点上盖一条合成的 `preview` 条目。
 *
 * 四段各自一个函数，`entriesForNode` 只做装配。判据与文案逐字来自拆分前那段循环体。
 *
 * ## 为什么顺序表那一趟要惰性拉
 *
 * `fetchWidgetOrderTable` 要走 object_info（ComfyUI 不在时 30s 负缓存）。只有真的遇到
 * 「`inputs[]` 没覆盖到的控件值」时才拉，避免每个工作流都白跑一次；拿不到表也只是退回
 * 旧配对，不会拖慢也不会错。
 */
import { mapSeedModesByOrder, mapWidgetValuesByOrder, type RawNode } from "~/lib/comfyui/raw";
import { inferInputType, inferIsMultiline } from "~/lib/comfyui/types";
import { fromComfySeedMode } from "~/lib/workflow/seed-mode";
import type { RawInputEntry } from "./workflow-detail-raw-types";
import { isUuidLikeClassType, isWrapperAliasSlot } from "./workflow-detail-raw-proxy";

/* IMAGE 输入的缩略图预览。ComfyUI 的 LoadImage 节点把上传的文件名存在
 * `widgets_values[0]` 里；我们在 LoadImage 节点**自身**上盖一条合成的
 * `preview` 标记条目，把它变成内联预览。**不**把 `imageRef` 传播到下游的
 * IMAGE 输入（ImageScale / CLIPVisionEncode 等）—— 那里渲染出来的永远只是
 * 未缩放 / 未编码的上游图（等于 LoadImage 预览的副本），用户反馈说没有意义；
 * 缩略图只该由源头那个 LoadImage 节点画。
 * LoadImage 没上传图（widgets_values[0] 缺失或为空）时**仍**推这条合成条目
 * （不带 `imageRef`），让渲染器 show a 「需要上传图片」 placeholder in the body,
 * matching ComfyUI's empty state. */
const LOAD_IMAGE_NODE_TYPES = new Set([
  "LoadImage",
  "LoadImageMasked",
  "ComfyUI LoadImage",
  "ComfyUI-LoadImage",
  "Load Image",
  "ImageLoader",
  "ComfyUI-ImageLoader",
]);

/** 某节点的 `widgets_values` 下标 + 该节点 `inputs[]` 的 widget 计数（旧配对的输入）。 */
type NodeWidgetShape = {
  inputs: NonNullable<RawNode["inputs"]>;
  widgets: Array<unknown>;
};

/**
 * ① 旧配对（兜底）：按 `inputs[]` 中控件出现的顺序，用游标依次取 `widgets_values`。
 * 只在拿不到该类的控件顺序表时使用。
 *
 * seed 后的 `control_after_generate` 哨兵槽不是必然被序列化：老版本前端不写它；
 * 子图封装节点只暴露 seed、不暴露其随机化控制时也不保留它（那时 seed 后的槽属于下一个
 * 真控件，比如模型 COMBO）。判据与 `raw-overrides.ts` 的 `hasSeedControlSlot` 同口径 ——
 * 只有 `widgets_values` 比「带控件的输入个数」多出项来才按哨兵跳格，否则 seed 后所有控件
 * 会整体错位一位（unet_name 显示成 clip_name 的值那类，ISSUE #4931）。
 */
function legacyWidgetValuesByName({ inputs, widgets }: NodeWidgetShape): {
  byName: Map<string, unknown>;
  /** 旧配对消耗掉的槽位数（决定要不要再走一遍顺序表）。 */
  consumed: number;
  /** seed 控件名 → 紧邻哨兵槽折算出的前端四态。 */
  seedModes: Map<string, string>;
} {
  const legacyByName = new Map<string, unknown>();
  const seedModes = new Map<string, string>();
  const widgetInputCount = inputs.filter(
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    (inp) => inp?.widget && typeof inp.widget.name === "string",
  ).length;
  const hasSentinel = widgets.length > widgetInputCount;
  let counter = 0;
  for (const inp of inputs) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
    if (!inp || typeof inp.name !== "string") {
      continue;
    }
    const widgetName =
      inp.widget && typeof inp.widget.name === "string" ? inp.widget.name : undefined;
    if (widgetName === undefined || widgetName === "" || counter >= widgets.length) {
      continue;
    }
    legacyByName.set(widgetName, widgets[counter]);
    /* seed / noise_seed widget 的值后面紧跟着一个隐含的
     * `control_after_generate` 伙伴槽（仅当哨兵槽真的被序列化时）。 */
    const isSeedBundle =
      widgetName === "seed" ||
      widgetName === "noise_seed" ||
      inp.name === "seed" ||
      inp.name === "noise_seed";
    if (isSeedBundle && hasSentinel) {
      const mode = fromComfySeedMode(widgets[counter + 1]);
      if (mode !== undefined) {
        seedModes.set(widgetName, mode);
      }
      counter += 2;
    } else {
      counter += 1;
    }
  }
  return { byName: legacyByName, consumed: counter, seedModes };
}

/**
 * ② 顺序表配对：把整个 `widgets_values` 反查成「控件名 → 值」。
 *
 * ComfyUI 默认只把「转成输入」的控件写进 raw 节点的 `inputs[]`，其余控件的值仅存在于
 * `widgets_values[]`。仅靠 `inputs[]` 配对会整段漏掉它们（CLIPTextEncode 的提示词、
 * SenseNovaU15Loader 的模型名…），节点上看不到任何参数。这里改用与 `convertRawToApi`
 * 同源的控件顺序表反查下标。
 */
async function widgetValuesByName(
  shape: NodeWidgetShape,
  rnClassType: string,
  legacy: { byName: Map<string, unknown>; consumed: number; seedModes: Map<string, string> },
  ensureWidgetOrderTable: () => Promise<Record<string, Array<string>>>,
): Promise<{
  byOrder: Array<{ name: string; value: unknown }> | null;
  seedModes: Map<string, string>;
  valueByName: Map<string, unknown>;
}> {
  const legacyByName = legacy.byName;
  let byOrder: Array<{ name: string; value: unknown }> | null = null;
  let seedModes = legacy.seedModes;
  /* 原判据：旧配对没吃满 widgets_values（说明 inputs[] 只覆盖了一部分控件），或它一个都
   * 没配上 —— 两种情况才需要按控件顺序表反查。 */
  if (
    shape.widgets.length > 0 &&
    (legacy.consumed < shape.widgets.length || legacyByName.size === 0)
  ) {
    const table = await ensureWidgetOrderTable();
    const order = table[rnClassType];
    byOrder = mapWidgetValuesByOrder(order, shape.widgets);
    seedModes = mapSeedModesByOrder(order, shape.widgets);
  }
  const valueByName = new Map<string, unknown>();
  if (byOrder) {
    for (const w of byOrder) {
      valueByName.set(w.name, w.value);
    }
  } else {
    for (const [name, value] of legacyByName) {
      valueByName.set(name, value);
    }
  }
  return { byOrder, seedModes, valueByName };
}

/** ③ 分配给某一行条目的 widget 值：顺序表优先，回落旧配对。 */
function widgetValueOf(
  widgetName: string | undefined,
  valueByName: Map<string, unknown>,
  legacyByName: Map<string, unknown>,
): unknown {
  if (widgetName === undefined || widgetName === "") {
    return undefined;
  }
  if (valueByName.has(widgetName)) {
    return valueByName.get(widgetName);
  }
  return legacyByName.get(widgetName);
}

/**
 * ③ 作者名回填（仅封装节点）：wrapper 本层只写了自动编号的槽位名（`value_1`）时，
 * 从子图边界 pin 取作者业务名（`Seed`）—— 顺序不能反，作者真在本层写了别的名字时
 * 一律以本层为准，不被边界 pin 覆盖（ISSUE #349）。
 */
function authorLabelFor(
  inp: { label?: unknown; name: string },
  rnClassType: string,
  subgraphAuthorLabels: Record<string, Record<string, string>>,
): string | undefined {
  const ownLabel = typeof inp.label === "string" ? inp.label.trim() : "";
  const ownLabelIsAuthorFacing = ownLabel.length > 0 && ownLabel !== inp.name;
  if (ownLabelIsAuthorFacing || !isUuidLikeClassType(rnClassType)) {
    return undefined;
  }
  if (!isWrapperAliasSlot(inp.name)) {
    return undefined;
  }
  return subgraphAuthorLabels[rnClassType]?.[inp.name];
}

/** ③ 单个 `inputs[]` 行 → 条目（含 multiline 与作者名回填）。 */
async function entryForInput(
  inp: NonNullable<RawNode["inputs"]>[number],
  ctx: {
    byOrder: Array<{ name: string; value: unknown }> | null;
    ensureWidgetOrderTable: () => Promise<Record<string, Array<string>>>;
    legacyByName: Map<string, unknown>;
    multilineForClassField: (
      classType: string | undefined,
      field: string,
    ) => Promise<boolean | undefined>;
    rn: RawNode;
    rnClassType: string;
    seedModes: Map<string, string>;
    subgraphAuthorLabels: Record<string, Record<string, string>>;
    usedWidgetNames: Set<string>;
    valueByName: Map<string, unknown>;
  },
): Promise<RawInputEntry | null> {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
  if (!inp || typeof inp.name !== "string") {
    return null;
  }
  const {
    legacyByName,
    rn,
    rnClassType,
    seedModes,
    subgraphAuthorLabels,
    usedWidgetNames,
    valueByName,
  } = ctx;
  const isConn = inp.link !== null && inp.link !== undefined;
  /* ComfyUI 在「被暴露的 widget 代理」输入上，把 widget 把手烤成
   *  `{ widget: { name: "…" } }` —— 值存在 `widgets_values` 里，下标是「按 inputs[] 顺序
   *  数到该行时已见到的 widget 个数」。没有这个计数器，API 只会暴露扁平的 widgets_values
   *  数组，逼每个消费方自己去重新配对下标 —— 那正是此前「输入名仍然显示没有值」这类回归的来源。 */
  const widgetName =
    inp.widget && typeof inp.widget.name === "string" ? inp.widget.name : undefined;
  if (widgetName !== undefined && widgetName !== "") {
    usedWidgetNames.add(widgetName);
  }
  const widgetValue = widgetValueOf(widgetName, valueByName, legacyByName);
  const wrapperAuthorLabel = authorLabelFor(
    { label: inp.label, name: inp.name },
    rnClassType,
    subgraphAuthorLabels,
  );
  const entry: RawInputEntry = {
    name: inp.name,
    label: wrapperAuthorLabel ?? (typeof inp.label === "string" ? inp.label : undefined),
    localized: typeof inp.localized_name === "string" ? inp.localized_name : undefined,
    type: typeof inp.type === "string" ? inp.type : isConn ? "*" : "STRING",
    isConnection: isConn,
  };
  if (widgetName !== undefined && widgetName !== "") {
    entry.widget = { name: widgetName };
  }
  if (widgetValue !== undefined) {
    entry.widgetValue = widgetValue;
  }
  const seedMode = widgetName === undefined ? undefined : seedModes.get(widgetName);
  if (seedMode !== undefined) {
    entry.seedMode = seedMode;
  }
  /* 给 `inferIsMultiline` 助手标出的每个 STRING 输入盖 `multiline`。该助手**刻意**不盖
   *  `multiline: false` —— 这是一个只做「开启」的标记；渲染器把「没有」当成「没有意见」，
   *  回落到自己的启发式。
   *
   *  判据来自节点自己的类型声明（`("STRING", {"multiline": true})` → object_info），
   *  不按字段名猜：「叫 prompt 的就是多行」会把 `prompt_width_of_thing` 这类单行输入
   *  升级成 textarea。 */
  if (typeof inp.type === "string" && inp.type === "STRING") {
    const declared = await ctx.multilineForClassField(
      typeof rn.type === "string" ? rn.type : undefined,
      inp.name,
    );
    if (inferIsMultiline(declared, widgetValue)) {
      entry.multiline = true;
    }
  }
  return entry;
}

/**
 * ④ 补齐「没有出现在 `inputs[]` 里的控件」—— 它们的值只存在于 `widgets_values[]`，
 * 之前整段丢失，画布上这类节点（各类 Loader / CLIPTextEncode …）看起来一个参数都没有。
 * LoadImage 家族例外：它的 image 控件由合成的 preview 条目以缩略图呈现，不重复一行文本。
 */
async function appendOrderedWidgetRows(
  list: Array<RawInputEntry>,
  args: {
    byOrder: Array<{ name: string; value: unknown }>;
    multilineForClassField: (
      classType: string | undefined,
      field: string,
    ) => Promise<boolean | undefined>;
    rnClassType: string;
    seedModes: Map<string, string>;
    usedWidgetNames: Set<string>;
  },
): Promise<void> {
  const { byOrder, multilineForClassField, rnClassType, seedModes, usedWidgetNames } = args;
  for (const w of byOrder) {
    if (usedWidgetNames.has(w.name) || w.value === undefined) {
      continue;
    }
    /* 数组值是连线元组（[nodeId, slot]），不是控件值 —— 跳过。 */
    if (Array.isArray(w.value)) {
      continue;
    }
    const type = inferInputType(rnClassType, w.name, w.value);
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const declaredMultiline = await multilineForClassField(rnClassType, w.name);
    const multiline = type === "STRING" && inferIsMultiline(declaredMultiline, w.value);
    const seedMode = seedModes.get(w.name);
    list.push({
      name: w.name,
      type,
      isConnection: false,
      widget: { name: w.name },
      widgetValue: w.value,
      ...(seedMode === undefined ? {} : { seedMode }),
      ...(multiline ? { multiline: true as const } : {}),
    });
  }
}

/**
 * ④ 在 LoadImage 一族节点上盖一条合成的 `preview` 条目：LoadImage 把上传的文件名放在
 * `widgets_values[0]`，但它们**没有** IMAGE 输入（它们是 IMAGE 的**产出方**）。
 * 这条条目**一律**推，与是否已加载图片无关 —— 没图时前端渲染成占位，节点主体上永远
 * 有预览区，与 ComfyUI 自己画的位置一致。专属的 `preview: true` 标记会被渲染器的
 * connEntries / widgetEntries 过滤器检查，因此这条条目永远不会落进端口行或控件清单。
 */
function pushLoadImagePreview(list: Array<RawInputEntry>, rn: RawNode): void {
  if (!LOAD_IMAGE_NODE_TYPES.has(typeof rn.type === "string" ? rn.type : "")) {
    return;
  }
  if (list.some((entry) => entry.preview === true)) {
    return;
  }
  const wv0 = rn.widgets_values?.[0];
  const fname = typeof wv0 === "string" ? wv0.trim() : "";
  list.push({
    name: "__loadimage_preview__",
    label: "image",
    localized: "图像",
    type: "IMAGE",
    isConnection: false,
    preview: true,
    ...(fname
      ? {
          imageRef: {
            filename: fname,
            subfolder: "",
            /* SAFETY: 类型断言已复核 */
            type: "input" as const,
          },
        }
      : {}),
  });
}

/** 一个原始节点的全部输入条目（①–④ 的装配）。 */
export async function entriesForNode(args: {
  ensureWidgetOrderTable: () => Promise<Record<string, Array<string>>>;
  multilineForClassField: (
    classType: string | undefined,
    field: string,
  ) => Promise<boolean | undefined>;
  rn: RawNode;
  subgraphAuthorLabels: Record<string, Record<string, string>>;
}): Promise<Array<RawInputEntry>> {
  const { ensureWidgetOrderTable, multilineForClassField, rn, subgraphAuthorLabels } = args;
  const shape: NodeWidgetShape = {
    inputs: rn.inputs ?? [],
    widgets: Array.isArray(rn.widgets_values) ? rn.widgets_values : [],
  };
  const rnClassType = typeof rn.type === "string" ? rn.type : "";
  const legacy = legacyWidgetValuesByName(shape);
  const { byOrder, seedModes, valueByName } = await widgetValuesByName(
    shape,
    rnClassType,
    legacy,
    ensureWidgetOrderTable,
  );
  const usedWidgetNames = new Set<string>();
  const list: Array<RawInputEntry> = [];
  for (const inp of shape.inputs) {
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const entry = await entryForInput(inp, {
      byOrder,
      ensureWidgetOrderTable,
      legacyByName: legacy.byName,
      multilineForClassField,
      rn,
      rnClassType,
      seedModes,
      subgraphAuthorLabels,
      usedWidgetNames,
      valueByName,
    });
    if (entry) {
      list.push(entry);
    }
  }
  if (byOrder && !LOAD_IMAGE_NODE_TYPES.has(rnClassType)) {
    await appendOrderedWidgetRows(list, {
      byOrder,
      multilineForClassField,
      rnClassType,
      seedModes,
      usedWidgetNames,
    });
  }
  pushLoadImagePreview(list, rn);
  return list;
}
