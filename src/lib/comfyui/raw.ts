/**
 * ComfyUI 工作流「原始 / 控件顺序」兼容层
 *
 * 本应用只接受 **ComfyUI 的原始工作流格式**（工作流 / RAW / UI 格式，
 * `{ last_node_id, last_link_id, nodes: [...], links: [...] }`）—— ComfyUI 前端
 * 保存在磁盘的那种，带节点坐标，控件值按数组存（`widgets_values`）。
 * 库里的 `rawJson` 列就是它，执行时交给 comfy-cli（它按节点类定义做权威的
 * UI→API 转换）。API 格式不是可导入的形态。
 *
 * 本模块**只回答两个问题**：
 *   - {@link extractPositions}  RAW 的节点坐标在哪；
 *   - RAW 节点的控件**叫什么名字**（{@link pairWidgetValues} /
 *     {@link fetchWidgetOrderTable} 与 {@link mapWidgetValuesByOrder}）——
 *     画布要把 `widgets_values` 的下标还原成可读的参数名。
 *
 * 本模块**不做**任何「raw → API 图」的转换：
 *   - 入库就是原件逐字落 `rawJson`；
 *   - 执行由 comfy-cli 做权威转换（按节点类定义）；
 *   - 画布视图需要的派生在 `raw-view-graph.ts`，提交前的图收拾在
 *     `execution-graph.ts` 里。
 *   「导入时把 raw 转成 API 图存库」已被证明有害（ISSUE #632）：无 ComfyUI
 *   可达时按类名猜控件顺序，猜错就是一份能打开、跑起来结果不对的图。
 */

/* 拆件（#6471）后本文件是**入口**：形状契约与 /object_info 两级缓存各自成模块，
 * 这里原样转出，调用方的 `~/lib/comfyui/raw` 路径与出口名零改动。本地用到的名字
 * 仍要显式 import —— `export *` 只转出不入作用域。 */
import type { RawNode, RawNodeInput, RawWorkflow } from "./raw-shapes";
import {
  fetchObjectInfo,
  fetchObjectInfoClasses,
  type ObjectInfoClassDef,
  type ObjectInfoInputSpec,
} from "./raw-object-info";
import { fromComfySeedMode } from "~/lib/workflow/seed-mode";

export * from "./raw-shapes";
export * from "./raw-object-info";

/* ──────────────────────────────────────────────────────────────────────
 * 从原始格式抽取节点坐标 (用于编辑器初始布局)
 * ────────────────────────────────────────────────────────────────────── */

export function extractPositions(raw: RawWorkflow): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  if (!Array.isArray(raw.nodes)) {
    return out;
  }
  for (const n of raw.nodes) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部 JSON：nodes[] 里可能有 null 元素
    if (n && Array.isArray(n.pos) && n.pos.length >= 2) {
      const id = String(n.id);
      out[id] = [Number(n.pos[0]) || 0, Number(n.pos[1]) || 0];
    }
  }
  /* 第 3 类：子图 wrapper 的内部节点（rawJson.definitions.subgraphs[uid].nodes）
   * 不在顶层的 nodes[] 里 —— 但 wrapper 展开之后它们是 detail.nodes /
   * detail.graph 的一部分（服务端把它们拼在 `<wrapperId>:<internalId>` 键下）。
   * 没有这个循环，展开的 wrapper 会以「零个已保存坐标」渲染，
   * 客户端即使在 RAW 视图里也会回落到 Kahn 自动布局 —— 那永远不像 ComfyUI 的样子。
   * 内部节点的 `pos` **本来就是**绝对画布坐标（LiteGraph 对顶层节点与子图节点
   * 存的都是绝对位置），所以**不能**再往上加 wrapper.pos。 */
  //
  /* 第 3 类的查表修正：`definitions.subgraphs` 的键是数字下标 "0"、"1"…，
   * **不是** wrapper 的 UUID。wrapper 的 UUID 藏在每个子图定义里的 `sub.id`。
   * 因此必须遍历所有条目，按 `sub.id === wrapper.type` 去匹配
   *（在 ComfyUI 的格式里，wrapper 的 `type` 就是子图 UUID）。 */
  const subs = raw.definitions?.subgraphs;
  if (subs && typeof subs === "object") {
    for (const wrapper of raw.nodes) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 同上（外部 JSON 的 null 元素）
      if (!wrapper || typeof wrapper.type !== "string") {
        continue;
      }
      if (!Array.isArray(wrapper.pos)) {
        continue;
      }
      const wId = String(wrapper.id);
      let innerNodes: Array<RawNode> | undefined;
      for (const k of Object.keys(subs)) {
        const def = subs[k];
        if (def?.id === wrapper.type && Array.isArray(def.nodes)) {
          innerNodes = def.nodes;
          break;
        }
      }
      if (!innerNodes) {
        continue;
      }
      for (const inner of innerNodes) {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 同上（外部 JSON 的 null 元素）
        if (inner && Array.isArray(inner.pos) && inner.pos.length >= 2) {
          const iId = String(inner.id);
          out[`${wId}:${iId}`] = [Number(inner.pos[0]) || 0, Number(inner.pos[1]) || 0];
        }
      }
    }
  }
  return out;
}

