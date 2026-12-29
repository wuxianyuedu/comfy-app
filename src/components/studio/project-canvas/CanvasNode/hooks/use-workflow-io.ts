"use client";

/* CanvasNode workflow 节点的 IO 生命周期。
 * 负责共享 wfList / modelTagLib 拉取（模块级在途去重）、所选工作流的动态 IO 表与模式加载、
 * ioKey 渲染期重置、默认值播种 effect 与筛选失效 effect。节点数据与 `patch` 由父级显式传入。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { reconcileInputValues, type WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import { parseModesJson } from "~/lib/workflow/workflow-types";
import type {
  WorkflowModesState,
  WorkflowSourceFilter,
} from "~/components/studio/project-canvas/WorkflowNode";
import type { CanvasNodeData } from "~/lib/project-canvas/canvas-types";
import { vanillaApi } from "~/trpc/vanilla";
import type { CanvasNodePatch } from "./use-node-patch";

/* ── 跨节点共享的列表请求去重(模块级 in-flight;审查)──
 *  画布上 N 个 workflow/image/video/picture 节点挂载时共享同一份
 *  workflow.list + workflowModel.list,并发挂载只发 2 次请求。
 *  刻意不做 TTL 缓存:新建工作流后,后挂载的节点必须看到最新列表。 */
type WfListItem = {
  id: string;
  modelTags?: Array<string>;
  name: string;
  sourcePath?: string | null;
  taskType?: string;
};
type TagLibItem = { count: number; id: string; name: string };
let sharedListsInflight: Promise<{
  modelTagLib: Array<TagLibItem>;
  wfList: Array<WfListItem>;
}> | null = null;

export type UseWorkflowIoArgs = {
  d: CanvasNodeData;
  patch: (p: CanvasNodePatch) => void;
};

type SharedLists = {
  modelTagLib: Array<TagLibItem>;
  wfList: Array<WfListItem>;
};

type WorkflowDetailPayload = Awaited<ReturnType<typeof vanillaApi.workflow.detailFull.query>>;

function supportsWorkflowIo(kind: CanvasNodeData["kind"]): boolean {
  return kind === "workflow" || kind === "image" || kind === "video" || kind === "picture";
}

async function fetchSharedLists(): Promise<SharedLists> {
  const data: SharedLists = { wfList: [], modelTagLib: [] };
  const [wfRes, tagRes] = await Promise.allSettled([
    vanillaApi.workflow.list.query({}),
    vanillaApi.workflowModel.list.query(),
  ]);
  if (wfRes.status === "fulfilled") {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    data.wfList = wfRes.value.workflows ?? [];
  }
  if (tagRes.status === "fulfilled" && Boolean(tagRes.value) && Array.isArray(tagRes.value.tags)) {
    data.modelTagLib = tagRes.value.tags;
  }
  return data;
}

function loadSharedLists(onData: (data: SharedLists) => void, onError: () => void): void {
  if (sharedListsInflight) {
    sharedListsInflight.then(onData).catch(onError);
    return;
  }
  const p = fetchSharedLists();
  sharedListsInflight = p;
  p.then(onData).catch(onError);
  void p.finally(() => {
    sharedListsInflight = null;
  });
}

function applyWorkflowDetail(
  tpl: WorkflowDetailPayload,
  patch: (p: CanvasNodePatch) => void,
  update: {
    setWfIO: (value: WorkflowIOMap | null) => void;
    setWfModes: (value: WorkflowModesState) => void;
    setWfParamMap: (value: Record<string, unknown> | null) => void;
  },
): void {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  update.setWfIO(tpl.workflowIO ?? null);
  /* SAFETY: 类型断言已复核 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const paramMap = (tpl.paramMap as Record<string, unknown>) ?? null;
  update.setWfParamMap(paramMap);
  /* 一并写进节点数据：运行期（use-generate）不能依赖 hook 的异步
   *  状态，映射必须随节点一起持久化，否则刷新后运行会丢掉手工线。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  patch({ paramMap: paramMap ?? undefined });
  /* 模式一致性：库卡片对 `taskType` 有 fallback，画布走同一套，避免
   * 「库显示文生图 / 画布显示未选」。优先级：
   *   1) DB 的 modes[] + defaultMode；2) taskType 单模式兜底（兼容旧工作流）；
   *   3) 都为空才「未选 + 未声明可用模式」。 */
  const dbModes = parseModesJson(tpl.availableModes);
  const dbDefault = typeof tpl.defaultMode === "string" ? tpl.defaultMode : null;
  const inferredMode =
    typeof tpl.taskType === "string" && tpl.taskType !== "" ? tpl.taskType : null;
  const modes = dbModes.length > 0 ? dbModes : inferredMode === null ? [] : [inferredMode];
  const defaultMode =
    dbDefault !== null && dbDefault !== "" && modes.includes(dbDefault)
      ? dbDefault
      : (modes[0] ?? null);
  update.setWfModes({ modes, defaultMode });
}

