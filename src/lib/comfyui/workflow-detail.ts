/**
 * 工作流详情 / 子图详情的构建器。
 *
 * 原先散在两条 REST 路由里（GET src/app/api/workflows/[id]/route.ts 与
 * GET src/app/api/workflows/[id]/subgraph/route.ts），现收进共享 lib 函数，
 * 让 tRPC 路由能经 `workflow.detailFull` / `workflow.subgraph` 提供完全相同的
 * 派生形状。
 *
 * 缓存键沿用历史的命名空间（`wf:` / `sg:`），服务端**已有的缓存条目因此仍然有效**。
 *
 * 按格式分的重解析都抽到了同目录的兄弟模块里 ——
 * workflow-detail-combo.ts（COMBO 候选值）、workflow-detail-raw.ts
 * （RAW 的输入/输出/视图解析）、workflow-detail-io.ts（workflowIO 富化）、
 * workflow-subgraph-parse.ts（子图的连线/图/pin 解析）。
 * 本文件只留编排与缓存两层。
 */
import "server-only";
import fs from "node:fs";
import { TRPCError } from "@trpc/server";
import { workflowTemplateRepository } from "~/lib/core/repository";
import { getSettingsSync } from "~/lib/app-settings/app-settings.server";
import { reimportFromSource } from "~/lib/comfyui/importSource";
import {
  asRawWorkflow,
  asRecord,
  extractPositions,
  toStringValue,
  type ApiWorkflowNode,
} from "~/lib/comfyui/raw";
import { cacheJson, cacheDel, cacheDelPrefix, cachePeek } from "~/lib/server-cache";
import { isRecord } from "~/lib/is-record";
import { parseModesJson } from "~/lib/workflow/workflow-types";
import type { IOParamSlot } from "~/lib/workflow/workflow-io-types";
import { resolveEffectiveWorkflowIO } from "~/lib/workflow/workflow-io-effective";
import { parseWorkflowParamMap, type WorkflowParamMap } from "~/lib/workflow/workflow-param-map";
import { createObjectInfoResolvers } from "~/lib/comfyui/workflow-detail-combo";
import { inferIsMultiline } from "~/lib/comfyui/types";
import {
  buildRawInputs,
  buildRawNodeMeta,
  buildNodeTypeMap,
  buildInnerNodeInputs,
  buildRawView,
  collectGraphImageInputs,
  type DetailNodeView,
  type RawNodeMeta,
  type RawViewPacket,
  type WorkflowImageInputPort,
} from "~/lib/comfyui/workflow-detail-raw";
import { hasExecutableWorkflow, hasRawContent } from "~/lib/comfyui/execution-shape";
import { buildRawViewGraph } from "~/lib/comfyui/raw-view-graph";
import {
  enrichWorkflowIO,
  type WorkflowIOEntry,
  type WorkflowIORawEntry,
} from "~/lib/comfyui/workflow-detail-io";
import {
  parseSubgraphLinks,
  boundarySlotsByNode,
  reportDroppedBoundaryLinks,
  buildSubgraphGraph,
  parseSubgraphPins,
  buildBoundaryLinks,
  extractSubgraphAnnotations,
  type BoundaryLink,
  type BoundaryPin,
} from "~/lib/comfyui/workflow-subgraph-parse";

/** workflowIO 条目（enrichWorkflowIO 的返回形状 + 方向/种类收窄为判别联合）。
 *  `kind` 是 IO-edit 模式写入的三桶语义标记（param/widget/output），PATCH 原样
 *  落库、GET 原样回显；`direction` 由 `kind` 决定（output → output，其余 →
 *  input），在 JSON 序列化边界处按此判别联合收窄，与客户端
 *  `WorkflowDetail.workflowIO`（components/studio/workflow-types.ts 的
 *  `WorkflowIOParam`）保持 tRPC 推断兼容 —— 非法组合（output+param 等）在类型
 *  层面被排除。`kind` 的开放字符串取值（自定义种类）走 `WorkflowIOEntry` 透传，
 *  不进这条判别联合。 */
export type WorkflowDetailIOEntry = IOParamSlot & Omit<WorkflowIOEntry, "direction" | "kind">;

/** ComfyUI group frames 的下发形状（镜像客户端 WorkflowGroup，bypass 恒写入）。 */
export type WorkflowDetailGroup = {
  bounding: [number, number, number, number];
  bypass: boolean;
  color: string;
  id: string;
  title: string;
};

/** Note / MarkdownNote 注记的下发形状（镜像客户端 WorkflowNote）。 */
export type WorkflowDetailNote = {
  color: string;
  id: string;
  pos: [number, number];
  size: [number, number];
  text: string;
  title: string;
};

/** 详情转换所需的行类型（整行，含 `rawJson` / `positions` 两个大字段）。
 *  单独起名是为了让 `buildWorkflowDetailJson` 的参数可读——
 *  它只依赖这份行数据，不依赖调用方的其它上下文。 */
type WorkflowDetailTemplateRow = NonNullable<
  Awaited<ReturnType<typeof workflowTemplateRepository.findByIdForUser>>
>;

/** 历史的 `GET /api/workflows/:id`（及其子图变体）返回的形状 ——
 *  与客户端 components/studio/wf-types.ts 里的 `WorkflowDetail` 接口对应。
 *  有些字段只出现在子图变体上。
 *  subgraph variant. */
