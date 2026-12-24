"use client";

import { useCallback } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { withTimeout } from "~/lib/with-timeout";
import { vanillaApi } from "~/trpc/vanilla";
import type { WorkflowDetail } from "~/components/studio/workflow/workflow-types.ts";
import {
  CACHE_KEY_PREFIX,
  purgeStaleCache,
  readCache,
  writeCache,
  type WorkflowDetailResponse,
} from "./workflow-detail-cache";

function hasSubgraphUid(subgraphUid: string | undefined): subgraphUid is string {
  return subgraphUid !== undefined && subgraphUid !== "";
}

function detailCacheKey(
  workflowId: string,
  subgraphUid: string | undefined,
  hostId: string,
): string {
  return hasSubgraphUid(subgraphUid)
    ? `${CACHE_KEY_PREFIX}${workflowId}|subgraph:${subgraphUid}|host:${hostId}`
    : `${CACHE_KEY_PREFIX}${workflowId}`;
}

async function queryWorkflowDetail({
  bust,
  hostId,
  subgraphUid,
  workflowId,
}: {
  bust?: boolean | undefined;
  hostId: string;
  subgraphUid: string | undefined;
  workflowId: string;
}) {
  if (hasSubgraphUid(subgraphUid)) {
    return await vanillaApi.workflow.subgraph.query({
      id: workflowId,
      uid: subgraphUid,
      hostId,
    });
  }
  return await vanillaApi.workflow.detailFull.query({
    id: workflowId,
    bust: bust === true ? true : undefined,
  });
}

function detailLoadTimeout(subgraphUid: string | undefined) {
  const isSubgraph = hasSubgraphUid(subgraphUid);
  return {
    label: isSubgraph ? "子工作流加载" : "工作流加载",
    message: `${isSubgraph ? "子工作流" : "工作流"}加载超时（60s），请重试`,
  };
}

function detailLoadErrorMessage(error: unknown, isSubgraph: boolean): string {
  return (
    (error instanceof Error ? error.message : "") || (isSubgraph ? "子工作流加载失败" : "加载失败")
  );
}

