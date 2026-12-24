"use client";

import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import type {
  WorkflowDetail,
  WorkflowIOParam,
} from "~/components/studio/workflow/workflow-types.ts";
import { clearWorkflowCache, type WorkflowSubgraphStackEntry } from "./workflow-detail-cache";
import { useWorkflowDetailFetcher } from "./use-workflow-detail-fetcher";

export type WorkflowDetailLoaderArgs = {
  detail: WorkflowDetail | null;
  detailRef: RefObject<WorkflowDetail | null>;
  latestRequestIdRef: RefObject<number>;
  setDetail: Dispatch<SetStateAction<WorkflowDetail | null>>;
  setError: Dispatch<SetStateAction<string>>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  setParamMap: Dispatch<SetStateAction<Record<string, unknown>>>;
  setRootWorkflowName: Dispatch<SetStateAction<string>>;
  /** 非致命的下钻错误：保持**父**图可见（不闪一下工作流库）。 */
  setSubgraphError: Dispatch<SetStateAction<string>>;
  setSubgraphLoading: Dispatch<SetStateAction<boolean>>;
  setSubgraphRawContext: Dispatch<
    SetStateAction<{ parentRawJson: unknown; subUid: string } | null>
  >;
  setSubgraphStack: Dispatch<SetStateAction<Array<WorkflowSubgraphStackEntry>>>;
  setWorkflowIO: (
    updater:
      | Record<string, WorkflowIOParam>
      | ((prev: Record<string, WorkflowIOParam>) => Record<string, WorkflowIOParam>),
  ) => void;
  workflowId: string;
};

/**
 * 持有工作流详情加载 + 子图下钻/返回导航的逻辑。
 */