export type WorkflowDetailFull = {
  /** 该工作流可运行的全部模式码（从 JSON 字符串列解析）。
   *  子图变体不带这个字段。改名 `availableModes` 以与 `WorkflowIOParam.modeOverrides`
   *  （按模式码的覆盖层）区分 —— 两者同名 `modes` 是历史命名地雷。 */
  availableModes?: Array<string>;
  /** 子图变体：哨兵连线 ↔ pin/槽位 的配对。 */
  boundaryLinks?: Array<BoundaryLink>;
  /** 子图变体：边界 pin 实体。 */
  boundaryPins?: {
    inputs: Array<BoundaryPin>;
    outputs: Array<BoundaryPin>;
  };
  defaultMode?: string | null;
  format: string;
  graph: Record<string, ApiWorkflowNode>;
  groups: Array<WorkflowDetailGroup>;
  hasRaw?: boolean;
  id: string;
  /** 图里全部 IMAGE / MASK 连线输入口（含**未暴露**的张量口，#4405）——
   *  参考图装载「追加端口」的候选。30s 服务端缓存里的旧条目可能没有这个
   *  字段，消费方按空处理（候选回落已暴露的 workflowIO 图片口）。 */
  imageInputPorts?: Array<WorkflowImageInputPort>;
  name: string;
  nodes: Array<DetailNodeView>;
  notes: Array<WorkflowDetailNote>;
  /** `paramMap` JSON 列。形状的唯一出处是 `WorkflowParamMap` —— 这里声明成
   *  「一层 key → string」曾与运行时不符（库里是按模式归拢的三层结构），且没有
   *  任何消费点按它读（`buildWorkflowDetailJson` 此前靠 `as` 洗白）。 */
  paramMap: WorkflowParamMap;
  /** 子图变体：顶层工作流的 id。 */
  parentId?: string;
  positions: Record<string, [number, number]> | null;
  /** 导入时的原始 RAW（UI 格式）JSON。 */
  rawJson?: unknown;
  rawNodes: Array<RawNodeMeta>;
  /** 从 rawJson 重新推导出的 RAW 视图包（nodes / positions / graph）。 */
  rawView?: RawViewPacket | null;
  source?: "local" | "online";
  sourceMissing?: boolean;
  sourceOutdated?: boolean;
  sourcePath?: string | null;
  /** 子图变体：请求的子图 UUID。 */
  subgraphUid?: string;
  taskType: string;
  usable?: boolean;
  workflowIO: Record<string, WorkflowDetailIOEntry>;
};

/** 运行时校验一条序列化详情（缓存读回 / 自产 JSON 的边界）。 */
function isWorkflowDetailFull(value: unknown): value is WorkflowDetailFull {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.taskType === "string" &&
    typeof value.format === "string" &&
    isRecord(value.graph) &&
    Array.isArray(value.nodes) &&
    Array.isArray(value.groups) &&
    Array.isArray(value.notes) &&
    Array.isArray(value.rawNodes) &&
    (value.positions === null || isRecord(value.positions))
  );
}

/** 读回序列化详情；形状不可用（含 JSON 语法错误）返回 null。 */
function parseWorkflowDetailJson(json: string): WorkflowDetailFull | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  return isWorkflowDetailFull(parsed) ? parsed : null;
}

/** 读回**自产**的序列化详情：形状不可用说明内部序列化坏了，按 500 抛出。 */
function requireWorkflowDetailJson(json: string): WorkflowDetailFull {
  const detail = parseWorkflowDetailJson(json);
  if (detail === null) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "工作流详情序列化结果形状不可用",
    });
  }
  return detail;
}

/** 坐标元组守卫：至少 [x, y] 两个 number。 */
function isPositionTuple(v: unknown): v is [number, number] {
  return Array.isArray(v) && v.length >= 2 && typeof v[0] === "number" && typeof v[1] === "number";
}

/** `positions` DB 列（JSON）→ 坐标表；非对象回落 null，非法条目丢弃。 */
function parsePositionsColumn(value: unknown): Record<string, [number, number]> | null {
  const rec = asRecord(value);
  if (rec === null) {
    return null;
  }
  const out: Record<string, [number, number]> = {};
  for (const [key, pos] of Object.entries(rec)) {
    if (isPositionTuple(pos)) {
      out[key] = [pos[0], pos[1]];
    }
  }
  return out;
}

/** 把已读出的工作流行转换成下发给客户端的序列化 JSON。
 *
 *  这是 `buildWorkflowDetailFull` 里那段 278 行 `cacheJson` 闭包的正身：闭包体
 *  只被调用一次、又不返回值对象而是一段 JSON 字符串，所以「它做了什么」在调用点
 *  看不出来，缩进还与外层脱节（ISSUE #570 第 4 项）。抽成具名函数后语义与调用点
 *  分开、可单独 profile，`cacheJson` 在那头只做缓存包裹。
 *
 *  `sourcePath` / `sourceChanged` / `sourceMissing` 由调用方（re-import 判定）
 *  算好后传入 —— 本函数只管转换，不碰磁盘。 */
