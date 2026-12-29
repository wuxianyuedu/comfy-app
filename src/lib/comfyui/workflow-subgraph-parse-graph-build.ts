/**
 * 子图 API 图构建（`workflow-subgraph-parse` 的拆分件）。
 *
 * 本件装 `buildSubgraphGraph`（子图侧最大的那个函数）与它私有依赖的
 * `LOAD_IMAGE_NODE_TYPES` 常量、`SubgraphGraphResult` 结果形状，以及为了守住
 * `max-depth` 抽出来的四个小步骤：`collectProxyAuthorLabels`（暴露口 → 作者名）、
 * `foldInputLink`（一条入边的落点）、`collectRawOutputs`（输出元数据）、
 * `loadImagePreviewEntry`（LoadImage 的合成缩略图条目）。
 *
 * 边界事实（哨兵边 / 槽位表）在 `workflow-subgraph-parse-graph.ts`，本件只读它。
 */

import {
  asRecord,
  pairWidgetValues,
  type ApiWorkflowNode,
  type RawNode,
  type RawSubgraphDef,
} from "~/lib/comfyui/raw";
import { inferIsMultiline } from "~/lib/comfyui/types";
import type {
  DetailNodeView,
  RawInputEntry,
  RawNodeMeta,
  RawOutputEntry,
} from "~/lib/comfyui/workflow-detail-raw";
import { parseSubgraphSlots, type SubgraphLinkEntry } from "./workflow-subgraph-parse-graph";

/* ComfyUI 官方节点元数据的 wire 键（带下划线）。写侧用它，读侧走 `titleByNode`。 */
const META_KEY = "_meta";

const LOAD_IMAGE_NODE_TYPES = new Set([
  "LoadImage",
  "LoadImageMasked",
  "ComfyUI LoadImage",
  "ComfyUI-LoadImage",
  "Load Image",
  "ImageLoader",
  "ComfyUI-ImageLoader",
]);

/** 按节点归拢「被哨兵边实际关联的槽位」——**这是下标口径的唯一权威事实**。
 *
 *  ComfyUI 在不同导出路径上给出的「槽位」下标口径并不一致：有的写它在内层节点
 *  `inputs[]` 里的下标，有的写**控件序号**（把 `model`/`negative` 这类纯连接口排除
 *  在外，`target_slot` 于是会超出 `inputs[]` 的长度）。边界连线的 handle id 必须落在
 *  **真的挂载了 Handle 的那一行**上，否则 React Flow 找不到锚点、整条边被丢弃并打
 *  error#008 —— 用户看到的是「这个暴露口从来没连上」。
 *
 *  所以不猜口径，而是把「ComfyUI 实际关联的那个槽位」记下来交给
 *  `parseSubgraphSlots` 解析：`-10` 哨兵边的目标槽位就是内层消费节点的输入槽，
 *  槽位名与「哪一行真的有边」于是永远同源。 */

export type SubgraphGraphResult = {
  boundaryInputByNode: Record<string, { name: string; type: string; value: unknown }>;
  boundaryOutputByNode: Record<string, { name: string; type: string }>;
  connectsFromByNode: Record<string, string>;
  connectsToByNode: Record<string, string>;
  graph: Record<string, ApiWorkflowNode>;
  inputEndpointNodes: Set<string>;
  /** 每个节点的槽位名查找表（位置下标 → 槽位名），
   *  交给调用方拼 boundaryLinks。 */
  inputNameByNodeSlot: Record<string, Array<string>>;
  nodes: Array<DetailNodeView>;
  outputEndpointNodes: Set<string>;
  outputNameByNodeSlot: Record<string, Array<string>>;
  /** 子图暴露口 → 作者写在**外层 wrapper** 上的业务名（`label`）。
   *
   *  勾选点落在外层封装卡片上时，落库的 `name` 是 wrapper 本层的槽位名；
   *  ComfyUI 在某些路径上把 `properties.proxyWidgets` 隔离掉
   *  （`proxyWidgetErrorQuarantine`），顶层富化于是查不到内部「真实的作者名」，
   *  只剩 ComfyUI 通用翻译（`seed` → `localized: "随机种"`）——作者写的
   *  `Seed` 就丢在这一层（ISSUE #349：切成随机值/固定值后名字退回 `value_1`）。
   *  内层视图的 wrapper 边界记录（`-10` 边的源节点）与本层槽位名一对就能
   *  把作者名捞回来，作为「按 alias 回退取名」的来源下发给顶层富化。
   *
   *  **键是 `节点id::槽位名`，不是裸槽位名**：一个子图里多个同类节点共享
   *  同一个内部槽位名（四个 `PrimitiveInt` 的入参都叫 `value`），只按槽位名
   *  记账会被后写的暴露口覆盖 —— 于是 `Seed` 节点显示成最后一个 `FPS` 的口名
   *  （ISSUE #394）。 */
  proxyAuthorLabels: Record<string, string>;
  rawInputsById: Record<string, Array<RawInputEntry>>;
  rawNodeMeta: Array<RawNodeMeta>;
  rawOutputsById: Record<string, Array<RawOutputEntry>>;
  sizeById: Record<string, [number, number]>;
};