export function useWorkflowDetailFetcher({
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
}: {
  applyDetailState: (data: WorkflowDetail, isSubgraph: boolean) => void;
  commitDetail: (
    data: WorkflowDetail,
    isSubgraph: boolean,
    o?: { hostNodeId?: string; parentTitle?: string; subgraphUid?: string },
  ) => void;
  detail: WorkflowDetail | null;
  detailRef: RefObject<WorkflowDetail | null>;
  latestRequestIdRef: RefObject<number>;
  setError: Dispatch<SetStateAction<string>>;
  setLoading: Dispatch<SetStateAction<boolean>>;
  setSubgraphError: Dispatch<SetStateAction<string>>;
  setSubgraphLoading: Dispatch<SetStateAction<boolean>>;
  setSubgraphRawContext: Dispatch<
    SetStateAction<{ parentRawJson: unknown; subUid: string } | null>
  >;
  workflowId: string;
}) {
  const fetchDetail = useCallback(
    async (opts?: {
      bust?: boolean;
      hostNodeId?: string;
      parentTitle?: string;
      subgraphUid?: string;
    }) => {
      const subgraphUid = opts?.subgraphUid;
      const isSubgraph = Boolean(subgraphUid);
      const hostId = opts?.hostNodeId ?? "";
      /* 缓存键 = 请求身份（顶层只有 id，子图再加 uid 与累积的 hostId 链）；别拼成
       *  `/api/...` 地址 —— 那条 REST 路不存在，还会让 `tests/rest-endpoint-targets.test.ts` 假阳性常红。
       *  hostId 必须进键：嵌套子图坐标按该前缀读回，同名子图在不同层级下也不串用。 */
      const cacheKey = detailCacheKey(workflowId, subgraphUid, hostId);

      /* subgraphRawContext 让 SourceModal 从父 rawJson 切出子图自己的 LiteGraph
       *  json 当 RAW 渲染。用 detailRef（非闭包里的 detail）避免 stale；
       *  同一 subUid 重复调用不要覆盖已捕获的父 rawJson，防止 race 把正确的洗掉。
       *  顶层 detail 则清空，回到「SourceModal 读 detail.rawJson」常规路径。 */
      if (hasSubgraphUid(subgraphUid)) {
        setSubgraphRawContext((prev) =>
          prev?.subUid === subgraphUid
            ? prev
            : {
                parentRawJson: detailRef.current?.rawJson ?? null,
                subUid: subgraphUid,
              },
        );
      } else {
        setSubgraphRawContext(null);
      }

      purgeStaleCache();

      /* 竞态令牌：同一 URL 仅最新一次 fetchDetail 允许提交 setDetail，解决
       *  「后台刷新返回新数据但 UI 仍显示旧缓存」的问题（两条路径统一走这里）。 */
      const myReqId = ++latestRequestIdRef.current;
      const cached = readCache(cacheKey);

      if (cached) {
        if (myReqId === latestRequestIdRef.current) {
          commitDetail(cached, isSubgraph, opts);
          setLoading(false);
          setSubgraphLoading(false);
        }
        /* 后台刷新：即使命中缓存也发一次网络请求，赢了竞态就提交（比缓存更新）。
         *  不触碰子图栈。 */
        const bg = queryWorkflowDetail({ hostId, subgraphUid, workflowId });
        void bg
          .then((data: WorkflowDetailResponse | null) => {
            if (!data || (data.error !== undefined && data.error !== "")) {
              return;
            }
            writeCache(cacheKey, data);
            if (myReqId === latestRequestIdRef.current) {
              applyDetailState(data, isSubgraph);
            }
          })
          .catch((error: unknown) => {
            // oxlint-disable-next-line no-console -- 客户端日志口：console 由 LogProvider 拦截进应用日志面板（规范 07 §7.6）
            console.warn("[we] 后台刷新详情失败", error);
          });
        return;
      }

      /* 冷路径：走 tRPC（POST，绕过 HTTP 缓存）。 */
      if (!detail) {
        setLoading(true);
      }
      /* 忙碌位在这一段跨了多次 await（收窄 → 提交 → 竞态判定），复位写在
       *  `finally` 里已经是对的；保留显式 `try/finally` 是因为它不仅复位，
       *  还带**竞态令牌**（`myReqId`）判据 —— 那条不属于忙碌位这条账。 */
      try {
        /* SAFETY: 类型断言已复核 */
        const d = (await withTimeout(
          queryWorkflowDetail({ bust: opts?.bust, hostId, subgraphUid, workflowId }),
          60_000,
          detailLoadTimeout(subgraphUid),
        )) as WorkflowDetailResponse;
        if (d.error !== undefined && d.error !== "") {
          throw new Error(d.error);
        }
        writeCache(cacheKey, d);
        if (myReqId === latestRequestIdRef.current) {
          commitDetail(d, isSubgraph, opts);
        }
      } catch (error: unknown) {
        /* catch-ignore: 错误已落到内联错误提示，子图失败非致命 */
        /* 子图下钻失败：非致命 —— 保留父图，仅用内联错误提示，绝不渲染「返回」
         *  错误屏（那会回退到工作流库界面）。e 为 unknown：先 instanceof Error
         *  收窄再取 message，否则回退到约定文案。 */
        const msg = detailLoadErrorMessage(error, isSubgraph);
        if (isSubgraph) {
          setSubgraphError(msg);
        } else {
          setError(msg);
        }
      } finally {
        if (myReqId === latestRequestIdRef.current) {
          setLoading(false);
          setSubgraphLoading(false);
        }
      }
    },
    [
      workflowId,
      commitDetail,
      applyDetailState,
      detail,
      detailRef,
      latestRequestIdRef,
      setSubgraphRawContext,
      setLoading,
      setSubgraphLoading,
      setSubgraphError,
      setError,
    ],
  );

  return fetchDetail;
}