async function buildWorkflowDetailJson(input: {
  /** 工作流实际涉及的节点类（ISSUE #5641）：按类拉取控件顺序，不走全量 object_info。 */
  classTypes?: ReadonlyArray<string>;
  comboOptionsForClassField: (
    classType: string | undefined,
    field: string,
  ) => Promise<Array<string> | undefined>;
  comboOptionsForFieldName: (field: string) => Promise<Array<string> | undefined>;
  /** 某 class 某字段是否声明了 `{"multiline": true}`（object_info 的类型事实）。 */
  multilineForClassField: (
    classType: string | undefined,
    field: string,
  ) => Promise<boolean | undefined>;
  sourceMissing: boolean;
  sourceOutdated: boolean;
  sourcePath: string | null;
  tpl: WorkflowDetailTemplateRow;
}): Promise<string> {
  const {
    tpl,
    classTypes,
    comboOptionsForClassField,
    comboOptionsForFieldName,
    multilineForClassField,
    sourcePath,
    sourceOutdated,
    sourceMissing,
  } = input;
  /* rawJson 收窄为 RawWorkflow 视图（根不是普通对象时为 null，下游均有守卫，
   * 路径与旧 any 代码等价）。 */
  const raw = asRawWorkflow(tpl.rawJson);

  /* 算出**生效**的节点位置。
   *
   * `tpl.positions` 是记录用户手动拖拽结果的 DB 列。
   * `rawJson.nodes[i].pos` 携带导入工作流时 ComfyUI 的原始坐标 (x, y) ——
   * 用户在 ComfyUI 客户端里看到、也期望在这里看到的就是那些位置。
   * 两个来源分层叠加：rawJson 是默认**背景层**（每个节点导入时都有位置），
   * tpl.positions 是**前景覆盖层**（只有用户明确拖过的节点才会出现在里面）。
   * 对象展开的顺序天然完成合并：`{ ...背景, ...前景 }` → 同一个键以前景为准。
   *
   * 为什么必须这样合：
   *   1) 只拖过两三个节点的导入工作流，`tpl.positions` 很稀疏（例如 114 个里
   *      只有 2 个）。直接返回 tpl.positions 的话，画布会把那 2 个渲染在拖动后的
   *      位置、剩下 112 个全堆在 (padX, padY) 默认值上 —— 视觉上就是坏的，
   *      也与 ComfyUI 不一致。从 rawJson 补齐空隙，每个节点才落在 ComfyUI
   *      摆放的位置上。
   *   2) 没有 rawJson（异常数据）→ 背景层是 {} → 前景层胜出 →
   *      客户端回落到 Kahn 自动布局。
   *   3) 不对应任何图节点的陈旧键（例如子图视图用 merge:true PATCH 时漏进来的
   *      `grp:bpin:inputs`）无害：渲染器只按图节点 id 查位置，
   *      未知键会被静默忽略。
   *      ignored. */
  const positionsFromRaw = raw && Array.isArray(raw.nodes) ? extractPositions(raw) : {};
  const tplPositions = parsePositionsColumn(tpl.positions) ?? {};
  const effectivePositions: Record<string, [number, number]> = {
    ...positionsFromRaw,
    ...tplPositions,
  };
  /* 两个来源都没有内容时，客户端应该对整张图跑 Kahn，
   * 而不是把一个空对象当成「就用这些（一个都没有）位置」。
   * 返回 null，客户端的稀疏守卫才会生效并干净地往下走。 */
  const positions = Object.keys(effectivePositions).length > 0 ? effectivePositions : null;

  /* 每个节点的输入元数据 + ComfyUI 的精确外框尺寸
   * （完整语义见 workflow-detail-raw.ts 的 buildRawInputs ——
   * 基础解析、seed 双槽捆绑、proxyWidgets 富化等）。
   * COMBO resolution). */
  const { rawInputsById, sizeById } = await buildRawInputs(
    raw,
    comboOptionsForClassField,
    multilineForClassField,
    classTypes,
  );

  /* 稀疏的原始节点元数据 —— 只够画布编辑器渲染 OUTPUT 端口条、
   * 以及喂给子图 UI 节点（它们需要 widget_values 给字段打标签）。
   * 这里**不**下发完整的原始图：保存过的 positions 已经在 detail 上了。 */
  const rawNodeMeta = buildRawNodeMeta(raw);

  /* 派生视图图（保留 subgraph wrapper）就是 `detail.nodes` / `detail.graph`
   * 的来源：`rawJson` 是唯一的存库原件。 */
  const viewGraph = buildRawViewGraph(raw ?? { nodes: [] });
  const nodes: Array<DetailNodeView> = Object.entries(viewGraph).map(([nodeId, n]) => {
    // ComfyUI 的导出形态不一：新快照用 `class_type`，旧的与部分 rgthree-comfy
    // 导出只有 `type`。回落读 `type`，下面那句「是否为子图封装节点」的判断才能
    // 认出两个字段里任一处的 UUID 类名 —— 少了这道回落，每个节点都会被渲染成
    // 普通的 WorkflowNode，子图封装节点会把 10+ 行 IO **内联摊开**，
    // 而不是被认成 `is_subgraph: true` 去用紧凑的 WorkflowSubgraphNode。
    // （与旧 `n?.class_type || n?.type || "?"` 逐值等价：
    //  `a || b` ≡ `a ? a : b`，空串同样回退。）
    const classType: string =
      n.class_type === ""
        ? typeof n.type === "string" && n.type !== ""
          ? n.type
          : "?"
        : n.class_type;
    const isUuidClass = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(classType);
    /* 子图封装节点（class_type === UUID）的显示名取自
     *  raw.definitions.subgraphs[uid].name。与子图路由的 `sub` 解析器同一套
     *  查找方式（子图的键可能是 UUID，也可能是它内部的 `.id` 字段）。
     *  名字缺失时回落到既有的空字符串哨兵 —— 那是最后的兜底标签，
     *  客户端 friendlyNodeTitle() 随后会渲染成「子工作流」——
     *  也就是最后的兜底标签，与改动前的行为一致。 */
    let resolvedTitle: string | undefined;
    if (isUuidClass && raw?.definitions?.subgraphs) {
      const subs = raw.definitions.subgraphs;
      let def = subs[classType];
      if (!def) {
        const matchKey = Object.keys(subs).find((key) => subs[key]?.id === classType);
        if (matchKey !== undefined) {
          def = subs[matchKey];
        }
      }
      if (def && typeof def.name === "string" && def.name.trim()) {
        resolvedTitle = def.name.trim();
      }
    }
    return {
      id: nodeId,
      class_type: classType,
      title: resolvedTitle ?? n._meta?.title ?? (isUuidClass ? "" : classType),
      is_subgraph: isUuidClass,
      raw_inputs: rawInputsById[nodeId] ?? [],
      /* 该节点的 ComfyUI 精确外框尺寸（[w, h]）。rawJson 里没有该节点时为
       *  undefined —— 客户端回落到按内容驱动的 min/max 宽度布局。 */
      size: sizeById[nodeId],
    };
  });

  /* raw 视图专用数据包：与 `detail.nodes` 同源（都从 rawJson 派生），保留
   * subgraph wrapper 整卡，供 RAW 布局与 ComfyUI 自身画布对齐。 */
  const rawView = buildRawView(raw, rawInputsById, sizeById);

  const paramMap = parseWorkflowParamMap(tpl.paramMap) ?? {};
  // 用户挑出来的暴露集合：哪些节点参数 / widget / 输出被暴露成工作流的
  // 对外输入输出。（ioKey 是 `${nodeId}::${kind}::${name}`；
  // 见画布编辑器的 IO 编辑模式。）
  /* 生效 IO：App Mode 优先（rawJson 的 `extra.linearData`），没有选择时才用
   * 应用内勾选的 workflowIO。解析口径只有一份（#5666）：历史列里的 `modes` 键
   * 也在解析层归一成 `modeOverrides`，下游不各读各的名字。 */
  const effectiveIO = resolveEffectiveWorkflowIO({
    rawJson: tpl.rawJson,
    workflowIO: tpl.workflowIO,
  });
  /* SAFETY: 类型断言已复核 */
  const workflowIORaw = effectiveIO.io as Record<string, WorkflowIORawEntry>;

  const nodeTitleById: Record<string, string> = {};
  for (const n of nodes) {
    nodeTitleById[n.id] = n.title;
  }

  /* 参考图装载「追加端口」的候选（#4405）：全图 IMAGE / MASK 连线输入口，
   * 不依赖作者有没有把它们勾选暴露进 workflowIO（MiniMax 这类多参考图
   * 工作流的消费口是未暴露的张量口，只看暴露面时扇出下拉会是空的）。 */
  const imageInputPorts = collectGraphImageInputs(rawInputsById);

  /* ── workflowIO ENRICHMENT ──
   * 落库的勾选只记录「哪个 pin 被暴露」（`direction` / `kind` / `nodeId` /
   * `name`）。而 `kind` 是**语义**分桶（"param" | "widget" | "output"），
   * **不是** ComfyUI 数据类型 —— 想渲染一个控件（多行框 / 数字 / 开关 /
   * 图片上传）的消费方，光靠它无法判断该渲染什么。
   *
   * 与其让每个客户端各自按 (nodeId, name) 去 join
   * `nodes[].raw_inputs[]` 与 `rawNodes[].outputs[]`，不如在这里 join 一次，
   * 下发一份自描述记录：
   *   type          ComfyUI 数据类型 —— "STRING" | "INT" | "FLOAT" |
   *                 "BOOLEAN" | "IMAGE" | "LATENT" 等（未知时为 "*"）
   *   defaultValue  当前 widget 值（API 图里的字面量），
   *                 动态表单据此预填，而不是显示空白
   *   label         最优显示标签（label > localized > name）
   *   nodeTitle     所属节点的标题，用来区分不同节点上的同名 pin
   *                 （3 个采样器上都有 "seed"）
   *   multiline     ComfyUI 标为「类多行」（提示词级别）的 STRING 输入 →
   *                 渲染成多行文本框而不是单行
   * 消费方：DynamicWorkflowForm（CreatePanel 与画布工作流节点）、
   * 以及画布的自动派生逻辑（第一个输出的 `type` 决定下游节点是图像还是视频）。
   * 实现落在 workflow-detail-io.ts。 */
  const workflowIO = await enrichWorkflowIO({
    workflowIORaw,
    rawInputsById,
    /* 子图内部节点索引：下钻到子工作流里勾选的参数，nodeId 指向内部节点，
     *  顶层 rawInputsById 查不到 —— 没有它类型/显示名都会退化（ISSUE #349）。 */
    innerInputsById: buildInnerNodeInputs(raw),
    rawNodeMeta,
    graph: viewGraph,
    nodeTitleById,
    nodeTypeById: buildNodeTypeMap(raw),
    comboOptionsForClassField,
    comboOptionsForFieldName,
    multilineForClassField,
  });

  /* ── 分组（ComfyUI 的 frame 矩形）──
   * 原始 UI 格式把它们存在 `raw.groups[]` 里，每项大致形如：
   *   { title, bounding: [x, y, w, h], color }（color 是十六进制字符串）
   * 透传出去，编辑器便能渲染出忠实、且**支持嵌套**的背景框
   * （子分组的包围盒落在父分组内部）。 */
  const groups: Array<WorkflowDetailGroup> = [];
  if (raw && Array.isArray(raw.groups)) {
    raw.groups.forEach((g: unknown, idx: number) => {
      const rec = asRecord(g);
      if (!rec) {
        return;
      }
      const bounds: Array<unknown> =
        Array.isArray(rec.bounding) && rec.bounding.length >= 4 ? rec.bounding : [0, 0, 0, 0];
      groups.push({
        id: toStringValue(rec.id ?? `g-${idx}`),
        title: typeof rec.title === "string" ? rec.title : "",
        bounding: [
          Number(bounds[0]) || 0,
          Number(bounds[1]) || 0,
          Number(bounds[2]) || 0,
          Number(bounds[3]) || 0,
        ],
        color: typeof rec.color === "string" ? rec.color : "#3b3b3b",
        /* 分组旁路状态。透传出去，rgthree 的 `Fast Groups Bypasser`
         *  运行期 UI 才能反映、并经 PATCH 切换每个匹配分组的
         *  `flags.bypass`。存在 rawJson 里该分组的 `flags` 对象上 ——
         *  与 ComfyUI 自己的前端读的是同一处。 */
        bypass: Boolean(asRecord(rec.flags)?.bypass),
      });
    });
  }

  /* ── 便签（Note / MarkdownNote 注释节点）──
   * 文本在 widgets_values[0]，位置与尺寸在 pos/size。 */
  const notes: Array<WorkflowDetailNote> = [];
  if (raw && Array.isArray(raw.nodes)) {
    raw.nodes.forEach((n) => {
      if (!n || (n.type !== "Note" && n.type !== "MarkdownNote")) {
        return;
      }
      const pos = Array.isArray(n.pos) && n.pos.length >= 2 ? n.pos : [0, 0];
      const size = Array.isArray(n.size) && n.size.length >= 2 ? n.size : [220, 120];
      const wv = Array.isArray(n.widgets_values) ? n.widgets_values[0] : "";
      const text = typeof wv === "string" ? wv : toStringValue(wv ?? "");
      // ComfyUI 的 Note 节点可能带显式的 `title` 字段（较新版本）；
      // 没有就留空，客户端会回落到「从第一行 markdown 标题里提取」。
      const title = typeof n.title === "string" ? n.title : "";
      notes.push({
        id: String(n.id),
        title,
        text,
        pos: [Number(pos[0]) || 0, Number(pos[1]) || 0],
        size: [Number(size[0]) || 220, Number(size[1]) || 120],
        color: typeof n.color === "string" ? n.color : "#3a3a3a",
      });
    });
  }

  /* 执行载荷恒为 RAW 原件 —— comfy-cli 直接吃它（按节点类定义做权威 UI→API
   * 转换），所以可执行性就是「rawJson 列有没有内容」（判据的唯一出处
   * `hasExecutableWorkflow`）。 */
  const detailHasRaw = hasRawContent(raw);
  const detailUsable = hasExecutableWorkflow({ rawJson: tpl.rawJson });
  return JSON.stringify({
    id: tpl.id,
    name: tpl.name,
    imageInputPorts,
    taskType: tpl.taskType,
    /** 多模式支持。`availableModes` 是该工作流可运行的全部模式码（在这里解析
     *  JSON 字符串列）；`defaultMode` 是规范默认值（写入时与 `taskType`
     *  保持同步）。 */
    availableModes: parseModesJson(tpl.modes),
    defaultMode: tpl.defaultMode ?? null,
    graph: viewGraph,
    /** 导入时的原始 RAW（UI 格式）JSON —— 透传出去，客户端便能按原生形态
     *  查看 / 重新下载源。 */
    rawJson: raw,
    nodes,
    /** RAW 视图专用节点/位置/图（保留 subgraph wrapper）。
     *  rawView 从 rawJson 派生，RAW 视图据此渲染原始节点（含 wrapper 紫色整卡）。
     *  null 表示该工作流无 rawJson。 */
    rawView,
    paramMap,
    /* 把 enrichWorkflowIO 下发的宽类型条目（direction / kind 各为独立宽联合）
     *  收窄成判别联合：direction 由 kind 决定（output → output，其余 → input），
     *  这样 `WorkflowDetail.workflowIO`（客户端 WorkflowIOParam，同为判别联合）
     *  在 tRPC 推断上严格兼容，非法组合（output+param 等）在类型层面被排除。 */
    workflowIO: Object.fromEntries(
      Object.entries(workflowIO).map(([k, e]) => {
        /* direction 由 kind 决定（output → output，其余 → input），先合成判别联合
         *  的 slot 再展开，确保 WorkflowDetailIOEntry 与客户端 WorkflowIOParam
         *  （同为 IOParamSlot 判别联合）严格兼容。 */
        const slot: IOParamSlot =
          e.kind === "output"
            ? { direction: "output", kind: "output" }
            : {
                direction: "input",
                kind: e.kind === "widget" ? "widget" : "param",
              };
        return [k, { ...e, ...slot } satisfies WorkflowDetailIOEntry];
      }),
    ),
    positions,
    groups,
    notes,
    rawNodes: rawNodeMeta,
    format: "raw",
    hasRaw: detailHasRaw,
    usable: detailUsable,
    sourcePath,
    sourceOutdated,
    sourceMissing,
    /** 分类：绑定到磁盘文件时为 "local"，否则 "online"。 */
    source: sourcePath === null ? "online" : "local",
  });
}