/* ──────────────────────────────────────────────────────────────────────
 * 控件名顺序：把 RAW 的 widgets_values 下标还原成可读参数名
 *
 * 只服务**画布展示**：ComfyUI 默认不把未「转成输入」的控件写进 raw 节点
 * `inputs[]`，于是 CLIPTextEncode 的提示词、各类 Loader 的模型名在下标直读时
 * 整段错位/丢失。这里按节点类定义拿到权威顺序，拿不到就退回内置表。
 * 不参与任何格式转换（见文件头）。
 * ────────────────────────────────────────────────────────────────────── */
/* 解析某节点类的控件顺序 —— 即「值是标量的那些输入」按声明顺序排列。
 * 控件就是类型属于 INT / FLOAT / STRING / BOOLEAN / COMBO 的输入。
 * 连接类型（MODEL、LATENT、IMAGE、CONDITIONING、CLIP …）排除在外，
 * 因为它们来自 `links`，而不是 `widgets_values`。 */
const CONNECTION_TYPE_RE =
  /^(?:MODEL|LATENT|IMAGE|IMAGE_TENSOR|MASK|CONDITIONING|CLIP|CLIP_VISION|CLIP_VISION_OUTPUT|VAE|MODEL_PATCH|GLIGEN|UPSCALE_MODEL|STYLE_MODEL|CONTROL_NET|SIGMAS|NOISE|SAMPLER|MASKED_IMAGE|IMAGE_3D|MESH|VOXEL|MESH_HOLDER|LATENT_3D|LOAD_3D|LATENT_4D|AUDIO|VIDEO|INT_ARRAY|FLOAT_ARRAY|STRING_ARRAY|TRANSFORMERS_MODEL_TENSOR|MT5|MT5_MODEL|CLIP_MODEL|UNET|UNET_TIMESTEP_EMBEDDING)$/i;

/**
 * ComfyUI 前端会在 seed 类 INT 控件后面**自动插入**一个 `control_after_generate`
 * 伪控件（fixed / increment / decrement / randomize），它同样会被序列化进
 * `widgets_values`。不补上这一格，后面所有 widget 都会整体错位一位。
 * 用哨兵名占位，读取点按名字跳过（ComfyUI 的 INPUT_TYPES 里并没有它）。
 */
const CONTROL_SENTINEL = "__control_after_generate__";
const SEED_WIDGET_NAMES = new Set(["seed", "noise_seed"]);

function hasControlAfterGenerate(
  name: string,
  type: string,
  options: Record<string, unknown>,
): boolean {
  if (type !== "INT") {
    return false;
  }
  return SEED_WIDGET_NAMES.has(name) || options["control_after_generate"] === true;
}

/**
 * 把节点的 raw `inputs[]`（每项带 `widget: {name}`，且可能带 `type`）与
 * `widgets_values[]` 按名字配对，按长度自适应跳过 ComfyUI 在 seed 类 INT
 * 控件后可能插入的 `control_after_generate` 哨兵槽。
 *
 * 哨兵被序列化时紧跟在 seed 值之后，`widgets_values` 比 widget 输入列表多
 * 一格——朴素的下标配对（input i → widgets_values[i]）会让 seed 之后的每个
 * 控件整体错位一位。但哨兵**不是必然存在**：老版本前端不写它；子图封装节点
 * 只暴露 seed、不暴露其随机化控制时也不保留它（那时 seed 后的槽属于下一个
 * 真控件）。所以这里复刻 `resolveWidgetOrder` 的哨兵插入逻辑后，再按
 * `widgets_values` 的长度判定实际用哪份顺序（与 `mapWidgetValuesByOrder` /
 * `hasSeedControlSlot` 同口径），使下标与磁盘上的顺序严格对齐。
 *
 * 返回 `widgetName → value` 映射；供画布展示用的 raw_inputs 配对（父子图
 * 两个 route 共用），避免重复实现导致再次错位。
 */
