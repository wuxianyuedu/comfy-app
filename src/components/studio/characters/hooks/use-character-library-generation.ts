"use client";

/**
 * 角色库的生成链路（`use-character-library` 的拆分件）：批量生图入队、生成对账
 * 轮询、单条取消、质量打分与重新生成有问题的立绘。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { useInterval } from "~/components/ui/use-interval";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import type { useToast } from "../../panels/ToastProvider.tsx";
import type { useTRPC } from "~/trpc/react";
import { useCharacterCancel } from "./use-character-cancel";
import type { CharacterListItem, WorkflowRow } from "./use-character-library-types";

/** 生成对账的轮询间隔（有生成中角色时）。 */
const SYNC_INTERVAL_MS = 5000;

type CharacterGenerationInput = {
  clearCharacterSelection: () => void;
  generating: boolean;
  invalidateList: () => void;
  items: Array<CharacterListItem>;
  toast: ReturnType<typeof useToast>;
  trpc: ReturnType<typeof useTRPC>;
  workflows: Array<WorkflowRow>;
};

export function useCharacterGeneration(input: CharacterGenerationInput) {
  const { clearCharacterSelection, generating, invalidateList, items, toast, trpc, workflows } =
    input;
  /** 最近一次批量打分发现的问题立绘数（null = 还没打过分）。 */
  const [flaggedCount, setFlaggedCount] = useState<number | null>(null);
  /** 轮询去重：一次只允许一个对账请求在飞。 */
  const syncingRef = useRef(false);

  const enqueueMut = useMutation(trpc.characterLibrary.enqueueGeneration.mutationOptions());
  const syncMut = useMutation(trpc.characterLibrary.syncGeneration.mutationOptions());
  const scoreAllMut = useMutation(trpc.characterLibrary.scoreAllQuality.mutationOptions());
  const scoreOneMut = useMutation(trpc.characterLibrary.scoreQuality.mutationOptions());
  const regenerateMut = useMutation(trpc.characterLibrary.regenerateFlagged.mutationOptions());

  const enqueueGeneration = useCallback(
    async (workflowId: string, limit: number, ids?: Array<string>): Promise<boolean> => {
      const result = await runAsyncAction(
        async () => {
          /* 显式 ids 走「重跑指定角色」（已就绪也会出新候选）；不传则服务端取 draft / failed。 */
          const res = await enqueueMut.mutateAsync(
            ids === undefined ? { workflowId, limit } : { workflowId, limit, ids },
          );
          return {
            ok: true,
            detail: `已入队 ${res.enqueued} 个角色的生图任务（工作流：${res.workflowName}）`,
          };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
          failureText: "生图任务入队失败，请稍后重试",
        },
      );
      invalidateList();
      if (result.ok) {
        clearCharacterSelection();
      }
      return result.ok;
    },
    [clearCharacterSelection, enqueueMut, invalidateList, toast],
  );

  /** 对账一次：把生成中角色的任务终态回写，再刷新列表。 */
  const syncNow = useCallback(async () => {
    if (syncingRef.current) {
      return;
    }
    syncingRef.current = true;
    try {
      await syncMut.mutateAsync();
      invalidateList();
    } catch {
      /* catch-ignore: 对账失败不打断轮询：下一轮再试（任务仍在队列里推进）。 */
    } finally {
      syncingRef.current = false;
    }
  }, [invalidateList, syncMut]);

  /* 单条取消与队列页同口径：防连点走 useItemAction，成败文案走 runAsyncAction。 */
  const report = useCallback<ActionReport>(
    (kind, detail) => (kind === "ok" ? toast.info(detail) : toast.error(detail)),
    [toast],
  );
  const cancelControl = useCharacterCancel({ items, report, syncNow });

  /** 质量打分（批量）：依次给每张已就绪立绘打分；返回有问题的张数。 */
  const scoreAllQuality = useCallback(async (): Promise<number> => {
    let flagged = 0;
    const result = await runAsyncAction(
      async () => {
        const res = await scoreAllMut.mutateAsync();
        flagged = res.flagged.length;
        setFlaggedCount(res.flagged.length);
        return {
          ok: true,
          detail:
            res.flagged.length > 0
              ? `已为 ${res.scored} 张立绘打分：${res.flagged.length} 张有问题，建议重新生成`
              : `已为 ${res.scored} 张立绘打分：全部正常`,
        };
      },
      {
        report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
        failureText: "质量打分失败，请稍后重试",
      },
    );
    invalidateList();
    return result.ok ? flagged : -1;
  }, [invalidateList, scoreAllMut, toast]);

  /** 质量打分（单张，详情弹窗用）。 */
  const scoreOne = useCallback(
    async (id: string): Promise<boolean> => {
      const result = await runAsyncAction(
        async () => {
          const res = await scoreOneMut.mutateAsync({ id });
          return {
            ok: true,
            detail: `「${res.name}」立绘质量分 ${res.score}${res.needsRegeneration ? "（建议重新生成）" : ""}`,
          };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
          failureText: "质量打分失败，请稍后重试",
        },
      );
      invalidateList();
      return result.ok;
    },
    [invalidateList, scoreOneMut, toast],
  );

  /** 重新生成有问题的立绘：低分角色退回待生成并按原链入队。 */
  const regenerateFlagged = useCallback(async (): Promise<boolean> => {
    const imageWorkflows = workflows.filter(
      (workflow) => workflow.taskType === "T2I" || workflow.taskType === "TXT2IMG",
    );
    const workflowId =
      imageWorkflows.find((workflow) => workflow.name.toLowerCase().includes("minimax"))?.id ??
      imageWorkflows[0]?.id ??
      null;
    if (workflowId === null) {
      toast.error("没有可用的文生图工作流，无法重新生成");
      return false;
    }
    const result = await runAsyncAction(
      async () => {
        const res = await regenerateMut.mutateAsync({ workflowId });
        return {
          ok: true,
          detail: `已重新生成 ${res.regenerated} 张问题立绘（工作流：${res.workflowName}）`,
        };
      },
      {
        report: (kind, detail) => (kind === "ok" ? toast.success(detail) : toast.error(detail)),
        failureText: "重新生成失败，请稍后重试",
      },
    );
    invalidateList();
    return result.ok;
  }, [invalidateList, regenerateMut, toast, workflows]);

  /* ── 生成中角色的确定性轮询（useInterval）；页签隐藏自动暂停。 ── */
  const generatingRef = useRef(false);
  useEffect(() => {
    generatingRef.current = generating;
  }, [generating]);
  useInterval(
    () => {
      if (!generatingRef.current) {
        return;
      }
      void syncNow();
    },
    { ms: SYNC_INTERVAL_MS },
  );

  return {
    cancelOne: cancelControl.cancelOne,
    enqueueGeneration,
    enqueuing: enqueueMut.isPending,
    flaggedCount,
    generating,
    isCancelBusy: cancelControl.isCancelBusy,
    regenerateFlagged,
    regenerating: regenerateMut.isPending,
    scoreAllQuality,
    scoreOne,
    scoring: scoreAllMut.isPending,
    syncNow: () => {
      void syncNow();
    },
  };
}