/** 丢弃某个工作流已缓存的详情（顶层 + 它的全部子图视图）。
 *
 *  PATCH 之后必须调用：服务端详情缓存 TTL 30s，不主动清的话客户端就算重新
 *  拉 `detailFull` 也会拿回改动前的富化 IO，界面看起来像「改了没生效」。 */
export function invalidateWorkflowDetailCache(userId: string, id: string): void {
  cacheDel(`wf:${userId}:${id}`);
  cacheDelPrefix(`sg:${userId}:${id}:`);
}

/** 工作流实际涉及的节点类集合（ISSUE #5641）：详情构建只按这些类请求定义，
 *  不再为一张小工作流下载整个 object_info。raw 节点的 `type` 是类名；
 *  viewGraph 的 `class_type` 覆盖 API 格式与子图 wrapper 的 UUID。 */
function collectWorkflowClassTypes(raw: ReturnType<typeof asRawWorkflow>): Array<string> {
  const classes = new Set<string>();
  if (raw && Array.isArray(raw.nodes)) {
    for (const node of raw.nodes) {
      if (typeof node?.type === "string" && node.type !== "") {
        classes.add(node.type);
      }
    }
    /* 子图内部节点也带 type（RawNode 同构）：展开详情时同样需要它们的控件定义。 */
    for (const def of Object.values(raw.definitions?.subgraphs ?? {})) {
      for (const node of def?.nodes ?? []) {
        if (typeof node?.type === "string" && node.type !== "") {
          classes.add(node.type);
        }
      }
    }
  }
  return [...classes];
}

