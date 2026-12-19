"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */

/**
 * WorkflowLibrary 的业务逻辑层（规范 17 §17.2 第②层）：列表/标签查询与同步、三级筛选 + 搜索、删除/下载/同步/载入四个动作（复用 `useWorkflowActions`）、导入面板
 * 状态（复用 `useWorkflowImport`）、编辑器与模型管理弹层开关。视图只消费 controller
 * （不碰 tRPC、不算规则）。错误通道按 §17.5.4 分 `actionError`（用户重试才清）与`loadError`（重新拉取成功即消）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { readStorageItem, writeStorageItem } from "~/lib/browser-storage";
import { errorMessage, errorText } from "~/lib/error-message";
import { listWorkflowRuns } from "~/lib/workflow/workflow-run-store";
import type { ModelTagSummary } from "~/lib/workflow/workflow-list-types";
import { useTRPC } from "~/trpc/react";
import { useItemAction } from "~/components/ui/use-item-action";
import { runAsyncAction } from "~/lib/async-action";

import { useToast } from "../../ToastProvider";
import {
  countBySource,
  countByType,
  deriveLocalRootsHint,
  filterPending,
  filterWorkflows,
  type PendingRow,
  type SortBy,
  type WorkflowSource,
  type WorkflowTypeCategory,
  WORKFLOW_SOURCES,
  WORKFLOW_TYPE_CATEGORIES,
  type WorkflowRow,
} from "../workflow-library-config";
import { withEnabledState } from "../workflow-library-row-state";
import { useWorkflowActions } from "./use-workflow-actions";
import type { LocalConflictChoice, LocalConflictDialogState } from "./use-workflow-actions";
import type { WorkflowJsonDiff } from "~/lib/workflow/workflow-json-diff";
import { useWorkflowImport } from "./use-workflow-import";
import { useWorkflowBatch } from "./use-workflow-batch";

/** 列表首次拉取超过这个时长仍未返回，就认为「等太久了」：视图据此把
 *  「加载中」换成可重试的提示，而不是让用户对着空列表猜（见 hook 内注释）。 */
export const LIST_STALL_MS = 8000;