/** 子图暴露口 → 作者名（见 `SubgraphGraphResult.proxyAuthorLabels` 的说明）。
 *
 *  wrapper 的暴露口在内层表现为「源为 -10 哨兵的入边」，边本身登记着作者写在
 *  外层卡片的 `label`（`sub.inputs[].label`），源端槽位名就是 wrapper 本层的槽位名
 *  （`value_1`）。两者一对，就能在 proxyWidgets 缺失时仍把作者名（`Seed`）
 *  交回上层富化 —— 一个子图里多个同类节点共享同一个内部槽位名，所以键是
 *  `节点id::槽位名` 而不是裸槽位名（ISSUE #394）。 */
function collectProxyAuthorLabels(
  sub: RawSubgraphDef,
  linkById: Record<number, SubgraphLinkEntry>,
  inputNameByNodeSlot: Record<string, Array<string>>,
): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const pinRaw of Array.isArray(sub.inputs) ? sub.inputs : []) {
    const pin = asRecord(pinRaw);
    if (!pin) {
      continue;
    }
    const authorLabel = typeof pin["label"] === "string" ? pin["label"].trim() : "";
    if (!authorLabel) {
      continue;
    }
    const linkIds = Array.isArray(pin["linkIds"])
      ? pin["linkIds"]
      : Array.isArray(pin["links"])
        ? pin["links"]
        : pin["link"] === undefined
          ? []
          : [pin["link"]];
    for (const lid of linkIds) {
      const lk = linkById[Number(lid)];
      /* 只在「源端是外层 wrapper 的哨兵边」上回收作者名。 */
      if (lk?.src !== "-10") {
        continue;
      }
      const slotNames: Array<string> | undefined = inputNameByNodeSlot[lk.targetId];
      const slotName = slotNames?.[lk.targetSlot];
      if (slotName !== undefined && slotName !== "") {
        labels[`${lk.targetId}::${slotName}`] = authorLabel;
      }
    }
  }
  return labels;
}

/* 入边落点的可变上下文 —— `foldInputLink` 一次只处理一条入边，但要知道
 * 本次构建的连线表与几本账（端点集合 / 边界端口 / 连接来源）。 */
type InputLinkContext = {
  boundaryInputByNode: Record<string, { name: string; type: string; value: unknown }>;
  connectsFromByNode: Record<string, string>;
  inputEndpointNodes: Set<string>;
  inputMap: Record<string, unknown>;
  linkById: Record<number, SubgraphLinkEntry>;
  nodeId: string;
  rawInputs: Array<RawInputEntry>;
};

/* 输出侧的同一套可变上下文。 */
type OutputLinkContext = {
  boundaryOutputByNode: Record<string, { name: string; type: string }>;
  connectsToByNode: Record<string, string>;
  linkById: Record<number, SubgraphLinkEntry>;
  nodeId: string;
  outputEndpointNodes: Set<string>;
};

/** 一条入边的落点：内部连线写进 API `inputs`（`[src, slot]`）、边界连线只标
 *  `isBoundary` 并回落 widget 值、其余记成 `connects_from`。
 *
 *  抽成函数只为守住 `max-depth`：这一段是「连线表 → 三个落点」的分派，嵌在
 *  节点循环 × 输入循环里就是四层块，再往里一层就超了。 */
