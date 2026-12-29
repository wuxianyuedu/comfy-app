/**
 * `workflow-detail` 的**详情 JSON 构建**（拆分件）。
 *
 * 一段 300 多行的转换：把「模板行 + 原始 RAW + IO 覆盖」拼成下发给前端的详情 JSON。
 * 它只被 `buildWorkflowDetailFull` 调用一次、返回字符串，抽成独立模块是为了让
 * 那份文件回到行数硬口径内，且这条转换能单独 profile。
 */
import "server-only";
import {
  parsePositionsColumn,
  type WorkflowDetailGroup,
  type WorkflowDetailIOEntry,
  type WorkflowDetailNote,
  type WorkflowDetailTemplateRow,
} from "./workflow-detail-model";
import {
  asRawWorkflow,
  asRecord,
  extractPositions,
  toStringValue,
  type ApiWorkflowNode,
  type RawWorkflow,
} from "~/lib/comfyui/raw";

const META_KEY = "_meta";
import { parseModesJson } from "~/lib/workflow/workflow-types";
import type { IOParamSlot } from "~/lib/workflow/workflow-io-types";
import { resolveEffectiveWorkflowIO } from "~/lib/workflow/workflow-io-effective";
import { parseWorkflowParamMap } from "~/lib/workflow/workflow-param-map";
import { parseWorkflowNoteTranslations } from "~/lib/workflow/workflow-note-translations";
import {
  buildRawInputs,
  buildRawNodeMeta,
  buildNodeTypeMap,
  buildInnerNodeInputs,
  buildRawView,
  collectGraphImageInputs,
  type DetailNodeView,
  type RawInputEntry,
} from "~/lib/comfyui/workflow-detail-raw";
import { hasExecutableWorkflow, hasRawContent } from "~/lib/comfyui/execution-shape";
import { buildRawViewGraph } from "~/lib/comfyui/raw-view-graph";
import {
  enrichWorkflowIO,
  type WorkflowIOEntry,
  type WorkflowIORawEntry,
} from "~/lib/comfyui/workflow-detail-io";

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
function resolveDetailPositions(
  raw: RawWorkflow | null,
  tpl: WorkflowDetailTemplateRow,
): Record<string, [number, number]> | null {
  const positionsFromRaw = raw && Array.isArray(raw.nodes) ? extractPositions(raw) : {};
  const tplPositions = parsePositionsColumn(tpl.positions) ?? {};
  const effectivePositions: Record<string, [number, number]> = {
    ...positionsFromRaw,
    ...tplPositions,
  };
  /* 两个来源都没有内容时，客户端应该对整张图跑 Kahn，
   * 而不是把一个空对象当成「就用这些（一个都没有）位置」。
   * 返回 null，客户端的稀疏守卫才会生效并干净地往下走。 */
  return Object.keys(effectivePositions).length > 0 ? effectivePositions : null;
}
/* ComfyUI 的导出形态不一：新快照用 `class_type`，旧的与部分 rgthree-comfy
 * 导出只有 `type`。回落读 `type`，下游「是否为子图封装节点」的判断才能
 * 认出两个字段里任一处的 UUID 类名 —— 少了这道回落，每个节点都会被渲染成
 * 普通的 WorkflowNode，子图封装节点会把 10+ 行 IO **内联摊开**，
 * 而不是被认成 `is_subgraph: true` 去用紧凑的 WorkflowSubgraphNode。
 * （与旧 `n?.class_type || n?.type || "?"` 逐值等价：
 *  `a || b` ≡ `a ? a : b`，空串同样回退。） */
function resolveNodeClassType(node: ApiWorkflowNode): string {
  return node.class_type === ""
    ? typeof node["type"] === "string" && node["type"] !== ""
      ? node["type"]
      : "?"
    : node.class_type;
}
/* 子图封装节点（class_type === UUID）的显示名取自
 * raw.definitions.subgraphs[uid].name。与子图路由的 `sub` 解析器同一套
 * 查找方式（子图的键可能是 UUID，也可能是它内部的 `.id` 字段）。
 * 名字缺失时回落到既有的空字符串哨兵 —— 那是最后的兜底标签，
 * 客户端 friendlyNodeTitle() 随后会渲染成「子工作流」——
 * 也就是最后的兜底标签，与改动前的行为一致。 */
function resolveSubgraphTitle(
  raw: RawWorkflow | null,
  classType: string,
  isUuidClass: boolean,
): string | undefined {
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
  return resolvedTitle;
}

function buildDetailNodes(
  raw: RawWorkflow | null,
  viewGraph: Record<string, ApiWorkflowNode>,
  rawInputsById: Record<string, Array<RawInputEntry>>,
  sizeById: Record<string, [number, number]>,
): Array<DetailNodeView> {
  return Object.entries(viewGraph).map(([nodeId, n]) => {
    const classType = resolveNodeClassType(n);
    const isUuidClass = /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(classType);
    const resolvedTitle = resolveSubgraphTitle(raw, classType, isUuidClass);
    return {
      id: nodeId,
      class_type: classType,
      /* `_meta` 是 ComfyUI 导出格式里的字段名（下划线是上游形状，改不了）。 */
      title: resolvedTitle ?? n[META_KEY]?.title ?? (isUuidClass ? "" : classType),
      is_subgraph: isUuidClass,
      raw_inputs: rawInputsById[nodeId] ?? [],
      /* 该节点的 ComfyUI 精确外框尺寸（[w, h]）。rawJson 里没有该节点时为
       *  undefined —— 客户端回落到按内容驱动的 min/max 宽度布局。 */
      size: sizeById[nodeId],
    };
  });
}