export type WorkflowLibraryController = {
  /* 错误：动作失败（不会自动消失） */
  actionError: string | null;
  /* 批量动作（#5733）：选择集 + 逐条汇总成败的批量编排 */
  batchApplyTags: (tagNames: ReadonlyArray<string>) => Promise<void>;
  batchBusy: boolean;
  batchClearSelection: () => void;
  batchDeleteSelected: () => Promise<void>;
  batchDownloadManifest: (format: "json" | "txt") => void;
  batchSelectedIds: ReadonlySet<string>;
  batchSelectedRows: Array<WorkflowRow>;
  batchSelectMany: (ids: ReadonlyArray<string>) => void;
  batchSetEnabled: (enabled: boolean) => Promise<void>;
  batchToggleSelected: (id: string) => void;
  /* 忙碌标志（由 `useItemAction` 给：id + 「这一条忙不忙」的判据） */
  bundleBusy: string | null;
  cancelDelete: () => void;
  closeConflict: () => void;
  closeImport: () => void;
  closeOnlineCopyConfirm: () => void;
  confirmDelete: (id: string) => Promise<void>;
  /** 转本地同名冲突对话（ISSUE #5659）。 */
  conflictDialog: LocalConflictDialogState | null;
  deleting: boolean;
  /* 弹层开关 */
  editingId: string | null;
  /** 磁盘工作流一键转官方（#5394）：解除磁盘跟踪，origin=official。 */
  handleConvertToOfficial: (id: string, name: string) => Promise<void>;
  /** 磁盘工作流一键转云端（ISSUE #4372 / #5394）：解除磁盘跟踪，原文件变未载入。 */
  handleConvertToOnline: (id: string, name: string) => Promise<void>;
  handleDeleteClick: (id: string, name: string) => void;
  handleDownload: (id: string, name: string) => Promise<void>;
  handleEdit: (id: string) => void;
  /** 关闭画布编辑器：清 editingId 并失效该工作流的详情缓存（ISSUE #288）。 */
  handleEditorClose: () => void;
  handleExportForLocalEdit: (id: string, name: string) => Promise<void>;
  handleLoadPending: (pending: PendingRow) => Promise<void>;
  /** 打开本机下载目录（#6221）：下载由应用发起，用户看不到浏览器的下载记录。 */
  handleOpenDownloadDir: () => Promise<void>;
  handlePublishToOnline: (id: string, name: string) => Promise<void>;
  handleResync: (id: string, name: string) => Promise<void>;
  /** 切换启用态（#5676）：禁用后该工作流在所有选用界面消失。 */
  handleToggleEnabled: (id: string, enabled: boolean) => Promise<void>;
  importState: ReturnType<typeof useWorkflowImport>;
  isBundleBusy: (id: string) => boolean;
  isConvertBusy: (id: string) => boolean;
  isExportBusy: (id: string) => boolean;
  isPublishBusy: (id: string) => boolean;
  isResyncBusy: (id: string) => boolean;
  isToggleEnabledBusy: (id: string) => boolean;
  /* 动作 */
  load: () => void;
  /* 错误：列表拉取失败（重新拉取成功即消失） */
  loadError: string | null;
  /* 列表仍在首次拉取中（未失败、未拿到数据）。视图据此区分「加载中」与
   * 「真的没有」——否则加载卡住时界面显示的是「未找到匹配的工作流」，
   * 用户看到的是「工作流没了」。 */
  loading: boolean;
  /** 模型标签变更后重新拉取（标签管理弹层关闭时由视图调用）。 */
  loadModelTags: () => void;
  /* 首次拉取超时：服务在响应（HTTP 层通），但 tRPC 查询迟迟不 resolve。
   * 视图据此给可操作出口（重试 + 打开日志面板），不再无限转圈。 */
  loadStalled: boolean;
  /* 空列表时「为什么是空」的出口：本地工作流目录一个都没解析到 / 全部不可访问 /
   * 目录里没有工作流文件。服务端一直在返回 localRoots，此前前端把它丢掉了，
   * 于是空态只能说「还没有工作流」——用户看到的是「工作流全没了」。 */
  localRootsHint: string | null;
  modelFilter: string;
  modelTagBuiltinEditable: boolean;
  /** 模型标签（用于模型筛选页签；含模式占用明细，ISSUE #4102）。 */
  modelTags: Array<ModelTagSummary>;
  /** 发布/转官方同名覆盖确认（#5732）。 */
  onlineCopyConfirm: {
    action: "convert" | "convertOfficial" | "publish";
    diff: WorkflowJsonDiff | null;
    id: string;
    name: string;
    origin: "official" | "cloud";
    target: {
      id: string;
      name: string;
      origin: "official" | "cloud";
      updatedAt?: Date | string | null;
    };
  } | null;
  /** 持久化模型标签绑定。返回 `null` = 成功，否则为失败文案（弹窗就地展示）。 */
  patchModelTags: (id: string, names: Array<string>) => Promise<string | null>;
  /** 持久化工作流类型（modes + defaultMode，defaultMode 回写 taskType）。 */
  patchModes: (id: string, modes: Array<string>, defaultMode: string) => Promise<void>;
  /** 整体落库 paramMap（详情预览拖线改对外参数落点）。 */
  patchParamMap: (id: string, paramMap: Record<string, unknown>) => Promise<void>;
  /** 整体落库 workflowIO（详情预览的 seed「控件后行为」等参数级配置）。 */
  patchWorkflowIO: (id: string, workflowIO: Record<string, unknown>) => Promise<void>;
  /* 删除确认 */
  pendingDelete: { id: string; name: string } | null;
  /** 单个待载入项的「载入中」标志 —— 列表按 id 查表。 */
  pendingLoading: Record<string, boolean>;
  /** 过滤后的本地待载入项。 */
  pendingRows: Array<PendingRow>;
  refresh: () => void;
  resolveConflict: (choice: LocalConflictChoice) => Promise<void>;
  resolveOnlineCopyConfirm: (strategy: "overwrite" | "create-new") => Promise<void>;
  resyncBusy: string | null;
  /* 筛选 / 搜索状态 */
  search: string;
  /* 选择 */
  selectedId: string | null;
  selectedRow: WorkflowRow | null;
  setEditingId: (id: string | null) => void;
  setModelFilter: (value: string) => void;
  setSearch: (value: string) => void;
  setSelectedId: (id: string | null) => void;
  setShowModelManager: (value: boolean) => void;
  setSortBy: (value: SortBy) => void;
  setSortDir: (value: "asc" | "desc") => void;
  setSourceFilters: (value: Array<WorkflowSource>) => void;
  setTypeFilters: (value: Array<WorkflowTypeCategory>) => void;
  showAnimePack: boolean;
  showImport: boolean;
  showModelManager: boolean;
  sortBy: SortBy;
  sortDir: "asc" | "desc";
  sourceCounts: ReturnType<typeof countBySource>;
  sourceFilters: Array<WorkflowSource>;
  toggleAnimePack: () => void;
  toggleImport: () => void;
  typeCounts: ReturnType<typeof countByType>;
  typeFilters: Array<WorkflowTypeCategory>;
  /** 过滤后的已载入工作流。 */
  workflows: Array<WorkflowRow>;
};