function isWorkflowStillVisible(
  wfList: Array<WfListItem>,
  workflowId: string,
  sourceFilter: WorkflowSourceFilter,
  modelFilter: string,
): boolean {
  return wfList
    .filter((workflow) => {
      if (sourceFilter === "all") {
        return true;
      }
      if (sourceFilter === "local") {
        return Boolean(workflow.sourcePath);
      }
      return (
        workflow.sourcePath === undefined ||
        workflow.sourcePath === null ||
        workflow.sourcePath === ""
      );
    })
    .filter((workflow) => {
      if (modelFilter === "all") {
        return true;
      }
      return (workflow.modelTags ?? []).includes(modelFilter);
    })
    .some((workflow) => workflow.id === workflowId);
}

export function useWorkflowIo({ d, patch }: UseWorkflowIoArgs) {
  /* ── 已上传的工作流列表（给 workflow 节点用） ── */
  /* 带上 `sourcePath`，好让下拉能区分
   *  磁盘上的本地导入与用户上传的在线工作流（选项标签里的圆点 +
   *  「本机 / 在线」徽标）。DB 查询本来就
   *  暴露了它；缺的只是客户端类型。 */
  const [wfList, setWfList] = useState<Array<WfListItem>>([]);
  // 工作流列表加载完成前一直是 true。列表还在途时下拉
  // **不得**渲染「暂无工作流」。
  const [wfListLoading, setWfListLoading] = useState(true);
  // 用户级模型标签库（全局），供 WorkflowNode 的模型筛选 chip 使用
  const [modelTagLib, setModelTagLib] = useState<Array<TagLibItem>>([]);
  // 画布节点内的会话级模型筛选（不写 patch，仅当前节点 lifespan 生效）
  const [modelFilter, setModelFilter] = useState<string>("all");
  useEffect(() => {
    if (!supportsWorkflowIo(d.kind)) {
      return;
    }
    /* 审查修复:跨节点共享列表去重。画布上 N 个 image/workflow 节点
     *  挂载时会各自拉 workflow.list + workflowModel.list(2N 次相同请求)——
     *  模块级 in-flight 去重让并发挂载只发 2 次,且不做 TTL 缓存(不会把
     *  新建工作流的变更挡在过期列表外)。 */
    let alive = true;
    loadSharedLists(
      (data) => {
        if (!alive) {
          return;
        }
        setWfList(data.wfList);
        setModelTagLib(data.modelTagLib);
        setWfListLoading(false);
      },
      () => {
        if (alive) {
          setWfListLoading(false);
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [d.kind]);
  /* ── 所选工作流的动态 IO 表（驱动表单） ── */
  const [wfIO, setWfIO] = useState<WorkflowIOMap | null>(null);
  const [wfIOLoading, setWfIOLoading] = useState(false);
  /* 除 wfIO 外，也保留工作流的
   *  多模式配置（modes[] + defaultMode），好让 chip3 能渲染
   *  按该工作流配置的动态模式列表。 */
  const [wfModes, setWfModes] = useState<WorkflowModesState | null>(null);
  /* 对外参数 → 节点端口的连线（作者在工作流库里配的映射，落在 paramMap.source）。
   * 运行期据此决定「哪个端口收用户值」，未连线的对外参数仍走默认值兜底。 */
  const [wfParamMap, setWfParamMap] = useState<Record<string, unknown> | null>(null);
  /* 会话级「本机 / 在线 / 全部」来源筛选 — 只在画布节点组件
   *  内部 React state 持有，不写 patch（不污染 d，避免 React Flow 重渲）。
   *  默认「全部」，用户切换后只在当前节点 lifespan 内生效。 */
  const [sourceFilter, setSourceFilter] = useState<WorkflowSourceFilter>("all");
  /* 节点的 workflow 绑定变化时重置 IO 状态（渲染期间
   * 调整，React 19 模式 —— 让 effect 体里不出现 setState）。 */
  const ioKey = `${d.kind}|${d.workflowId ?? ""}`;
  const [prevIoKey, setPrevIoKey] = useState(ioKey);
  if (ioKey !== prevIoKey) {
    setPrevIoKey(ioKey);
    setWfIO(null);
    setWfModes(null);
    setWfParamMap(null);
    setWfIOLoading(false);
  }
  useEffect(() => {
    if (!supportsWorkflowIo(d.kind) || d.workflowId === undefined || d.workflowId === "") {
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      if (d.workflowId === undefined || d.workflowId === "") {
        return;
      }
      /* `detailFull` 而非 `detail`：运行期表单与画布节点都要**富化后**的 workflowIO
       * （type / defaultValue / label / nodeTitle / classType 服务端按 raw_inputs 回查补齐）。
       * `detail` 直读 DB 原始列，type 缺失会让控件退化成单行文本框、显示名停在机器名
       * （ISSUE #349）。两条链路必须吃同一份富化结果，否则「改了看着没生效」。 */
      setWfIOLoading(true);
      void vanillaApi.workflow.detailFull
        .query({ id: d.workflowId })
        .then((tpl) => {
          const tplReady = Boolean(tpl);
          if (!alive || !tplReady) {
            return;
          }
          applyWorkflowDetail(tpl, patch, {
            setWfIO,
            setWfModes,
            setWfParamMap,
          });
        })
        .catch(() => {
          if (alive) {
            setWfIO(null);
          }
        })
        .finally(() => {
          if (alive) {
            setWfIOLoading(false);
          }
        });
    }, 0);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    /* `patch` 是把映射写回节点的唯一通道，也是稳定引用（父级 `useCallback([id, setNodes])`）
     * ⇒ 写进依赖不改变「只在 workflow 变化时写一次」这个触发点；补上它就不再需要压
     * `react/exhaustive-deps`（`react/rule-suppression`）。 */
  }, [d.kind, d.workflowId, patch]);

  /* IO 加载完成后用工作流的默认值给动态表单播种一次，好让
   * 表单完整填充（而不是空白），且生成 payload 带上
   * 每个暴露针脚的当前值。只有工作流变化时才重新播种。 */
  const seededFor = useRef<string | null>(null);
  /* 「重置播种标记」的**唯一出口**：ref 由本 hook 拥有，下游（回调簇 / 生成面板）只拿得到
   * 这个函数。直接给它们 ref 对象去写 `current` 会被 `react/immutability` 判成「改别人的
   * props」（#6444 清账批）—— 而「谁能改这把 ref」本来也只该有一处。 */
  const resetSeededFor = useCallback(() => {
    seededFor.current = null;
  }, []);
  useEffect(() => {
    if (!supportsWorkflowIo(d.kind) || !wfIO) {
      return;
    }
    if (seededFor.current === d.workflowId) {
      return;
    }
    seededFor.current = d.workflowId ?? null;
    const reconciled = reconcileInputValues(wfIO, d.workflowInputs ?? {});
    patch({ workflowInputs: reconciled });
    /* 依赖全写齐：`patch` 与 `seededFor`（ref）都是稳定引用，`d.workflowInputs` 只在
     * 它本身被 patch 时才换引用 —— 而那时 `seededFor` 的「一个 workflowId 只播一次」
     * 守卫会立刻放行，不产生额外写入。原先靠 `oxlint-disable` 压规则
     * （`react/rule-suppression`），现在靠守卫本身把语义说清。 */
  }, [wfIO, d.kind, d.workflowId, d.workflowInputs, patch]);

  /* Issue 1: 当「模型标签 / 来源」筛选变化导致当前已选
   *  工作流掉出过滤列表时，把参数清空回节点初始态（与显式换工作流语义一致）。
   *  复用 WorkflowNode 同款过滤谓词（sourceFilter + modelFilter）。wfList 为空
   *  视为「仍在加载」而非「被过滤」，避免挂载瞬间误清空已选工作流。 */
  useEffect(() => {
    if (
      (d.kind !== "workflow" && d.kind !== "picture") ||
      d.workflowId === undefined ||
      d.workflowId === ""
    ) {
      return;
    }
    if (wfList.length === 0) {
      return;
    }
    const workflowId = d.workflowId;
    // 延出 effect 体（React 19 规则：effect 内不得
    // 同步 setState）。
    const t = setTimeout(() => {
      if (!isWorkflowStillVisible(wfList, workflowId, sourceFilter, modelFilter)) {
        seededFor.current = null;
        setWfModes(null);
        patch({
          workflowId: undefined,
          workflowName: undefined,
          workflowTaskType: undefined,
          workflowInputs: {},
          paramMap: undefined,
          workflowSinkId: undefined,
        });
      }
    }, 0);
    return () => {
      clearTimeout(t);
    };
    /* 触发点仍是「筛选条件 / 节点身份」：`patch` 是稳定引用（父级 `useCallback([id, setNodes])`），
     * `seededFor` 是 ref；`d` 只取它的两个稳定字段（`kind` / `workflowId`）—— 挂整个 `d`
     * 会让每次节点数据变动都重跑一遍 `setTimeout(0)` 的重置。补 `patch` 后不再压规则。 */
  }, [modelFilter, sourceFilter, wfList, d.kind, d.workflowId, patch]);

  return {
    wfList,
    wfListLoading,
    modelTagLib,
    modelFilter,
    setModelFilter,
    wfIO,
    wfIOLoading,
    wfParamMap,
    wfModes,
    setWfModes,
    sourceFilter,
    setSourceFilter,
    seededFor,
    resetSeededFor,
  };
}