function foldInputLink(
  ctx: InputLinkContext,
  input: { link: unknown; name: string; type: unknown },
  widgetValue: unknown,
): void {
  const isConn = input.link !== null && input.link !== undefined;
  if (!isConn) {
    /* 没有连线：widget 值直接进 API `inputs`。 */
    if (widgetValue !== undefined) {
      ctx.inputMap[input.name] = widgetValue;
    }
    return;
  }
  const lk = ctx.linkById[Number(input.link)];
  if (lk !== undefined && lk.src !== "-10" && lk.src !== "-20") {
    ctx.inputMap[input.name] = [lk.src, lk.slot];
    return;
  }
  const src = lk?.src;
  if (src === "-10" || src === "-20") {
    /* 边界连线（子图暴露的输入/输出）—— 若该槽位同时声明了 widget，
     *  回落到 widget 值。CLIPTextEncode 的 `text` 就是这种情况：
     *  原始 JSON 里它既是 widget，又有 `link` 指向边界哨兵；
     *  我们要的是 widget 的默认值（真正的提示词文本），
     *  而不是一个连接元组。 */
    const last = ctx.rawInputs.at(-1);
    if (last !== undefined) {
      last.isBoundary = true;
    }
    /* 把这个节点标成 INPUT 端点：源是哨兵 `-10` 意味着值来自父级
     *  封装节点，因此本节点是 INPUTS 侧的边界消费方。
     *  输入上出现输出哨兵 `-20` 在实践中很少，但它既然落进了
     *  「边界连线」分支，就同样归为 "input"。
     *
     *  边界端口细节给画布渲染紧凑的 wfIoPort 标签用；每个节点只记**第一个**
     *  边界输入（绝大多数端点就一个）。 */
    if (src === "-10") {
      ctx.inputEndpointNodes.add(ctx.nodeId);
      ctx.boundaryInputByNode[ctx.nodeId] ??= {
        name: input.name,
        type: typeof input.type === "string" ? input.type : "*",
        value: widgetValue,
      };
    }
    if (widgetValue !== undefined) {
      ctx.inputMap[input.name] = widgetValue;
    }
    return;
  }
  /* 非哨兵的输入连线（含连线表里查不到的那一枚）—— 把源中间节点 id 记进
   *  `connects_from`（OUTPUT 端点定位助手要用）。只保留**第一个**非哨兵源，
   *  定位结果才确定。空串也视为未设置。 */
  if (
    ctx.connectsFromByNode[ctx.nodeId] === undefined ||
    ctx.connectsFromByNode[ctx.nodeId] === ""
  ) {
    ctx.connectsFromByNode[ctx.nodeId] = src ?? "";
  }
}

/** 一个输出的连线扫描：指向哨兵 `-20` 的是边界输出（顺带记下端口细节），
 *  其余把第一个目标记成 `connects_to`。返回「本输出是否边界输出」。 */
function foldOutputLinks(
  ctx: OutputLinkContext,
  output: { links: unknown; name: string; type: unknown },
): boolean {
  if (!Array.isArray(output.links)) {
    return false;
  }
  for (const lnkId of output.links) {
    const target = ctx.linkById[Number(lnkId)]?.targetId;
    if (target === "-20") {
      ctx.outputEndpointNodes.add(ctx.nodeId);
      /* 只记第一个指向 -20 的输出。 */
      ctx.boundaryOutputByNode[ctx.nodeId] ??= {
        name: output.name,
        type: typeof output.type === "string" ? output.type : "*",
      };
      return true;
    }
    /* 非哨兵目标 → 把第一个记成 `connects_to`（INPUT 端点定位助手要用）。 */
    if (
      target !== undefined &&
      target !== "" &&
      target !== "-10" &&
      target !== "-20" &&
      (ctx.connectsToByNode[ctx.nodeId] === undefined || ctx.connectsToByNode[ctx.nodeId] === "")
    ) {
      ctx.connectsToByNode[ctx.nodeId] = target;
    }
  }
  return false;
}

