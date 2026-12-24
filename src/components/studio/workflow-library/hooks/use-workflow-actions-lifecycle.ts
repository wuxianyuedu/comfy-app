"use client";

/** 从 `useWorkflowActions` 拆出的生命周期回调节点（删除 / 同步 / 载入待办）。 */
import { useCallback } from "react";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import { omitKey } from "~/lib/omit-key";
import type { useToast } from "../../panels/ToastProvider.tsx";
import type { UseWorkflowActionsArgs } from "./use-workflow-online-copy";

type WorkflowActionLifecycleArgs = {
  createMut: UseWorkflowActionsArgs["createMut"];
  deleteMut: UseWorkflowActionsArgs["deleteMut"];
  invalidateWorkflowCaches: (id: string) => Promise<void>;
  load: UseWorkflowActionsArgs["load"];
  report: ActionReport;
  resyncMut: UseWorkflowActionsArgs["resyncMut"];
  runResync: UseWorkflowActionsArgs["runResync"];
  setActionError: UseWorkflowActionsArgs["setActionError"];
  setDeleting: UseWorkflowActionsArgs["setDeleting"];
  setPendingDelete: UseWorkflowActionsArgs["setPendingDelete"];
  setPendingLoading: UseWorkflowActionsArgs["setPendingLoading"];
  toast: ReturnType<typeof useToast>;
};

/** 把断掉的 IO 连线格式化成一句人读的话。 */
function formatBrokenWires(broken: Array<{ entryId: string; ioKey: string }>): string {
  return broken.map((wire) => `${wire.entryId} ⇢ ${wire.ioKey}`).join("；");
}

export function useWorkflowActionLifecycle(args: WorkflowActionLifecycleArgs) {
  const {
    createMut,
    deleteMut,
    invalidateWorkflowCaches,
    load,
    report,
    resyncMut,
    runResync,
    setActionError,
    setDeleting,
    setPendingDelete,
    setPendingLoading,
    toast,
  } = args;

  const handleDelete = useCallback(
    async (id: string) => {
      setDeleting(true);
      /* 删除失败走**行内错误条**（`setActionError`）而不是 toast：它是
       * §17.5.4 的「只有用户重试才清」通道 —— 这一批里唯一一条会因为
       * 「文件被占用」反复失败的动作用户需要看着它改。反馈通道由调用处
       * 注入，所以这里换一个 `report`（出口只负责文案归一）。 */
      try {
        const result = await runAsyncAction(() => deleteMut.mutateAsync({ id }), {
          report: (kind, detail) => {
            if (kind === "err") {
              setActionError(detail);
            }
          },
          failureText: "删除失败",
        });
        if (result.ok) {
          setPendingDelete(null);
          void load();
        }
      } finally {
        /* 复位绑在 `finally` 上 —— 收口前写在动作之后，`load()` 里任意一行
         * 抛错就永远停在「删除中」。 */
        setDeleting(false);
      }
    },
    [setDeleting, deleteMut, setPendingDelete, load, setActionError],
  );

  /** 重新导入本地工作流的源文件并刷新。 */
  const resyncWorkflow = useCallback(
    async (id: string, name: string) => {
      await runResync(id, async () => {
        /* 三个结果分支各有各的说辞（磁盘没了 / 没变 / 已同步）——
         * 那是本动作的域判据，留在调用处；抛错那一支走出口。 */
        await runAsyncAction(
          async () => {
            const d = await resyncMut.mutateAsync({ id });
            /* 三个结果分支是判别联合，按成员键收窄后再读各自字段。 */
            if ("missing" in d && d.missing) {
              toast.error("同步失败", "磁盘文件已不存在，无法同步（请检查路径或重新载入）");
            } else if ("unchanged" in d && d.unchanged) {
              toast.info("磁盘文件未变化", name);
            } else if ("updated" in d && d.updated) {
              toast.success("已同步磁盘内容", name);
              /* 同步后新版本里断掉的 IO 连线要提示重新配置。 */
              const broken = d.broken;
              if (broken.length > 0) {
                toast.error(
                  `同步完成，但 ${broken.length} 条 IO 连线已断开，请重新配置`,
                  formatBrokenWires(broken),
                );
              }
              /* 同步改的是**库里那一行**，所以列表行（`diskDirty` 由它派生）
               * 与详情两份查询都必须作废 —— 只 `load()` 时本地 state 还是旧行，
               * dirty 停在 true，对比页签的「磁盘当前内容（未同步）」目标与差异
               * 一个字节都不动，用户看到的是「点了同步、对比却没刷新」。
               *
               * 详情缓存（服务端 30s TTL）另有入口侧清（mutation 里的
               * `invalidateWorkflowDetailCache`），这里失效的是**客户端**那份
               * react-query 缓存；两者缺一都是「同步完还是旧内容」。 */
              await invalidateWorkflowCaches(id);
              await load();
            }
            return true;
          },
          { report, failureText: "同步请求失败" },
        );
      });
    },
    [toast, load, runResync, resyncMut, report, invalidateWorkflowCaches],
  );

  /** 把磁盘上发现的一个文件经单文件导入
   *  路由载入 DB（唯一受支持的本地导入流程）。 */
  const handleLoadPending = useCallback(
    async (pending: { id: string; name: string; sourcePath: string }) => {
      setPendingLoading((state) => ({ ...state, [pending.id]: true }));
      const result = await runAsyncAction(
        () => createMut.mutateAsync({ sourcePath: pending.sourcePath, name: pending.name }),
        { report, failureText: "载入失败", successText: `已载入「${pending.name}」` },
      );
      if (result.ok) {
        void load();
      }
      setPendingLoading((state) => omitKey(state, pending.id));
    },
    [setPendingLoading, createMut, report, load],
  );

  return { handleDelete, resyncWorkflow, handleLoadPending };
}
