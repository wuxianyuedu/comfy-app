"use client";

/**
 * 工作流库的「查询与列表数据」子 hook（use-workflow-library 的拆分件）：
 * tRPC 查询 / mutation 句柄、本地列表状态、首次拉取与同步回填、加载中/超时派生。
 * 筛选派生见 use-workflow-library-filters.ts，动作编排见 use-workflow-library-actions.ts。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import { errorMessage, errorText } from "~/lib/error-message";
import type { ModelTagSummary } from "~/lib/workflow/workflow-list-types";
import { useTRPC } from "~/trpc/react";
import type { ToastContextValue } from "../../panels/ToastProvider";

import {
  deriveLocalRootsHint,
  type PendingRow,
  type WorkflowRow,
} from "../workflow-library-config";
import { LIST_STALL_MS } from "./use-workflow-library-parts";

/** 列表首次拉取超过这个时长仍未返回，就认为「等太久了」：视图据此把
 *  「加载中」换成可重试的提示，而不是让用户对着空列表猜。 */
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

export function useWorkflowLibraryQueries(toast: ToastContextValue) {
  const trpc = useTRPC();
  /* 管理页看全量（含停用行），否则关掉后就没法再开启。 */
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
  /* 动作错误与加载错误分两条通道，否则后台刷新会把失败提示吞掉。
   * `loadError` 直接由查询自身持有的 error 派生 —— react-query 重新拉取成功
   * 就会把它清掉，不需要我们自己记状态（自己记反而会和真实查询态漂移）。 */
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
  const relinkNotifiedRef = useRef<Set<string>>(new Set());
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
        const key = `${workflow.id}\0${workflow.diskRenamedTo}`;
        if (relinkNotifiedRef.current.has(key)) {
          continue;
        }
        relinkNotifiedRef.current.add(key);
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

  const loadError = listQ.error
    ? errorText(listQ.error, "工作流列表加载失败")
    : tagsQ.error
      ? errorText(tagsQ.error, "模型标签库加载失败")
      : null;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型已收窄为单一分支，保留字面量比较
  const loading = listQ.isLoading && listQ.data === undefined && !listQ.isError;

  return {
    workflows,
    setWorkflows,
    localPending,
    actionError,
    setActionError,
    tagsQ,
    modelTags,
    localRootsHint,
    loadError,
    loading,
    loadStalled,
    load,
    loadModelTags,
    createMut,
    updateMut,
    deleteMut,
    resyncMut,
    convertMut,
    convertOfficialMut,
    publishMut,
    setEnabledMut,
    exportMut,
  };
}

export type WorkflowLibraryQueries = ReturnType<typeof useWorkflowLibraryQueries>;