/* ── 分组（ComfyUI 的 frame 矩形）──
 * 原始 UI 格式把它们存在 `raw.groups[]` 里，每项大致形如：
 *   { title, bounding: [x, y, w, h], color }（color 是十六进制字符串）
 * 透传出去，编辑器便能渲染出忠实、且**支持嵌套**的背景框
 * （子分组的包围盒落在父分组内部）。 */
function buildDetailGroups(raw: RawWorkflow | null): Array<WorkflowDetailGroup> {
  const groups: Array<WorkflowDetailGroup> = [];
  if (raw && Array.isArray(raw.groups)) {
    raw.groups.forEach((g: unknown, idx: number) => {
      const rec = asRecord(g);
      if (!rec) {
        return;
      }
      const bounds: Array<unknown> =
        Array.isArray(rec["bounding"]) && rec["bounding"].length >= 4
          ? rec["bounding"]
          : [0, 0, 0, 0];
      groups.push({
        id: toStringValue(rec["id"] ?? `g-${idx}`),
        title: typeof rec["title"] === "string" ? rec["title"] : "",
        bounding: [
          Number(bounds[0]) || 0,
          Number(bounds[1]) || 0,
          Number(bounds[2]) || 0,
          Number(bounds[3]) || 0,
        ],
        color: typeof rec["color"] === "string" ? rec["color"] : "#3b3b3b",
        /* 分组旁路状态。透传出去，rgthree 的 `Fast Groups Bypasser`
         *  运行期 UI 才能反映、并经 PATCH 切换每个匹配分组的
         *  `flags.bypass`。存在 rawJson 里该分组的 `flags` 对象上 ——
         *  与 ComfyUI 自己的前端读的是同一处。 */
        bypass: Boolean(asRecord(rec["flags"])?.["bypass"]),
      });
    });
  }
  return groups;
}

/* ── 便签（Note / MarkdownNote 注释节点）──
 * 文本在 widgets_values[0]，位置与尺寸在 pos/size。 */
function numberPair(value: unknown, fallback: [number, number]): [number, number] {
  const arr = Array.isArray(value) && value.length >= 2 ? value : fallback;
  return [Number(arr[0]) || fallback[0], Number(arr[1]) || fallback[1]];
}

function pushDetailNote(
  notes: Array<WorkflowDetailNote>,
  n: NonNullable<RawWorkflow["nodes"]>[number],
): void {
  if (n.type !== "Note" && n.type !== "MarkdownNote") {
    return;
  }
  const pos = numberPair(n.pos, [0, 0]);
  const size = numberPair(n.size, [220, 120]);
  const wv = Array.isArray(n.widgets_values) ? n.widgets_values[0] : "";
  const text = typeof wv === "string" ? wv : toStringValue(wv ?? "");
  // ComfyUI 的 Note 节点可能带显式的 `title` 字段（较新版本）；
  // 没有就留空，客户端会回落到「从第一行 markdown 标题里提取」。
  const title = typeof n.title === "string" ? n.title : "";
  notes.push({
    id: String(n.id),
    title,
    text,
    pos,
    size,
    color: typeof n["color"] === "string" ? n["color"] : "#3a3a3a",
  });
}

function buildDetailNotes(raw: RawWorkflow | null): Array<WorkflowDetailNote> {
  const notes: Array<WorkflowDetailNote> = [];
  if (raw && Array.isArray(raw.nodes)) {
    raw.nodes.forEach((n) => {
      pushDetailNote(notes, n);
    });
  }
  return notes;
}

function narrowDetailWorkflowIO(
  workflowIO: Record<string, WorkflowIOEntry>,
): Record<string, WorkflowDetailIOEntry> {
  const entries: Array<[string, WorkflowDetailIOEntry]> = Object.entries(workflowIO).map(
    ([k, e]): [string, WorkflowDetailIOEntry] => {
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
    },
  );
  return Object.fromEntries(entries);
}

export async function buildWorkflowDetailJson(input: {
  /** 工作流实际涉及的节点类：按类拉取控件顺序，不走全量 object_info。 */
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
  const positions = resolveDetailPositions(raw, tpl);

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
  const nodes = buildDetailNodes(raw, viewGraph, rawInputsById, sizeById);

  /* raw 视图专用数据包：与 `detail.nodes` 同源（都从 rawJson 派生），保留
   * subgraph wrapper 整卡，供 RAW 布局与 ComfyUI 自身画布对齐。 */
  const rawView = buildRawView(raw, rawInputsById, sizeById);

  const paramMap = parseWorkflowParamMap(tpl.paramMap) ?? {};
  // 用户挑出来的暴露集合：哪些节点参数 / widget / 输出被暴露成工作流的
  // 对外输入输出。（ioKey 是 `${nodeId}::${kind}::${name}`；
  // 见画布编辑器的 IO 编辑模式。）
  /* 生效 IO：App Mode 优先（rawJson 的 `extra.linearData`），没有选择时才用
   * 应用内勾选的 workflowIO。解析口径只有一份：历史列里的 `modes` 键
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

  /* 参考图装载「追加端口」的候选：全图 IMAGE / MASK 连线输入口，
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
     *  顶层 rawInputsById 查不到 —— 没有它类型/显示名都会退化。 */
    innerInputsById: buildInnerNodeInputs(raw),
    rawNodeMeta,
    graph: viewGraph,
    nodeTitleById,
    nodeTypeById: buildNodeTypeMap(raw),
    comboOptionsForClassField,
    comboOptionsForFieldName,
    multilineForClassField,
  });

  const groups = buildDetailGroups(raw);
  const notes = buildDetailNotes(raw);
  const noteTranslations = parseWorkflowNoteTranslations(tpl.noteTranslations);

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
    workflowIO: narrowDetailWorkflowIO(workflowIO),
    positions,
    groups,
    notes,
    noteTranslations,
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
