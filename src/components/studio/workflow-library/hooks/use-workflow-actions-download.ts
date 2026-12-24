"use client";

/** 从 `useWorkflowActions` 拆出的下载类回调（下载 JSON / 打开下载目录）。 */
import { useCallback } from "react";
import type { useQueryClient } from "@tanstack/react-query";
import type { useTRPC } from "~/trpc/react";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import { downloadJson as saveJsonFile } from "~/lib/browser-io";
import { vanillaApi } from "~/trpc/vanilla";
import { errorText } from "~/lib/error-message";
import type { useToast } from "../../panels/ToastProvider.tsx";
import {
  describeDownloadTarget,
  readDownloadDir,
  type UseWorkflowActionsArgs,
} from "./use-workflow-online-copy";

type WorkflowActionDownloadArgs = {
  queryClient: ReturnType<typeof useQueryClient>;
  report: ActionReport;
  runBundle: UseWorkflowActionsArgs["runBundle"];
  toast: ReturnType<typeof useToast>;
  trpc: ReturnType<typeof useTRPC>;
};

export function useWorkflowActionsDownload(args: WorkflowActionDownloadArgs) {
  const { queryClient, report, runBundle, toast, trpc } = args;

  /** 下载当前工作流 JSON —— 下载的是**这条工作流自己的原件**
   *  （ComfyUI 的工作流 / RAW 格式，与导入时逐字一致）。 */
  const downloadJson = useCallback(
    async (id: string, _name: string) => {
      await runBundle(id, async () => {
        /* 三条「没做成」各有各的说辞（没取到模板 / 没有可下载内容 / 请求失败），
         * 所以**不**用出口的 `successText` —— 出口管的是「结果怎么变成反馈」，
         * 分支文案仍归调用处。抛错那一支仍走出口（`errorMessage` 兜底）。 */
        await runAsyncAction(
          async () => {
            const d = await queryClient.fetchQuery(trpc.workflow.detail.queryOptions({ id }));
            const tpl = d.template;
            /* template 在类型上非空（恒真对象），防御「没取到」用 Boolean 保判空语义。 */
            const tplPresent = Boolean(tpl);
            if (!tplPresent) {
              toast.error("获取工作流失败", "未知错误");
              return true;
            }
            const payload = tpl.rawJson ?? null;
            /* payload 类型是 object | null（?? null 已归一），undefined 分支恒假。 */
            if (payload === null) {
              toast.error("下载失败", "该工作流没有可下载的内容");
              return true;
            }
            /* tpl.name 是 string（非空），?? name 恒假。 */
            const filename = `${tpl.name}.json`;
            /* 下载没触发（拿不到 DOM / URL）时不能报「已下载」——文件其实没出去，
             * 用户按提示去下载目录会一无所获（`downloadJson` 起回 boolean 就是为这句）。 */
            if (!saveJsonFile(payload, filename)) {
              toast.error(
                "下载没能开始",
                "当前运行环境不支持保存文件，可改用「导出 JSON」复制内容",
              );
              return true;
            }
            toast.success(`已下载：${filename}`, describeDownloadTarget(await readDownloadDir()));
            return true;
          },
          { report, failureText: "下载失败" },
        );
        /* 忙标记由 `useItemAction` 的 `finally` 清（收口前这里是手写的
         * `setBundleBusy(null)`，漏一处就留下一个永不解除的忙标记）。 */
      });
    },
    [toast, runBundle, trpc, queryClient, report],
  );

  /** 打开本机下载目录。
   *
   *  「下载」是我们发起的，用户看不到浏览器里的下载条 —— 所以落点既要说出来，
   *  也要到得了。目录由服务端算（`setting.revealDownloadDir` 自己算目录再交出
   *  控制权，请求方给不了别的路径），失败原样显示服务端的 detail（硬规则 4）。 */
  const openDownloadDir = useCallback(async () => {
    try {
      const result = await vanillaApi.setting.revealDownloadDir.mutate();
      if (result.ok) {
        toast.success("已打开下载目录", result.detail);
        return;
      }
      toast.error("打不开下载目录", result.detail);
    } catch (error) {
      /* catch-ignore: 失败原因已通过 toast 展示给用户，不重抛 */
      toast.error("打不开下载目录", errorText(error, "请求失败"));
    }
  }, [toast]);

  return { downloadJson, openDownloadDir };
}