export function pairWidgetValues(
  inputs: Array<RawNodeInput>,
  widgetsValues: Array<unknown>,
): Record<string, unknown> {
  // 规范 widget 顺序：按 raw inputs[] 顺序收集 widget 名，并在每个
  // seed/noise_seed INT 控件后插入 CONTROL_SENTINEL（正是 ComfyUI 序列化
  // widgets_values 时的顺序）。
  const order: Array<string> = [];
  let sentinelCount = 0;
  for (const inp of inputs) {
    const wname = inp.widget?.name;
    if (typeof wname !== "string") {
      continue;
    }
    order.push(wname);
    if (SEED_WIDGET_NAMES.has(wname) && (inp.type === "INT" || inp.type === undefined)) {
      order.push(CONTROL_SENTINEL);
      sentinelCount += 1;
    }
  }
  // 长度按「无哨兵」对得上时退回无哨兵顺序；与两种顺序都对不上（自定义动态
  // 控件）时保持含哨兵假设，不引入新的错位。
  const bareOrder = sentinelCount > 0 ? order.filter((n) => n !== CONTROL_SENTINEL) : order;
  const effectiveOrder =
    widgetsValues.length === order.length
      ? order
      : widgetsValues.length === bareOrder.length
        ? bareOrder
        : order;
  const map: Record<string, unknown> = {};
  effectiveOrder.forEach((name, i) => {
    if (name === CONTROL_SENTINEL) {
      return;
    }
    if (i < widgetsValues.length) {
      map[name] = widgetsValues[i];
    }
  });
  return map;
}

/* 拿不到 /object_info 时，给常见节点类用的控件映射兜底表。
 * 这里的顺序只按「控件输入」的显示顺序排（不含连接），
 * 与 `widgets_values` 在磁盘上的序列化顺序一致。 */
const FALLBACK_WIDGETS: Record<string, Array<string>> = {
  KSampler: ["seed", CONTROL_SENTINEL, "steps", "cfg", "sampler_name", "scheduler", "denoise"],
  KSamplerAdvanced: [
    "add_noise",
    "noise_seed",
    CONTROL_SENTINEL,
    "steps",
    "cfg",
    "sampler_name",
    "scheduler",
    "start_at_step",
    "end_at_step",
    "return_with_leftover_noise",
  ],
  CLIPTextEncode: ["text"],
  CheckpointLoaderSimple: ["ckpt_name"],
  LoraLoader: ["lora_name", "strength_model", "strength_clip"],
  LoraLoaderModelOnly: ["lora_name", "strength_model"],
  EmptyLatentImage: ["width", "height", "batch_size"],
  EmptySD3LatentImage: ["width", "height", "batch_size"],
  VAEEncode: [],
  VAEDecode: [],
  SaveImage: ["filename_prefix"],
  SaveImageAdvanced: ["filename_prefix", "output_type"],
  PreviewImage: [],
  LoadImage: ["image"],
  ImageScale: ["width", "height", "upscale_method", "crop"],
  ImageScaleBy: ["scale_by", "upscale_method"],
  VAELoader: ["vae_name"],
  CLIPSetLastLayer: ["stop_at_clip_layer"],
  CLIPVisionLoader: ["clip_name"],
  DualCLIPLoader: ["clip_name1", "clip_name2", "type", "device"],
  UNETLoader: ["unet_name", "weight_dtype"],
  ControlNetLoader: ["control_net_name"],
  UpscaleModelLoader: ["upscale_model_name"],
};

/** 画布 raw_inputs 配对用的「classType → 控件名顺序表」。
 *
 *  object_info 可达时逐类解析，否则退回内置的 `FALLBACK_WIDGETS`。
 *  表中每一项对应 `widgets_values` 的一个下标（含 control_after_generate
 *  哨兵槽）。
 *
 *  画布之前只按 raw 节点 `inputs[]` 里的 `widget` 标记配对控件值，
 *  而 ComfyUI **默认不会把未「转成输入」的控件写进 inputs[]** —— 于是
 *  CLIPTextEncode 的提示词、各类 Loader 的模型名整段丢失，节点上一个参数都不显示。 */
export async function fetchWidgetOrderTable(
  classTypes?: ReadonlyArray<string>,
): Promise<Record<string, Array<string>>> {
  /* 给了类名集合就按类拉取（ISSUE #5641），只请求工作流实际用到的 class；
   * 没给则保持旧的全量入口（其它调用点与既有测试不破）。 */
  const info =
    classTypes === undefined ? await fetchObjectInfo() : await fetchObjectInfoClasses(classTypes);
  const table: Record<string, Array<string>> = {};
  if (info) {
    for (const [clsName, def] of Object.entries(info)) {
      table[clsName] = resolveWidgetOrder(def);
    }
  } else {
    for (const [clsName, list] of Object.entries(FALLBACK_WIDGETS)) {
      table[clsName] = list;
    }
  }
  return table;
}

