"use client";

// ── 工作流对比：逻辑层（规范 17 §17.2 第②层）────────────────────────────
// 差异由服务端 `workflow.diff` 用唯一纯函数算好；这里只负责取数与目标选择。
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { DISK_CURRENT_TARGET_ID } from "~/lib/workflow/workflow-list-types";
import { useTRPC, type RouterOutputs } from "~/trpc/react";

type DiffResult = RouterOutputs["workflow"]["diff"];

export type WorkflowDiffVariant = {
  id: string;
  name: string;
  source: "disk" | "official" | "cloud";
};

export type WorkflowDiffController = {
  diff: DiffResult | undefined;
  error: string | null;
  loading: boolean;
  setTargetId: (id: string | undefined) => void;
  /** 这份对比是不是改写之前算的（判据见 `isDiffStale`，ISSUE #6354）。 */
  stale: boolean;
  targetId: string | undefined;
  /** 同名工作流的全部其他版本（磁盘 / 官方 / 云端，#5634）。 */
  variants: Array<WorkflowDiffVariant> | undefined;
};

/** 「磁盘当前内容」这一目标只对**真的 dirty** 的磁盘行成立（#6314）。同步成功
 *  之后库里快照与磁盘一致，`diskDirty` 翻回 false —— 这时还挂着
 *  「磁盘当前内容（未同步）」这枚 chip 就是自相矛盾的读数（ISSUE #6354）。
 *  归一在这里做而不是让调用方再传一份：判据与 `WorkflowDiffTab` 里
 *  「diskDirty 才给目标」同一份。 */
export function resolveDiffDiskDirty(diskDirty: boolean, targetId: string | undefined): boolean {
  return diskDirty || targetId === DISK_CURRENT_TARGET_ID;
}

/** 已加载的对比是否**过期**（ISSUE #6354：点了同步、对比内容却没刷新）。
 *
 *  对比页签的读数是「此刻库里的这一行 vs 目标行」：其中任何一边在别处被改写过
 *  （同步 / 推送 / 从 JSON 更新 / 同名变体被改），`workflow.diff` 这份缓存在
 *  30s staleTime 之内拿到的都还是改写之前那一份。单独看差异数字分不出「真的没改」
 *  与「算的时候还没改」，所以先判过期、由视图直说并给出重算入口。
 *
 *  判据取三个事实里**任一**成立：
 *   · `diskDirty` 与「当前选的是磁盘当前内容」对不上（刚同步完那一帧：dirty 已
 *     翻回 false，目标却还停在哨兵上）；
 *   · 查询正在后台重取（新一轮结果还没到，眼前这份就是旧的）；
 *   · 选中的目标**就是本行自己**（`targetIsSelf`）—— 同名同源的重链行，
 *     服务端读的是它自己，任一边改写都会让这份差异失真。
 *
 *  `loading` 不复用：首帧 `isPending` 时数据为 `undefined`，那是「还没算」，
 *  不是「算过但过期了」，视图那边自有一句「读取差异中…」。 */
export function isDiffStale(input: {
  diskDirty: boolean;
  fetching: boolean;
  hasData: boolean;
  targetId: string | undefined;
  targetIsSelf: boolean;
}): boolean {
  if (!input.hasData) {
    return false;
  }
  if (input.fetching) {
    return true;
  }
  if (input.targetId === DISK_CURRENT_TARGET_ID && !input.diskDirty) {
    return true;
  }
  return input.targetIsSelf;
}

export function useWorkflowDiff(id: string, diskDirty = false): WorkflowDiffController {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [targetId, setTargetId] = useState<string | undefined>(undefined);
  const query = useQuery(
    trpc.workflow.diff.queryOptions(
      { id, ...(targetId === undefined ? {} : { targetId }) },
      { enabled: id !== "" },
    ),
  );
  /* 过期判据（#6354）：同步刚成功那几帧 `diskDirty` 已翻回 false、目标却还停在
   * 哨兵上，chip 与差异读数因此会互相打脸 —— 先判过期，视图再直说并给重算入口。 */
  const stale = useMemo(
    () =>
      isDiffStale({
        diskDirty,
        fetching: query.isFetching,
        hasData: query.data !== undefined,
        targetId,
        /* 目标 id 与本行 id 相同 = 同名同源的重链行，服务端比的就是本行自己。 */
        targetIsSelf: query.data?.target?.id === id,
      }),
    [diskDirty, query.isFetching, query.data, targetId, id],
  );
  const error = useMemo(() => {
    if (!query.isError) {
      return null;
    }
    return query.error instanceof Error ? query.error.message : "差异读取失败";
  }, [query.error, query.isError]);
  return {
    diff: query.data,
    error,
    loading: query.isPending,
    stale,
    setTargetId: (nextId: string | undefined) => {
      setTargetId(nextId);
      /* 「磁盘当前内容」这个伪目标的差异**不在任何 mutation 的结果里**：
       * 它每次都由服务端现读磁盘算（`workflow.diff` 的哨兵分支）。点「同步」
       * 之后服务端快照变了，而这份查询的 key 没变、拿的还是 30s staleTime 里
       * 那一份 —— 切回「磁盘当前内容」看到的仍是旧差异（ISSUE #6354）。
       * 切换目标本身是「我要看此刻的对比」的意思；`invalidateQueries` 只把
       * 查询标记为 stale、不立即重取（本查询没开 refetchOnMount，重新取数由
       * 目标变化引起的 key 变化触发），所以这里不会多打一次请求。 */
      void queryClient.invalidateQueries(trpc.workflow.diff.queryFilter({ id }));
    },
    targetId,
    variants: query.data?.variants,
  };
}
