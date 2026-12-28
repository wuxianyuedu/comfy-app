/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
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
import { reimportFromSource } from "~/lib/comfyui/import-source";
import { asRawWorkflow } from "~/lib/comfyui/raw";
import { cacheJson, cacheDel, cacheDelPrefix, cachePeek } from "~/lib/server-cache";
import { createObjectInfoResolvers } from "~/lib/comfyui/workflow-detail-combo";
import { inferIsMultiline } from "~/lib/comfyui/types";
import {
  parseSubgraphLinks,
  boundarySlotsByNode,
  reportDroppedBoundaryLinks,
  buildSubgraphGraph,
  parseSubgraphPins,
  buildBoundaryLinks,
  extractSubgraphAnnotations,
} from "~/lib/comfyui/workflow-subgraph-parse";
import { buildWorkflowDetailJson } from "./workflow-detail-json";
import {
  parsePositionsColumn,
  parseWorkflowDetailJson,
  requireWorkflowDetailJson,
  type WorkflowDetailFull,
} from "./workflow-detail-model";

export type {
  WorkflowDetailFull,
  WorkflowDetailGroup,
  WorkflowDetailIOEntry,
  WorkflowDetailNote,
} from "./workflow-detail-model";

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
      /* `raw.nodes` 已在 `asRawWorkflow` 收窄过：元素非空，这里不必再 `?.`。 */
      if (typeof node.type === "string" && node.type !== "") {
        classes.add(node.type);
      }
    }
    /* 子图内部节点也带 type（RawNode 同构）：展开详情时同样需要它们的控件定义。
     * `definitions.subgraphs` 的值在 `asRawWorkflow` 里已收窄成非空定义，`nodes`
     * 仍可能是缺省的旧导出 —— 那一层用 `?? []` 兜。 */
    for (const def of Object.values(raw.definitions?.subgraphs ?? {})) {
      for (const node of def.nodes ?? []) {
        if (typeof node.type === "string" && node.type !== "") {
          classes.add(node.type);
        }
      }
    }
  }
  return [...classes];
}

type LocalSourceState = {
  sourceMissing: boolean;
  sourceOutdated: boolean;
  sourcePath: string | null;
};

/** 本地文件工作流：只检出磁盘变更，不写库（判据与 workflow.list 的 diskDirty 同口径）。 */
async function resolveLocalSourceState(
  userId: string,
  id: string,
  cacheKey: string,
): Promise<LocalSourceState> {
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
      /* catch-ignore: 文件不在了只影响「磁盘文件已丢失」提示，不阻断详情读取。 */
      sourceMissing = true;
      cacheDel(cacheKey);
    }
  }
  return { sourceMissing, sourceOutdated, sourcePath };
}

export async function buildWorkflowDetailFull(
  userId: string,
  id: string,
  opts: { bust?: boolean | undefined } = {},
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
  const {
    sourceMissing,
    sourceOutdated: initialOutdated,
    sourcePath,
  } = await resolveLocalSourceState(userId, id, cacheKey);
  let sourceOutdated = initialOutdated;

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
      tpl.rawJson = reimported.update.rawJson;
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