/** 把一整个 `widgets_values` 按类定义的控件顺序还原成「控件名 → 值」列表。
 *
 *  老版本 ComfyUI 前端不写 control_after_generate，故长度对不上时自动退到
 *  「无哨兵」顺序。
 *
 *  顺序未知 / 长度仍对不上（自定义节点动态控件）→ 返回 null，调用方退回
 *  旧的游标配对，保证不引入新的错位。 */
export function mapWidgetValuesByOrder(
  widgetOrder: Array<string> | undefined,
  widgetsValues: Array<unknown>,
): Array<{ name: string; value: unknown }> | null {
  if (!widgetOrder || widgetOrder.length === 0 || widgetsValues.length === 0) {
    return null;
  }
  const bare = widgetOrder.filter((name) => name !== CONTROL_SENTINEL);
  const names =
    widgetsValues.length === widgetOrder.length
      ? widgetOrder
      : widgetsValues.length === bare.length
        ? bare
        : null;
  if (!names) {
    return null;
  }
  const out: Array<{ name: string; value: unknown }> = [];
  names.forEach((name, index) => {
    if (name === CONTROL_SENTINEL) {
      return;
    }
    out.push({ name, value: widgetsValues[index] });
  });
  return out;
}

/** 按控件顺序表从 `widgets_values` 里抽出 seed 类控件后的 `control_after_generate`
 *  哨兵值，折算成前端四态（fixed / increment / decrement / random）。
 *  只有 `widgets_values` 的长度包含哨兵槽时才可能有值；老版本前端没写哨兵时
 *  返回空表（不猜测、不虚构默认行为）。 */
export function mapSeedModesByOrder(
  widgetOrder: Array<string> | undefined,
  widgetsValues: Array<unknown>,
): Map<string, string> {
  const modes = new Map<string, string>();
  if (
    !widgetOrder ||
    widgetOrder.length === 0 ||
    widgetsValues.length !== widgetOrder.length ||
    !widgetOrder.includes(CONTROL_SENTINEL)
  ) {
    return modes;
  }
  for (const [index, name] of widgetOrder.entries()) {
    if (name !== CONTROL_SENTINEL) {
      continue;
    }
    const owner = widgetOrder[index - 1];
    if (owner === undefined || owner === CONTROL_SENTINEL) {
      continue;
    }
    const mode = fromComfySeedMode(widgetsValues[index]);
    if (mode !== undefined) {
      modes.set(owner, mode);
    }
  }
  return modes;
}

/** 把 /object_info 的输入定义规范化为 { type, options }。 */
function readInputSpec(spec: ObjectInfoInputSpec | undefined): {
  options: Record<string, unknown>;
  type: string | null;
} {
  if (Array.isArray(spec)) {
    const head = spec[0];
    const options: Record<string, unknown> = spec[1] ?? {};
    // COMBO：候选值以数组形式直接放在首项
    if (Array.isArray(head)) {
      return { type: "COMBO", options };
    }
    return { type: typeof head === "string" ? head : null, options };
  }
  if (spec && typeof spec === "object") {
    const type = spec["type"];

    if (Array.isArray(type)) {
      return { type: "COMBO", options: spec };
    }

    if (typeof type === "string") {
      return { type, options: spec };
    }
  }

  return { type: null, options: {} };
}

function resolveWidgetOrder(cls: ObjectInfoClassDef | undefined): Array<string> {
  if (!cls) {
    return [];
  }
  const reqOrder = cls.input_order?.required ?? [];
  const optOrder = cls.input_order?.optional ?? [];
  const req = cls.input?.required ?? {};
  const opt = cls.input?.optional ?? {};
  const out: Array<string> = [];
  const push = (name: string, defs: Record<string, ObjectInfoInputSpec>) => {
    const spec = defs[name];
    if (!spec) {
      return;
    }
    const { type, options } = readInputSpec(spec);
    if (type === null || type === "") {
      return;
    }
    // 连接类型的值来自 links，不在 widgets_values 里。
    if (CONNECTION_TYPE_RE.test(type)) {
      return;
    }
    // forceInput 的标量输入被渲染成插槽，同样不占 widgets_values 的位置。
    if (options["forceInput"] === true) {
      return;
    }
    out.push(name);
    if (hasControlAfterGenerate(name, type, options)) {
      out.push(CONTROL_SENTINEL);
    }
  };
  // widgets_values = required 全部 widget + optional 全部 widget 按顺序扁平化，
  // 只取 required 会从第一个 optional 起错位（VHS_VideoCombine / SaveAnimatedWEBP / KJNodes）。
  for (const k of reqOrder) {
    push(k, req);
  }
  for (const k of optOrder) {
    push(k, opt);
  }
  return out;
}