export async function buildWorkflowDetailFull(
  userId: string,
  id: string,
  opts: { bust?: boolean } = {},
): Promise<WorkflowDetailFull> {
  const cacheKey = `wf:${userId}:${id}`;

  /* COMBO 候选 / 多行解析器：在 tpl 加载后按下述类名集合构造 —— 只请求工作流
   * 实际用到的节点类（ISSUE #5641），不再为一次详情打开下载整个 object_info。
   * 解析器是懒的（首次查询才 fetch），所以放在热路径之后不影响命中速度。 */

  /* ?_bust=1 查询参数强制内存 LRU 被
   *  bypassed (deleted + re-built) so the 顶栏 🔄 强制重载按钮 can pull
   *  绕过，强制从库里现读一份序列化结果。没有它，客户端即使带
   *  cache:"no-store"，仍会从服务端内存里拿到一份已陈旧 60 秒的、预先序列化好的
   *  JSON。这个标记刻意只作为客户端私有 token —— **从不打日志**。 */
  if (opts.bust === true) {
    cacheDel(cacheKey);
  }

  /* ── 本地文件工作流：只**检出**磁盘变更，不写库 ──
   *  从本地文件导入的工作流（有 `sourcePath`）在这里 stat 一下（很便宜），
   *  把「磁盘上已经有新版本」这一事实带给界面。
   *
   *  **刻意不在这里重新导入**：这一处曾经会在检出变更时直接
   *  `workflowTemplateRepository.update(...)` 把磁盘内容写回库里 —— 于是
   *  「切到详情」就等于「同步」，列表/详情上那个「同步」按钮变得毫无意义。
   *  用户实测反馈：「工作流文件有更新时，切界面后就自动更新了，需要我点同步
   *  按钮再更新」。现在**更新的唯一入口**是 `workflow.resync`（那个按钮），
   *  详情只回答「有没有新版本」。
   *
   *  判据与列表页 `workflow.list` 的 `diskDirty` **同一口径**（mtime 比大小）：
   *  两处判据一旦不同，就会出现「列表说有更新、详情说没有」这种自相矛盾。
   *  `meta` 是轻量查询，免得把（很大的）rawJson 拖两遍。 */
  let sourceOutdated = false;
  let sourceMissing = false;
  let sourcePath: string | null = null;
  const meta = await workflowTemplateRepository.findSourceMetaForUser(userId, id);
  if (meta?.sourcePath !== null && meta?.sourcePath !== undefined) {
    sourcePath = meta.sourcePath;
    try {
      const stat = fs.statSync(/*turbopackIgnore: true*/ sourcePath);
      sourceOutdated =
        typeof meta.sourceMtime === "number" && Math.floor(stat.mtimeMs / 1000) > meta.sourceMtime;
    } catch {
      /* 文件不在了：告诉界面（它会给「磁盘文件已丢失」而不是「有更新」）。 */
      sourceMissing = true;
      cacheDel(cacheKey);
    }
  }

  /* 热路径：如果预序列化好的 detail 已在缓存里，直接返回 ——
   * 既跳过对（很大的）rawJson 的数据库读取，也省掉每次请求的 JSON.stringify。
   * 反复打开能压到 50ms 以内靠的就是这一步。
   * （缓存在 PATCH / DELETE 时失效；404 从不缓存。） */
  const cached = cachePeek<string>(cacheKey);
  if (cached !== undefined && typeof cached === "string") {
    const cachedDetail = parseWorkflowDetailJson(cached);
    if (cachedDetail !== null) {
      return cachedDetail;
    }
    /* 形状不可用（含损坏条目）：丢掉它，按缓存未命中重新构建。 */
    cacheDel(cacheKey);
  }

  const tpl = await workflowTemplateRepository.findByIdForUser(userId, id);
  if (!tpl) {
    throw new TRPCError({ code: "NOT_FOUND", message: "未找到该工作流" });
  }

  /* ── 自动同步（可选，默认关）──
   *  设置 `autoSyncLocalWorkflow` 开启时，「进详情」等价于「点同步」：检出到磁盘
   *  有更新就立刻把最新内容写回库，用户无需回到列表点「同步」按钮（与历史旧行为
   *  一致）。默认关：上一段只检出不写库，更新的唯一入口是 `workflow.resync`。
   *
   *  复用 `workflow.resync` 同一条重导入链路（reimportFromSource + 落库 +
   *  详情缓存失效），保证两种入口的产物完全一致 —— 不另写一份「自动版导入」，
   *  避免两边判据漂移。写回后把 `sourceOutdated` 翻回 false，否则界面仍挂着
   *  「有更新」提示，而内容其实已经是最新（自相矛盾）。 */
  if (sourcePath !== null && sourceOutdated && getSettingsSync().autoSyncLocalWorkflow) {
    const reimported = await reimportFromSource({
      sourcePath: tpl.sourcePath ?? "",
      sourceMtime: tpl.sourceMtime,
      sourceChecksum: tpl.sourceChecksum,
      existingTaskType: tpl.taskType,
    });
    if (reimported.missing !== true && reimported.update) {
      /* 先把字段落到内存里的 tpl：下面 buildWorkflowDetailJson 用的是 tpl，
       * 不在这里就地刷新，响应就会是同步前的旧内容（写库成功、界面没变）。 */
      tpl.rawJson = reimported.update.rawJson ?? tpl.rawJson;
      tpl.paramMap = reimported.update.paramMap ?? tpl.paramMap;
      tpl.positions = reimported.update.positions ?? tpl.positions;
      tpl.sourceMtime = reimported.update.sourceMtime;
      tpl.sourceChecksum = reimported.update.sourceChecksum;
      tpl.taskType = reimported.update.taskType;
      await workflowTemplateRepository.update(tpl.id, {
        rawJson: tpl.rawJson,
        paramMap: tpl.paramMap,
        positions: tpl.positions,
        sourceMtime: tpl.sourceMtime,
        sourceChecksum: tpl.sourceChecksum,
        taskType: tpl.taskType,
      });
      /* 详情缓存 TTL 30s：不清的话同一次窗口内再进详情还是旧内容，而标记已
       * 翻回「无更新」。与 `workflow.resync` 同一处失效、同一理由。 */
      invalidateWorkflowDetailCache(userId, tpl.id);
      sourceOutdated = false;
    }
  }

  /* 只按这张工作流实际涉及的节点类拉取定义（ISSUE #5641）：raw.nodes 的 type
   * 与子图内部节点的 type 都收进来，一次详情构建因此只走十几次小请求，而不是
   * 一次 ~5MB 的全量 object_info 下载。resolvers 懒 fetch，放在 autoSync 之后
   * 保证用的是同步后的最新 rawJson。 */
  const classTypes = collectWorkflowClassTypes(asRawWorkflow(tpl.rawJson));
  const { comboOptionsForClassField, comboOptionsForFieldName, multilineForClassField } =
    createObjectInfoResolvers(classTypes);

  /* 下面的转换是纯的（只依赖 tpl.graph / tpl.rawJson / tpl.positions，
   * 它们在两次写入之间不会变），因此按 user+id 缓存**已序列化**的 JSON 字符串，
   * 反复打开原样返回。
   *
   * TTL 从 60_000ms 收到 30_000ms —— 即使客户端 cache:"no-store" 被绕过，
   * 陈旧度也最多锁在 30 秒。 */
  const detailJson = await cacheJson(cacheKey, 30_000, () =>
    buildWorkflowDetailJson({
      tpl,
      classTypes,
      comboOptionsForClassField,
      comboOptionsForFieldName,
      multilineForClassField,
      sourcePath,
      sourceOutdated,
      sourceMissing,
    }),
  );

  return requireWorkflowDetailJson(detailJson);
}