function useListStall(awaitingData: boolean, hasData: boolean, isError: boolean) {
  const [loadStalled, setLoadStalled] = useState(false);
  useEffect(() => {
    if (!awaitingData || hasData) {
      return;
    }
    const timer = setTimeout(() => {
      setLoadStalled(true);
    }, LIST_STALL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [awaitingData, hasData]);
  useEffect(() => {
    if (!hasData && !isError) {
      return;
    }
    const timer = setTimeout(() => {
      setLoadStalled(false);
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [hasData, isError]);
  return loadStalled;
}
const SORT_BY_KEY = "workflow-library-sort-by:v1";
const SORT_DIR_KEY = "workflow-library-sort-dir:v1";

/** 列表数据与全部交互状态 —— 见文件头注释的分层说明。 */
/** 绑定模型标签并让标签库跟着刷新（#4102 / #6221 抽出）。
 *
 *  两件事必须同批：「绑定」成功之后标签的**占用计数**才会变，而标签库是另一条
 *  查询（`workflowModel.list`）—— 不 refetch 的话筛选页签上的数字停在旧值，
 *  用户会以为绑定没生效。抽成独立 hook 是为了让 `useWorkflowLibrary` 本身留在
 *  函数长度硬闸（§12.13 / 400 行）之内，不做别的抽象。 */
function usePatchModelTagsWithRefresh(
  actions: ReturnType<typeof useWorkflowActions>,
  tagsQuery: { refetch: () => Promise<unknown> },
) {
  return useCallback(
    async (id: string, names: Array<string>) => {
      const failure = await actions.patchModelTags(id, names);
      void tagsQuery.refetch();
      return failure;
    },
    [actions, tagsQuery],
  );
}
export function useWorkflowLibrary(): WorkflowLibraryController {
  const toast = useToast();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  /* 管理页看全量（含停用行），否则关掉后就没法再开启（#5676）。 */
  const stableOpts = { refetchOnWindowFocus: false, staleTime: 30_000 } as const;
  const listQ = useQuery(trpc.workflow.list.queryOptions({ includeDisabled: true }, stableOpts));
  const tagsQ = useQuery(trpc.workflowModel.list.queryOptions(undefined, stableOpts));
  const createMut = useMutation(trpc.workflow.create.mutationOptions());
  const updateMut = useMutation(trpc.workflow.update.mutationOptions());
  const deleteMut = useMutation(trpc.workflow.delete.mutationOptions());
  const resyncMut = useMutation(trpc.workflow.resync.mutationOptions());
  const convertMut = useMutation(trpc.workflow.convertToOnline.mutationOptions());
  const convertOfficialMut = useMutation(trpc.workflow.convertToOfficial.mutationOptions());
  const publishMut = useMutation(trpc.workflow.publishToOnline.mutationOptions());
  const setEnabledMut = useMutation(trpc.workflow.setEnabled.mutationOptions());
  const exportMut = useMutation(trpc.workflow.exportForLocalEdit.mutationOptions());
  const [workflows, setWorkflows] = useState<Array<WorkflowRow>>([]);
  const [localPending, setLocalPending] = useState<Array<PendingRow>>([]);
  const [search, setSearch] = useState("");
  /* 多选筛选（#6534）：默认全勾 = 显示全部（等价旧「全部」）。 */
  const [sourceFilters, setSourceFilters] = useState<Array<WorkflowSource>>([...WORKFLOW_SOURCES]);
  const [typeFilters, setTypeFilters] = useState<Array<WorkflowTypeCategory>>([
    ...WORKFLOW_TYPE_CATEGORIES,
  ]);
  const [modelFilter, setModelFilter] = useState<string>("all");
  const [sortBy, setSortByState] = useState<SortBy>(() => {
    const raw = readStorageItem(SORT_BY_KEY);
    const allowed = ["createdAt", "updatedAt", "recentRun", "name", "source", "taskType"] as const;
    return allowed.find((v) => v === raw) ?? "createdAt";
  });
  const [sortDir, setSortDirState] = useState<"asc" | "desc">(() => {
    const raw = readStorageItem(SORT_DIR_KEY);
    return raw === "asc" || raw === "desc" ? raw : "desc";
  });
  const setSortBy = useCallback((value: SortBy) => {
    setSortByState(value);
    writeStorageItem(SORT_BY_KEY, value);
  }, []);
  const setSortDir = useCallback((value: "asc" | "desc") => {
    setSortDirState(value);
    writeStorageItem(SORT_DIR_KEY, value);
  }, []);
  const [showModelManager, setShowModelManager] = useState(false);
  /* 漫剧推荐包面板（#5265）：与导入弹窗分开的独立入口，避免打开时被弹窗遮住。 */
  const [showAnimePack, setShowAnimePack] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /* §17.5.4：动作错误与加载错误分两条通道，否则后台刷新会把失败提示吞掉。
   *  `loadError` 直接由查询自身持有的 error 派生 —— react-query 重新拉取成功
   *  就会把它清掉，不需要我们自己记状态（自己记反而会和真实查询态漂移）。 */
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(() => {
    /* refetch 在 tRPC 抛错时可能 reject、也可能 resolve 一个带 error 的结果
     * （取决于 throwOnError 配置），故这里只负责打日志 + 兜底触发一次重试，
     * 错误展示一律读 `listQ.error`。 */
    void listQ.refetch().catch((error: unknown) => {
      // oxlint-disable-next-line no-console -- 客户端日志口：console 由 LogProvider 拦截进应用日志面板（规范 07 §7.6）
      console.warn("[WorkflowLibrary] 工作流列表拉取失败:", errorMessage(error, "未知错误"));
    });
  }, [listQ]);

  const loadModelTags = useCallback(() => {
    tagsQ.refetch().catch(() => undefined);
  }, [tagsQ]);

  /* 首次拉取只跑一次。依赖 `load` / `loadModelTags` 会失效 —— 它们都依赖
   * `useQuery` 返回的对象，而那个对象**每次渲染都是新引用** ⇒「effect 跑一次」
   * 变成「每渲染一次跑一次」⇒ 反复 refetch ⇒ 数据到达又触发渲染 ⇒ 自激。
   * 实测工作流库静置时 `workflow.list` 每秒约 21 次（ISSUE #1803）。
   * 两个 loader 收进 ref 取最新一份；effect 只依赖 `[]`。 */
  const loadRef = useRef(load);
  const loadModelTagsRef = useRef(loadModelTags);
  useEffect(() => {
    loadRef.current = load;
    loadModelTagsRef.current = loadModelTags;
  });
  useEffect(() => {
    loadRef.current();
    loadModelTagsRef.current();
  }, []);

  const loadStalled = useListStall(
    listQ.isLoading || listQ.isFetching,
    !!listQ.data,
    listQ.isError,
  );

  /** react-query 的数据要落进本地 state（列表是乐观更新 + 服务端回填混合）。
   *  用快照比对避免同一份数据反复 setState。 */
  const lastSyncedRef = useRef<string>("");
  useEffect(() => {
    if (!listQ.data) {
      return;
    }
    const snapshot = JSON.stringify({
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      wf: listQ.data.workflows ?? [],
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      pend: listQ.data.localPending ?? [],
    });
    if (snapshot === lastSyncedRef.current) {
      return;
    }
    lastSyncedRef.current = snapshot;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    setWorkflows(listQ.data.workflows ?? []);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    setLocalPending(listQ.data.localPending ?? []);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    for (const workflow of listQ.data.workflows ?? []) {
      if (
        workflow.diskRenamed &&
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
        workflow.diskRenamedTo !== undefined &&
        workflow.diskRenamedTo !== null &&
        workflow.diskRenamedTo !== ""
      ) {
        toast.success("已自动重新链接", workflow.diskRenamedTo);
      }
    }
  }, [listQ.data, toast]);

  /** 空列表的「为什么是空」：判据在配置层（deriveLocalRootsHint），这里只负责
   *  在拿到数据后才给出结论（未加载完不算「空」）。 */
  const localRootsHint = useMemo(
    () => (listQ.data ? deriveLocalRootsHint(listQ.data.localRoots) : null),
    [listQ.data],
  );

  const modelTags = useMemo(() => (tagsQ.data?.tags ?? []) as Array<ModelTagSummary>, [tagsQ.data]);

  const filteredWorkflows = useMemo(() => {
    const lastRunAt: Record<string, number> = {};
    for (const run of listWorkflowRuns()) {
      const ts = run.startedAt;
      if (!Number.isFinite(ts)) {
        continue;
      }
      const prev = lastRunAt[run.workflowId] ?? 0;
      if (ts > prev) {
        lastRunAt[run.workflowId] = ts;
      }
    }
    return filterWorkflows(workflows, {
      sources: sourceFilters,
      types: typeFilters,
      model: modelFilter,
      search,
      sortBy,
      sortDir,
      lastRunAt,
    });
  }, [workflows, search, sourceFilters, typeFilters, modelFilter, sortBy, sortDir]);

  const pendingRows = useMemo(
    () =>
      filterPending(localPending, {
        model: modelFilter,
        search,
        sources: sourceFilters,
        types: typeFilters,
      }),
    [localPending, modelFilter, search, sourceFilters, typeFilters],
  );

  const sourceCounts = useMemo(
    () => countBySource(workflows, localPending),
    [workflows, localPending],
  );

  const typeCounts = useMemo(() => countByType(workflows, localPending), [workflows, localPending]);

  const selectedRow = useMemo(
    () => workflows.find((workflow) => workflow.id === selectedId) ?? null,
    [workflows, selectedId],
  );

  const [deleting, setDeleting] = useState(false);
  /* 「哪一条在下载 / 在同步」收在 `~/components/ui/use-item-action`
   *（规范 16 §16.2.4.40）：此前是该文件自持的两个 `useState<string | null>`，
   * 且**都没有防重复点**（`setXBusy(id)` 是异步落状态，同一次事件循环里连点
   * 两下读不出来）。出口的 `run` 一次给全「忙标记 + 判重入 + finally 清理」。 */
  const bundleAction = useItemAction();
  const resyncAction = useItemAction();
  const convertAction = useItemAction();
  const publishAction = useItemAction();
  const exportLocalAction = useItemAction();
  const toggleEnabledAction = useItemAction();
  /* 只写不读：载入中的标志目前只由 `useWorkflowActions` 的 finally 清理，
   * 视图尚未渲染它（保持本次「只搬不改」）。保留是为了不丢掉这条状态通道。 */
  const [pendingLoading, setPendingLoading] = useState<Record<string, boolean>>({});
  const actions = useWorkflowActions({
    setDeleting,
    setPendingDelete,
    setActionError,
    runBundle: bundleAction.run,
    runResync: resyncAction.run,
    runConvert: convertAction.run,
    runPublish: publishAction.run,
    runExportLocal: exportLocalAction.run,
    setPendingLoading,
    setWorkflows,
    load,
    updateMut,
    deleteMut,
    resyncMut,
    createMut,
    convertMut,
    convertOfficialMut,
    publishMut,
    exportMut,
  });
  const importState = useWorkflowImport({
    createMut,
    existingNames: workflows.map((w) => w.name),
    load,
  });
  const patchModelTagsAndRefreshTags = usePatchModelTagsWithRefresh(actions, tagsQ);
  const batch = useWorkflowBatch({
    applyEnabled: (id, enabled) => setEnabledMut.mutateAsync({ id, enabled }).then(() => undefined),
    patchTags: patchModelTagsAndRefreshTags,
    reload: load,
    remove: (id) => deleteMut.mutateAsync({ id }).then(() => undefined),
    rows: workflows,
    setRows: setWorkflows,
    toast,
  });
  /** 重试：由发起动作的一方清 actionError（§17.5.4）。 */
  const refresh = useCallback(() => {
    setActionError(null);
    load();
  }, [load]);
  const toggleImport = useCallback(() => {
    /* 打开走 openImport（清陈旧告警 / 错误，#4457）；关闭保持原语义。 */
    if (importState.showImport) {
      importState.setShowImport(false);
      return;
    }
    importState.openImport();
  }, [importState]);
  const closeImport = useCallback(() => {
    importState.setShowImport(false);
  }, [importState]);
  const toggleAnimePack = useCallback(() => {
    setShowAnimePack((previous) => !previous);
  }, []);
  const cancelDelete = useCallback(() => {
    setPendingDelete(null);
  }, []);
  /* 切换启用态（#5676）：成功后把本地行同步为新值，并失效 list / detail 缓存
   * —— 其它选用界面下次取数就看不到（或重新看得到）这一行。 */
  const handleToggleEnabled = useCallback(
    async (id: string, enabled: boolean) => {
      await toggleEnabledAction.run(id, async () => {
        const result = await runAsyncAction(() => setEnabledMut.mutateAsync({ id, enabled }), {
          report: setActionError,
          failureText: enabled ? "启用失败" : "停用失败",
          successText: enabled ? "已启用工作流" : "已停用工作流，所有选用界面不再提供",
        });
        if (result.ok) {
          setWorkflows((prev) => withEnabledState(prev, id, enabled));
          await queryClient.invalidateQueries({
            queryKey: trpc.workflow.list.queryKey(),
          });
          load();
        }
      });
    },
    [toggleEnabledAction, setEnabledMut, setActionError, setWorkflows, queryClient, trpc, load],
  );
  const handleDeleteClick = useCallback((id: string, name: string) => {
    setPendingDelete({ id, name });
    setSelectedId((current) => (current === id ? null : current));
  }, []);
  const handleEdit = useCallback((id: string) => {
    setEditingId(id);
  }, []);
  /* 关闭编辑器时失效该工作流的详情缓存。IO 编辑里改了默认值 / 覆盖层后，
   * 库详情（画布预览 + 参数配置）必须重拉富化 IO 才能看到新默认值；
   * react-query 的 staleTime 会让已挂载的库详情继续吃旧数据，回到库界面
   * 就表现为「默认值没更新」（ISSUE #288）。两种写入路径都覆盖：
   * 点「保存」落库的 workflowIO，以及排序等静默写。 */
  const handleEditorClose = useCallback(() => {
    const id = editingId;
    setEditingId(null);
    if (id === null || id === "") {
      return;
    }
    void queryClient.invalidateQueries(trpc.workflow.detail.queryFilter({ id }));
    void queryClient.invalidateQueries(trpc.workflow.detailFull.queryFilter({ id }));
  }, [editingId, trpc, queryClient]);
  return {
    workflows: filteredWorkflows,
    pendingRows,
    sourceCounts,
    typeCounts,
    modelTags,
    modelTagBuiltinEditable: tagsQ.data?.builtinEditable ?? false,
    search,
    setSearch,
    sourceFilters,
    setSourceFilters,
    typeFilters,
    setTypeFilters,
    modelFilter,
    setModelFilter,
    sortBy,
    setSortBy,
    sortDir,
    setSortDir,
    selectedId,
    selectedRow,
    setSelectedId,
    editingId,
    setEditingId,
    showModelManager,
    setShowModelManager,
    showAnimePack,
    toggleAnimePack,
    showImport: importState.showImport,
    toggleImport,
    closeImport,
    importState,
    pendingDelete,
    deleting,
    batchApplyTags: batch.applyTags,
    batchBusy: batch.busy,
    batchClearSelection: batch.clear,
    batchDeleteSelected: batch.deleteSelected,
    batchDownloadManifest: batch.downloadManifest,
    batchSelectMany: batch.selectMany,
    batchSelectedIds: batch.selectedIds,
    batchSelectedRows: batch.selectedRows,
    batchSetEnabled: batch.setEnabled,
    batchToggleSelected: batch.toggleSelected,
    cancelDelete,
    confirmDelete: actions.handleDelete,
    bundleBusy: bundleAction.busyId,
    resyncBusy: resyncAction.busyId,
    isBundleBusy: bundleAction.isBusy,
    isResyncBusy: resyncAction.isBusy,
    isConvertBusy: convertAction.isBusy,
    isExportBusy: exportLocalAction.isBusy,
    isPublishBusy: publishAction.isBusy,
    isToggleEnabledBusy: toggleEnabledAction.isBusy,
    pendingLoading,
    actionError,
    loadError: listQ.error
      ? errorText(listQ.error, "工作流列表加载失败")
      : tagsQ.error
        ? errorText(tagsQ.error, "模型标签库加载失败")
        : null,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型已收窄为单一分支，保留字面量比较
    loading: listQ.isLoading && listQ.data === undefined && !listQ.isError,
    loadStalled,
    localRootsHint,
    load,
    refresh,
    loadModelTags,
    handleToggleEnabled,
    handleDeleteClick,
    handleDownload: actions.downloadJson,
    /* 与「下载」成对（#6221）：下载发起自应用内部，用户看不到浏览器那条记录。 */
    handleOpenDownloadDir: actions.openDownloadDir,
    handleResync: actions.resyncWorkflow,
    handleConvertToOnline: actions.handleConvertToOnline,
    handleConvertToOfficial: actions.handleConvertToOfficial,
    handlePublishToOnline: actions.handlePublishToOnline,
    handleExportForLocalEdit: actions.handleExportForLocalEdit,
    handleLoadPending: actions.handleLoadPending,
    /* 转本地同名冲突对话（ISSUE #5659）。 */
    conflictDialog: actions.conflictDialog,
    resolveConflict: actions.resolveConflict,
    closeConflict: actions.closeConflict,
    /* 发布/转官方同名覆盖确认（#5732）。 */
    onlineCopyConfirm: actions.onlineCopyConfirm,
    resolveOnlineCopyConfirm: actions.resolveOnlineCopyConfirm,
    closeOnlineCopyConfirm: actions.closeOnlineCopyConfirm,
    handleEdit,
    handleEditorClose,
    patchModes: actions.patchModes,
    patchModelTags: patchModelTagsAndRefreshTags,
    patchWorkflowIO: actions.patchWorkflowIO,
    patchParamMap: actions.patchParamMap,
  };
}