export function useWorkflowDetailLoader({
  workflowId,
  detail,
  detailRef,
  latestRequestIdRef,
  setDetail,
  setLoading,
  setError,
  setParamMap,
  setWorkflowIO,
  setSubgraphStack,
  setRootWorkflowName,
  setSubgraphLoading,
  setSubgraphRawContext,
  setSubgraphError,
}: WorkflowDetailLoaderArgs) {
  /* 子图栈的镜像引用：用于在 state updater 之外读取最新值（避免在 updater 里
   *  排副作用 —— React StrictMode 会双调用 updater，导致重复发请求）。所有栈
   *  变更都走 updateStack，保证镜像与 state 同步。 */
  const stackRef = useRef<Array<WorkflowSubgraphStackEntry>>([]);
  /* 卸载判活（ISSUE #4288）：进/出子图的 setTimeout(0) → fetchDetail 链，
   * 若同一拍内组件已卸载，就不再发出请求、也不把结果写进已消失的界面。 */
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  const updateStack = useCallback(
    (
      updater:
        | Array<WorkflowSubgraphStackEntry>
        | ((prev: Array<WorkflowSubgraphStackEntry>) => Array<WorkflowSubgraphStackEntry>),
    ) => {
      setSubgraphStack((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        stackRef.current = next;
        return next;
      });
    },
    [setSubgraphStack],
  );

  /* 调用方传入的是「已经拼接好的宿主链」（如顶层 "4"、嵌套子图 "4:5"，
   *  与 comfy-cli 展开后的节点 id 口径一致）。这里只负责追加，切勿再把 prev
   *  拼到前面，否则嵌套层会双重前缀、坐标全部退回原始值。 */
  const pushSubgraphStack = useCallback(
    (uid: string, name: string, nodeId: string) => {
      updateStack((prev) => [...prev, { uid, name, nodeId }]);
    },
    [updateStack],
  );

  /* 只更新 detail / paramMap / workflowIO / 顶层根名，不碰子图栈。
   *  后台刷新与冷路径共用，避免重复的 set-state 块。 */
  const applyDetailState = useCallback(
    (data: WorkflowDetail, isSubgraph: boolean) => {
      setDetail(data);
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      setParamMap(data.paramMap ?? {});
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      setWorkflowIO(data.workflowIO ?? {});
      if (!isSubgraph) {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        setRootWorkflowName((prev) => prev ?? data.name ?? "");
      }
    },
    [setDetail, setParamMap, setWorkflowIO, setRootWorkflowName],
  );

  /* 在 applyDetailState 基础上，下钻分支把新层级压入子图栈。 */
  const commitDetail = useCallback(
    (
      data: WorkflowDetail,
      isSubgraph: boolean,
      o?: { hostNodeId?: string; parentTitle?: string; subgraphUid?: string },
    ) => {
      applyDetailState(data, isSubgraph);
      if (isSubgraph && o?.subgraphUid !== undefined && o.subgraphUid !== "") {
        pushSubgraphStack(
          o.subgraphUid,
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
          o.parentTitle ?? data.name ?? "子工作流",
          o.hostNodeId ?? "",
        );
      }
    },
    [applyDetailState, pushSubgraphStack],
  );

  const fetchDetail = useWorkflowDetailFetcher({
    applyDetailState,
    commitDetail,
    detail,
    detailRef,
    latestRequestIdRef,
    setError,
    setLoading,
    setSubgraphError,
    setSubgraphLoading,
    setSubgraphRawContext,
    workflowId,
  });

  /* 顶栏强制重载按钮触发的入口：清本应用缓存命名空间 + 让任何 in-flight fetch
   *  作废，再以 bust 重新拉（服务器 LRU 也被穿透）。 */
  const forceReloadDetail = useCallback(
    (
      hostNodeId = "",
      /** 静默模式：不把编辑器打成 loading、不清空当前 detail。用于「重置布局」
       *  这类主动重拉——新数据到了自然会替换，画布不该整屏闪一下 loading。 */
      silent = false,
    ) => {
      clearWorkflowCache();
      latestRequestIdRef.current++;
      setError("");
      if (!silent) {
        setDetail(null);
        setLoading(true);
        setSubgraphLoading(false);
      }
      void fetchDetail({ bust: true, hostNodeId });
    },
    [fetchDetail, latestRequestIdRef, setError, setDetail, setLoading, setSubgraphLoading],
  );

  useEffect(() => {
    /* 编辑器实例被复用到另一个 workflow 时重置面包屑状态，避免旧根名 / 子图栈
     *  在新 fetch 落地前短暂闪现。 */
    updateStack([]);
    setRootWorkflowName("");
    setDetail(null);
    setError("");
    void fetchDetail();
    /* 职责仍是「换了一条工作流就整块重建」：`fetchDetail` / `updateStack` 都是
     * `useCallback`（它们的依赖里没有逐渲染变化的值），四个 setter 是 setState ——
     * 全是稳定引用，写进依赖不改变触发时机；原先靠 `oxlint-disable` 压
     * `react/exhaustive-deps`（`react/rule-suppression`）。 */
  }, [workflowId, fetchDetail, updateStack, setDetail, setError, setRootWorkflowName]);

  /* 进入子图：先同步亮出 loading 覆盖层，再用 setTimeout 把新 detail 推到下一个
   *  macrotask，让 React 18 先提交覆盖层再替换 detail。点击展开直接跳进子图。 */
  const onEnterSubgraph = useCallback(
    (
      nodeId: string,
      uid: string,
      parentTitle: string,
      /** 上一层的宿主链（顶层下钻为空串）。嵌套子图拼成 `4:5`，与拖拽落库用的
       *  runtimeNodeId 口径一致。 */
      parentHostId = "",
    ) => {
      /* IO 编辑态跨层保留：子图本身没有独立 IO 契约，但父工作流的对外参数可能落在
       *  子图内部节点上（`LoadImage.image` / `PrimitiveInt.value`…）。下钻后仍可
       *  勾选，作者才能把内部参数接进父工作流对外参数；勾选时画布带上宿主节点 id，
       *  运行期据此把内部节点 id 还原成 comfy-cli 展开后的 `宿主id:内部id`。 */
      setSubgraphError("");
      setSubgraphLoading(true);
      const hostChain = [parentHostId, nodeId].filter(Boolean).join(":");
      setTimeout(() => {
        if (aliveRef.current) {
          void fetchDetail({
            subgraphUid: uid,
            parentTitle,
            hostNodeId: hostChain,
          });
        }
      }, 0);
    },
    [fetchDetail, setSubgraphError, setSubgraphLoading],
  );

  /* 退出一层子图：回退子图栈并重拉对应层级。回退逻辑在 updater 之外做，
   *  避免 StrictMode 双调用 updater 时重复发请求。 */
  const onExitSubgraph = useCallback(() => {
    setSubgraphLoading(true);
    const current = stackRef.current;
    if (current.length === 0) {
      return;
    }
    const next = current.slice(0, -1);
    updateStack(next);
    const parent = next.at(-1);
    if (parent) {
      /* 回到上一层同样带上它自己的宿主链：上一层若是子图内部视图，坐标也存成
       *  `宿主:内部`，不带前缀会退回原始坐标。 */
      setTimeout(() => {
        if (aliveRef.current) {
          void fetchDetail({
            subgraphUid: parent.uid,
            parentTitle: parent.name,
            hostNodeId: parent.nodeId,
          });
        }
      }, 0);
    } else {
      setTimeout(() => {
        if (aliveRef.current) {
          void fetchDetail();
        }
      }, 0);
    }
  }, [fetchDetail, updateStack, setSubgraphLoading]);

  return {
    pushSubgraphStack,
    fetchDetail,
    forceReloadDetail,
    onEnterSubgraph,
    onExitSubgraph,
  };
}
