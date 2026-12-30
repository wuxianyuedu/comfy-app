"use client";

import { useCallback, useState } from "react";
import type { ModelTagSummary } from "~/lib/workflow/workflow-list-types";
import type {
  countBySource,
  countByType,
  PendingRow,
  SortBy,
  WorkflowSource,
  WorkflowTypeCategory,
  WorkflowRow,
} from "../workflow-library-config";
import type {
  useWorkflowActions,
  LocalConflictChoice,
  LocalConflictDialogState,
} from "./use-workflow-actions";
import type { WorkflowJsonDiff } from "~/lib/workflow/workflow-json-diff";
import type { useWorkflowImport } from "./use-workflow-import";

export type WorkflowLibraryController = {
  /* 错误：动作失败（不会自动消失） */
  actionError: string | null;
  /* 批量动作（相关记录）：选择集 + 逐条汇总成败的批量编排 */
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
  clearFilters: () => void;
  closeConflict: () => void;
  closeImport: () => void;
  closeOnlineCopyConfirm: () => void;
  confirmDelete: (id: string) => Promise<void>;
  /** 转本地同名冲突对话（相关记录）。 */
  conflictDialog: LocalConflictDialogState | null;
  deleting: boolean;
  /* 弹层开关 */
  editingId: string | null;
  /** 磁盘工作流一键转官方（相关记录）：解除磁盘跟踪，origin=official。 */
  handleConvertToOfficial: (id: string, name: string) => Promise<void>;
  /** 磁盘工作流一键转云端（相关记录 / 相关记录）：解除磁盘跟踪，原文件变未载入。 */
  handleConvertToOnline: (id: string, name: string) => Promise<void>;
  handleDeleteClick: (id: string, name: string) => void;
  handleDownload: (id: string, name: string) => Promise<void>;
  handleEdit: (id: string) => void;
  /** 关闭画布编辑器：清 editingId 并失效该工作流的详情缓存（相关记录）。 */
  handleEditorClose: () => void;
  handleExportForLocalEdit: (id: string, name: string) => Promise<void>;
  handleLoadPending: (pending: PendingRow) => Promise<void>;
  /** 打开本机下载目录（相关记录）：下载由应用发起，用户看不到浏览器的下载记录。 */
  handleOpenDownloadDir: () => Promise<void>;
  handlePublishToOnline: (id: string, name: string) => Promise<void>;
  handleResync: (id: string, name: string) => Promise<void>;
  /** 切换启用态（相关记录）：禁用后该工作流在所有选用界面消失。 */
  handleToggleEnabled: (id: string, enabled: boolean) => Promise<void>;
  hasActiveFilters: boolean;
  importState: ReturnType<typeof useWorkflowImport>;
  isBundleBusy: (id: string) => boolean;
  isConvertBusy: (id: string) => boolean;
  isExportBusy: (id: string) => boolean;
  isPublishBusy: (id: string) => boolean;
  isResyncBusy: (id: string) => boolean;
  isToggleEnabledBusy: (id: string) => boolean;
  libraryEmpty: boolean;
  /* 动作 */
  load: () => Promise<unknown>;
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
  /** 模型标签（用于模型筛选页签；含模式占用明细，相关记录）。 */
  modelTags: Array<ModelTagSummary>;
  /** 发布/转官方同名覆盖确认（相关记录）。 */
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
  /** 手动刷新进行中：工具栏 ↻ 据此持续转圈并禁用防重复点。 */
  refreshing: boolean;
  resolveConflict: (choice: LocalConflictChoice) => Promise<void>;
  resolveOnlineCopyConfirm: (strategy: "overwrite" | "create-new") => Promise<void>;
  resyncBusy: string | null;
  /* 筛选 / 搜索状态 */
  search: string;
  /* 选择 */
  selectedHiddenByFilter: boolean;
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

/** 列表数据与全部交互状态 —— 见文件头注释的分层说明。 */
/** 绑定模型标签并让标签库跟着刷新（相关记录 / 相关记录抽出）。
 *
 *  两件事必须同批：「绑定」成功之后标签的**占用计数**才会变，而标签库是另一条
 *  查询（`workflowModel.list`）—— 不 refetch 的话筛选页签上的数字停在旧值，
 *  用户会以为绑定没生效。抽成独立 hook 是为了让 `useWorkflowLibrary` 本身留在
 *  函数长度硬闸（§12.13 / 400 行）之内，不做别的抽象。 */
export function usePatchModelTagsWithRefresh(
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

/** 手动刷新（工具栏 ↻ / 提示条「重试」）的反馈通道：
 *  - `refreshing` 在请求真正落地前恒为 true —— 视图据此让按钮持续转圈并防重复点；
 *  - 拉取成功才提示一次「刷新成功」—— 失败不再补一条 toast，
 *    错误由 `loadError` 横幅承担说明（§17.5.4 的错误通道）。
 *  抽成独立 hook：`useWorkflowLibrary` 已贴着函数长度棘轮的存量线，不能再变长。 */
export function useManualRefreshFeedback(
  load: () => Promise<{ error?: unknown }>,
  toast: { success: (title: string, description?: string) => string },
  clearActionError: (value: null) => void,
) {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(() => {
    clearActionError(null);
    setRefreshing(true);
    void load().then(
      (result) => {
        setRefreshing(false);
        if (!result.error) {
          toast.success("刷新成功", "工作流列表已更新");
        }
      },
      () => {
        setRefreshing(false);
      },
    );
  }, [clearActionError, load, toast]);
  return { refresh, refreshing };
}

/** 列表首次拉取超过这个时长仍未返回，就认为「等太久了」：视图据此把
 *  「加载中」换成可重试的提示，而不是让用户对着空列表猜（见 hook 内注释）。 */
export const LIST_STALL_MS = 8000;
