"use client";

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
import { useWorkflowImport } from "./use-workflow-import";
import { useWorkflowBatch } from "./use-workflow-batch";
import type { WorkflowLibraryController } from "./use-workflow-library-parts";
import {
  usePatchModelTagsWithRefresh,
  useManualRefreshFeedback,
  LIST_STALL_MS,
} from "./use-workflow-library-parts";

export type { WorkflowLibraryController };
export { LIST_STALL_MS };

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
     * 错误展示一律读 `listQ.error`。在飞 promise 原样返回：手动刷新的转圈 / 成功提示据此判落地。 */
    const pending = listQ.refetch();
    void pending.catch((error: unknown) => {
      // oxlint-disable-next-line no-console -- 客户端日志口：console 由 LogProvider 拦截进应用日志面板（规范 07 §7.6）
      console.warn("[WorkflowLibrary] 工作流列表拉取失败:", errorMessage(error, "未知错误"));
    });
    return pending;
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
    void loadRef.current();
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
  /** 重试：清 actionError（§17.5.4）；转圈与成功提示见 `useManualRefreshFeedback`。 */
  const { refresh, refreshing } = useManualRefreshFeedback(load, toast, setActionError);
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
          await queryClient.invalidateQueries({ queryKey: trpc.workflow.list.queryKey() });
          void load();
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
    refreshing,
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