export async function buildSubgraphDetail(
  userId: string,
  id: string,
  uid: string,
  /** 宿主链前缀（`4` / `4:5`）。拖拽落库时子图内部节点用的是 `宿主:内部`
   *  拼接键，读回时必须按同一个口径还原，否则子图里拖过的位置在下次打开
   *  时全部退回原始坐标。 */
  hostId = "",
): Promise<WorkflowDetailFull> {
  const cacheKey = `sg:${userId}:${id}:${uid}:${hostId}`;

  /* 热路径：原样返回预序列化的子图详情，跳过数据库读取与转换。
   * （下面 400 / 404 那两种情况从不缓存。） */
  const cached = cachePeek<string>(cacheKey);
  if (cached !== undefined && typeof cached === "string") {
    const cachedDetail = parseWorkflowDetailJson(cached);
    if (cachedDetail !== null) {
      return cachedDetail;
    }
    /* 形状不可用（含损坏条目）：丢掉它，按缓存未命中重新构建。 */
    cacheDel(cacheKey);
  }

  const tpl = await workflowTemplateRepository.findByIdForUser(userId, id);
  if (!tpl) {
    throw new TRPCError({ code: "NOT_FOUND", message: "未找到该工作流" });
  }

  const raw = asRawWorkflow(tpl.rawJson);
  if (!raw?.definitions?.subgraphs) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "该工作流没有内嵌子工作流",
    });
  }

  // 子图定义的键可能是 UUID，也可能是数字 id；
  // ComfyUI 对较新的工作流用 UUID 作键。
  const subgraphs = raw.definitions.subgraphs;
  let sub = subgraphs[uid];
  if (!sub) {
    // 退回按 .id 字段匹配
    const matchUid = Object.keys(subgraphs).find((key) => subgraphs[key]?.id === uid);
    if (matchUid !== undefined) {
      sub = subgraphs[matchUid];
    }
  }
  if (!sub) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: `未找到子工作流 ${uid.slice(0, 8)}`,
    });
  }

  /* 子图转换只依赖 tpl.rawJson（两次写入之间不变），因此按 user+id+uid 缓存
   * 已序列化的 JSON 字符串。TTL 比顶层 detail 长 —— 子图变得比整份工作流
   * less often. */
  /* 子图只用到 object_info 的「声明型多行」查询（子图内部节点的 STRING 是否
   *  `{"multiline": true}`）；COMBO 候选仍由顶层详情路由负责。
   *  ISSUE #5641：只按子图内部节点的类拉取定义，不下载全量 object_info。 */
  const subgraphClasses = [
    ...new Set(
      (sub.nodes ?? [])
        .map((node) => node.type)
        .filter((t): t is string => typeof t === "string" && t !== ""),
    ),
  ];
  const { multilineForClassField } = createObjectInfoResolvers(subgraphClasses);

  const detailJson = await cacheJson(cacheKey, 120_000, async () => {
    /* 哨兵连线索引 + 内部节点图转换 + 边界栏杆，全都在
     * workflow-subgraph-parse.ts 里（见那个模块的文档）。 */
    const { linkById, boundaryLinkInfoById } = parseSubgraphLinks(sub);
    /* 边界槽位下标要先于槽位表算出来：ComfyUI 的 \`target_slot\` 与节点自带
     *  \`idx\` 在某些导出路径上口径不同，只有哨兵边记下的关联是权威事实
     *  （见 \`parseSubgraphSlots\`）。 */
    const sg = buildSubgraphGraph(sub, linkById, boundarySlotsByNode(boundaryLinkInfoById));
    /* 子图内部 STRING 输入的多行判定：`buildSubgraphGraph` 是同步的，读不到
     *  object_info 的声明 —— 就地补盖一次。判据仍只有 `inferIsMultiline`
     *  一处（「值很长」那条它已经盖过），不补的话短提示词的内部节点会退化成
     *  单行输入。 */
    for (const [nodeId, entries] of Object.entries(sg.rawInputsById)) {
      const classType = sg.graph[nodeId]?.class_type;
      for (const entry of entries) {
        if (entry.type !== "STRING" || entry.multiline === true) {
          continue;
        }
        if (
          // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
          inferIsMultiline(await multilineForClassField(classType, entry.name), entry.widgetValue)
        ) {
          entry.multiline = true;
        }
      }
    }
    /* 子图暴露口的作者名（proxyWidgets 被隔离时长名字的来源），随节点下发给
     *  客户端「就地派生富化」用 —— 顶层富化在这里也在场，直接按
     *  `节点id::widget::槽位名` 预先打进内层节点的 raw_inputs（见下）。
     *  查表键必须带节点 id：内部槽位名在同一子图里会重名（四个 `PrimitiveInt`
     *  的入参都叫 `value`），只按槽位名查会把最后一个暴露口的作者名安到所有
     *  同名字段上（ISSUE #394：`Seed` 节点显示成 `FPS`）。 */
    for (const n of sg.nodes) {
      for (const inp of n.raw_inputs) {
        const authorLabel = sg.proxyAuthorLabels[`${n.id}::${inp.name}`];
        if (authorLabel === undefined || authorLabel === "") {
          continue;
        }
        /* 只对「本层槽位名与作者名不同」的暴露口打标；`field` 用槽位名本身，
         *  让富化按本层名字回查得中（顶层 `innerInputsById` 的键就是槽位名）。 */
        if (inp.name === authorLabel) {
          continue;
        }
        inp.label = authorLabel;
        inp.proxyField ??= { nodeId: "", field: inp.name, label: authorLabel };
      }
    }
    const { boundaryPins, pinIdByLinkId } = parseSubgraphPins(sub);
    const boundaryLinks = buildBoundaryLinks(
      boundaryLinkInfoById,
      pinIdByLinkId,
      sg.inputNameByNodeSlot,
      sg.outputNameByNodeSlot,
    );
    /* 被丢掉的边界连线必须留下可诊断的痕迹：否则「这条线没画出来」在界面上
     *  只是一个安静的空白，排障时既不知道是哪条边、也无从判断是数据问题还是
     *  渲染问题（规范 10 §10.3.1：降级不得静默）。 */
    reportDroppedBoundaryLinks(sub, boundaryLinkInfoById, pinIdByLinkId, boundaryLinks);
    const ann = extractSubgraphAnnotations(sub, parsePositionsColumn(tpl.positions) ?? {}, hostId);

    return JSON.stringify({
      id: `${tpl.id}#subgraph:${uid}`,
      name: typeof sub.name === "string" && sub.name ? sub.name : "子工作流",
      taskType: tpl.taskType,
      graph: sg.graph,
      nodes: sg.nodes,
      paramMap: tpl.paramMap ?? {},
      positions: ann.positions,
      groups: ann.groups,
      notes: ann.notes,
      rawNodes: sg.rawNodeMeta,
      format: "raw-subgraph",
      /* 带上父工作流 id 与子图 uid，客户端想重新拉取时，
       *  面包屑才对得上。 */
      parentId: tpl.id,
      subgraphUid: uid,
      /* 边界栏杆数据 —— 客户端把每个 pin 渲染成一个独立的 wfIoPort 节点
       *  （纯标签），在左 / 右两列排得干干净净；并用 `boundaryLinks` 从 pin 的
       *  handle 向内部节点对应的输入/输出 handle 生成 React Flow 边。
       *  权威结构见 `sub.inputs` / `sub.outputs`：每个 pin 自带 UUID（`id`）、
       *  `name`、`type`、`label`、`pos`（保存的 [x, y]）与 `linkIds`
       *  （进出内部节点的穿边界线）。
       *  nodes). */
      boundaryPins,
      boundaryLinks,
    });
  });

  return requireWorkflowDetailJson(detailJson);
}