/** 一个节点的输出元数据（`rawOutputs`）。 */
function collectRawOutputs(rn: RawNode, ctx: OutputLinkContext): Array<RawOutputEntry> {
  const rawOutputs: Array<RawOutputEntry> = [];
  if (!Array.isArray(rn.outputs)) {
    return rawOutputs;
  }
  for (const o of rn.outputs) {
    if (typeof o.name !== "string") {
      continue;
    }
    const isBoundaryOut = foldOutputLinks(ctx, { links: o.links, name: o.name, type: o.type });
    rawOutputs.push({
      name: o.name,
      localized: typeof o.localized_name === "string" ? o.localized_name : undefined,
      type: typeof o.type === "string" ? o.type : "*",
      links: Array.isArray(o.links) ? o.links.map((n) => Number(n) || 0) : [],
      isBoundary: isBoundaryOut,
    });
  }
  return rawOutputs;
}

/** LoadImage 一族的合成条目（`preview: true`）—— 画布只在 LoadImage 节点**自身**
 *  上画缩略图（或「需要上传图片」占位），不往下游传播 `imageRef`：
 *  渲染未缩放 / 未编码的反向引用有误导性。没上传（`widgets_values[0]` 缺或空）
 *  也照样推一条，body 才能显示占位。 */
function loadImagePreviewEntry(rn: RawNode): RawInputEntry {
  const wv0 = Array.isArray(rn.widgets_values) ? rn.widgets_values[0] : undefined;
  const fname = typeof wv0 === "string" ? wv0.trim() : "";
  if (fname === "") {
    return {
      name: "__loadimage_preview__",
      label: "image",
      localized: "图像",
      type: "IMAGE",
      isConnection: false,
      isBoundary: false,
      preview: true,
    };
  }
  return {
    name: "__loadimage_preview__",
    label: "image",
    localized: "图像",
    type: "IMAGE",
    isConnection: false,
    isBoundary: false,
    preview: true,
    imageRef: { filename: fname, subfolder: "", type: "input" as const },
  };
}

/**
 * 逐个走内部节点，产出 API 风格的图条目与 `nodes` 数组
 * （画布把它当 ComfyGraphNode 的扁平清单消费）。边界端点节点会盖上
 * `is_input_endpoint` / `is_output_endpoint`，客户端据此画出
 * INPUTS / OUTPUTS 的 wfGroup 矩形，不必重走一遍连线表。
 * link table.
 */
export function buildSubgraphGraph(
  sub: RawSubgraphDef,
  linkById: Record<number, SubgraphLinkEntry>,
  /** 被哨兵边实际关联的输入槽位（`boundarySlotsByNode(…)` 的产物）——槽位表
   *  按它解析，边界 handle id 才会落在真的挂载了 Handle 的那一行上。 */
  boundarySlotsByNodeId?: Record<string, Array<number>>,
): SubgraphGraphResult {
  const innerNodes: Array<RawNode> = Array.isArray(sub.nodes) ? sub.nodes : [];
  const graph: Record<string, ApiWorkflowNode> = {};
  const rawInputsById: Record<string, Array<RawInputEntry>> = {};

  const rawOutputsById: Record<string, Array<RawOutputEntry>> = {};
  /* 每个内部节点的 ComfyUI 精确外框尺寸（[w, h]）—— 透传出去，让内层画布的
   *  节点与导入配置里的尺寸一致。取自原始内部节点 JSON（sub.nodes）：
   *  下面那张合成 `graph` 表只保留 class_type 与 inputs。 */
  const sizeById: Record<string, [number, number]> = {};
  const rawNodeMeta: Array<RawNodeMeta> = [];
  /* 边界节点 id 收集器 —— 在走节点与连线的同一趟里填好，
   *  客户端便能直接标出「这个节点在子图的输入/输出边界上」，不必重扫连线。
   *  节点的某个输入由哨兵 `-10` 源馈入，它就是 INPUT 端点
   *  （子图暴露的输入 → 内部消费方）；同理，输出指向哨兵 `-20` 目标的是
   *  OUTPUT 端点（内部产出方 → 子图暴露的输出）。
   *
   *  这两个集合为了诊断保留，但客户端**不再依赖它们**。
   *  边界 **pin** 自身（定义在 `sub.inputs` / `sub.outputs`）带自己的 id 与
   *  位置 —— 把它们经新的顶层 `boundaryPins` 字段下发，才是渲染内层画布
   *  IO 栏杆的正确做法。`boundaryInputByNode` / `boundaryOutputByNode`
   *  同样保留，供历史的 `boundary_input` / `boundary_output` 调试字段用，
   *  客户端现在已经忽略它们。 */
  const inputEndpointNodes = new Set<string>();
  const outputEndpointNodes = new Set<string>();
  const boundaryInputByNode: Record<string, { name: string; type: string; value: unknown }> = {};
  const boundaryOutputByNode: Record<string, { name: string; type: string }> = {};
  const connectsToByNode: Record<string, string> = {};
  const connectsFromByNode: Record<string, string> = {};

  const { inputNameByNodeSlot, outputNameByNodeSlot } = parseSubgraphSlots(
    sub,
    boundarySlotsByNodeId,
  );

  /* 子图暴露口 → 作者名（见 SubgraphGraphResult.proxyAuthorLabels 的说明）。
   *  wrapper 的暴露口在内层表现为「源为 -10 哨兵的入边」，边本身登记着作者
   *  写在外层卡片的 `label`（`sub.inputs[].label`），源端槽位名就是 wrapper
   *  本层的槽位名（`value_1`）。两者一对，就能在 proxyWidgets 缺失时仍把作者
   *  名（`Seed`）交回上层富化。 */
  const proxyAuthorLabels = collectProxyAuthorLabels(sub, linkById, inputNameByNodeSlot);

  /* 节点作者名（`_meta.title`）在构建 `graph` 时顺手记下：读回时不必再碰那个
   *  带下划线的 wire 键（写侧用计算键，读侧走本地表）。 */
  const titleByNode: Record<string, string> = {};
  const inputCtx: InputLinkContext = {
    boundaryInputByNode,
    connectsFromByNode,
    inputEndpointNodes,
    inputMap: {},
    linkById,
    nodeId: "",
    rawInputs: [],
  };
  const outputCtx: OutputLinkContext = {
    boundaryOutputByNode,
    connectsToByNode,
    linkById,
    nodeId: "",
    outputEndpointNodes,
  };

  for (const rn of innerNodes) {
    if (!rn.id) {
      continue;
    }
    const nodeId = String(rn.id);
    const classType: string = rn.type ?? "?";
    /* 记下原始的 litegraph 外框尺寸，客户端才能按 ComfyUI 的精确尺寸
     *  画出这个节点（见上面 `sizeById` 的声明）。 */
    const rnSize = Array.isArray(rn.size) && rn.size.length >= 2 ? rn.size : undefined;
    if (rnSize) {
      sizeById[nodeId] = [Number(rnSize[0]) || 0, Number(rnSize[1]) || 0];
    }
    /* 每个输入的元数据。「内部」连线（源自子图内的另一个节点）与
     *  「边界」连线（源自输入哨兵节点 -10，值来自父级封装节点）分开标记。
     *  边界连线仍然记 isConnection（供 UI 打标签），但写 inputMap 时**跳过**，
     *  免得把值绑到一个哨兵源上。 */
    const rawInputs: Array<RawInputEntry> = [];
    const inputMap: Record<string, unknown> = {};
    inputCtx.nodeId = nodeId;
    inputCtx.rawInputs = rawInputs;
    inputCtx.inputMap = inputMap;
    if (Array.isArray(rn.inputs)) {
      const rnWidgets = Array.isArray(rn.widgets_values) ? rn.widgets_values : [];
      /* 哨兵感知的配对：ComfyUI 会在 seed 型 INT widget 之后往
       *  `widgets_values` 里插一个 `control_after_generate` 槽位，
       *  按位置硬对会把后面每个 widget 都错位一格。这里用共享助手
       *  （与 `resolveWidgetOrder` 同口径）做「widget 名 → 值」的映射 ——
       *  内部节点的 widget（KSampler 的 seed/steps/cfg/sampler/scheduler/
       *  denoise、CLIPTextEncode 的提示词等）才会显示真实值，
       *  而不是空白行或错位行。 */
      const wvMap = pairWidgetValues(rn.inputs, rnWidgets);
      for (const inp of rn.inputs) {
        if (typeof inp.name !== "string") {
          continue;
        }
        const isConn = inp.link !== null && inp.link !== undefined;
        const widgetName =
          inp.widget && typeof inp.widget.name === "string" ? inp.widget.name : undefined;
        const widgetValue =
          widgetName !== undefined && widgetName !== "" ? wvMap[widgetName] : undefined;
        const entry: RawInputEntry = {
          name: inp.name,
          label: typeof inp.label === "string" ? inp.label : undefined,
          localized: typeof inp.localized_name === "string" ? inp.localized_name : undefined,
          type: typeof inp.type === "string" ? inp.type : isConn ? "*" : "STRING",
          /* 把边界连线（origin_id = -10/-20）标成 "isBoundary"，
           *  画布便能渲染成「封装节点暴露出来的输入」（它仍是一条连接，
           *  但子图内部没有真实的源节点）。 */
          isConnection: isConn,
          isBoundary: false, // set later if needed
        };
        if (widgetName !== undefined && widgetName !== "") {
          entry.widget = { name: widgetName };
        }
        if (widgetValue !== undefined) {
          entry.widgetValue = widgetValue;
        }
        /* 与父级路由保持一致：给助手标出的 STRING 输入盖 `multiline`，
         *  免得很短的提示词输入被降级成单行芯片。
         *
         *
         *  这里是**同步**构建，读不到 object_info 的 `{"multiline": true}`
         *  声明（声明只能异步查）—— 因此只盖「值很长」那条数据判据，
         *  声明由调用方 `buildSubgraphDetail` 在构建之后补盖一次。
         *
         *  另外：不再向下游传播 IMAGE 输入的 `imageRef`，理由与父级路由相同 ——
         *  下游的 IMAGE 消费方只会再显示一遍未缩放 / 未编码的上游图，
         *  有误导性。只有 LoadImage 源节点带预览（在下面推的合成条目上）。 */
        if (
          typeof inp.type === "string" &&
          inp.type === "STRING" &&
          widgetValue !== undefined &&
          inferIsMultiline(undefined, widgetValue)
        ) {
          entry.multiline = true;
        }
        rawInputs.push(entry);
        foldInputLink(inputCtx, { link: inp.link, name: inp.name, type: inp.type }, widgetValue);
      }
    }

    /* 作者在 ComfyUI properties 里改过名的节点（`title` 字段）必须留到视图层：
     *  画布标题栏按 `friendlyNodeTitle(classType, title)` 取名，作者名优先于
     *  classType 的静态中文名（ISSUE #394：`PrimitiveInt` + `title: "Seed"`
     *  在子图内部一直显示成 "Primitive Int"）。这里与顶层路
     *  （workflow-detail / workflow-detail-raw）的取值链逐字一致。 */
    const rawTitle = typeof rn.title === "string" ? rn.title.trim() : "";
    graph[nodeId] = {
      class_type: classType,
      inputs: inputMap,
    };
    if (rawTitle !== "") {
      titleByNode[nodeId] = rawTitle;
      /* 官方 `_meta.title` 的 wire 键带下划线：用常量键写进去，读侧走本地表 ——
       *  两头都不落一个带下划线的标识符。 */
      Object.assign(graph[nodeId], { [META_KEY]: { title: rawTitle } });
    }

    /* 每个输出的元数据。 */
    outputCtx.nodeId = nodeId;
    const rawOutputs = collectRawOutputs(rn, outputCtx);

    if (rn.type !== "Note" && rn.type !== "MarkdownNote") {
      /* LoadImage 一族：合成一条 `preview: true` 的图像条目，把
       * canvas paints the uploaded thumbnail (or 「需要上传图片」 placeholder
       * （为空时也照样推一条）交给 LoadImage 节点**自身**。
       *  ComfyUI 就在那里显示缩略图，不在下游消费方 ——
       *  我们也不再向下游传播 imageRef：渲染未缩放 / 未编码的反向引用
       *  有误导性。
       *
       * LoadImage 一族**一律**推这条条目，与是否已加载图片无关。
       *  渲染器的 connEntries / widgetEntries 过滤器会检查专属的
       *  `preview: true` 标记，因此这条条目永远不会出现在端口行或
       *  widget 控件清单里 —— 只有 <WorkflowImagePreview> 消费它。 */
      if (
        LOAD_IMAGE_NODE_TYPES.has(classType) &&
        !rawInputs.some((rawInput) => rawInput.preview === true)
      ) {
        rawInputs.push(loadImagePreviewEntry(rn));
      }
      rawInputsById[nodeId] = rawInputs;
      rawOutputsById[nodeId] = rawOutputs;
      rawNodeMeta.push({
        id: nodeId,
        widgets_values: Array.isArray(rn.widgets_values) ? rn.widgets_values : [],
        outputs: rawOutputs,
        flags: rn.flags ?? {},
        mode: typeof rn.mode === "number" ? rn.mode : 0,
      });
    }
  }

  /* 构建 `nodes` 数组（画布把它当 ComfyGraphNode 的扁平清单消费）。
   *  同时给每个节点盖 `is_input_endpoint` / `is_output_endpoint`，
   *  客户端便能在这两簇外面画 INPUTS / OUTPUTS 的 wfGroup 矩形，
   *  不必重走一遍连线表。 */
  const nodes: Array<DetailNodeView> = Object.entries(graph).map(([nodeId, n]) => {
    // class_type / type 的回落与父级路由一致 —— 新的 ComfyUI 导出把类名放在
    // `class_type`，旧的与 rgthree-comfy 的导出只有 `type`。没有这道回落，
    // 子图封装节点会带着 classType="?" 与 `is_subgraph: false` 回来，
    // 内层画布就会把它们画成完整的 WorkflowNode，而不是紧凑的
    // WorkflowSubgraphNode 芯片。（上面构建 graph 条目时给的是字符串
    // class_type，因此这里一定有值。）
    const classType: string = n.class_type;
    const isUuidClass = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(classType);
    const isInEp = inputEndpointNodes.has(nodeId);
    const isOutEp = outputEndpointNodes.has(nodeId);
    return {
      id: nodeId,
      class_type: classType,
      title: titleByNode[nodeId] ?? (isUuidClass ? "" : classType),
      is_subgraph: isUuidClass,
      raw_inputs: rawInputsById[nodeId] ?? [],
      is_input_endpoint: isInEp,
      is_output_endpoint: isOutEp,
      /* 该内部节点的 ComfyUI 精确外框尺寸（[w, h]）。子图定义没带
       *  逐节点尺寸（少见）时为 undefined。 */
      size: sizeById[nodeId],
      /* 供 wfIoPort 渲染的边界端口细节（v3）。
       *  客户端把 IO 端点节点渲染成内层画布**左侧**（输入）/ **右侧**（输出）
       *  的紧凑纯标签项。没有这些字段，画布就显示不出端口名与默认值
       *  （例如 "noise_seed  41"）。 */
      boundary_input: isInEp ? (boundaryInputByNode[nodeId] ?? null) : null,
      boundary_output: isOutEp ? (boundaryOutputByNode[nodeId] ?? null) : null,
      /* 本端点在内部真正连到的第一个非哨兵中间节点 —— 客户端据此把 wfIoPort
       *  摆在它的目标/源中间节点旁边。纯透传端点（RandomNoise 那种）为
       *  undefined，此时回落到保存的位置。 */
      connects_to: connectsToByNode[nodeId] ?? null,
      connects_from: connectsFromByNode[nodeId] ?? null,
    };
  });

  return {
    graph,
    rawInputsById,
    rawOutputsById,
    rawNodeMeta,
    sizeById,
    nodes,
    inputEndpointNodes,
    outputEndpointNodes,
    boundaryInputByNode,
    boundaryOutputByNode,
    connectsToByNode,
    connectsFromByNode,
    /* 槽位名查找表与边界 IO 在同一趟里算好，拼结果时已经是终值。 */
    inputNameByNodeSlot,
    outputNameByNodeSlot,
    proxyAuthorLabels,
  };
}
