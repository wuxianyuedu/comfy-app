"use client";

/** P4：从 WorkflowLibrary 的动作回调块抽出（handleUpgradeConfirm / handleDelete /
 *  patchModes / patchModelTags / downloadJson / resyncWorkflow / handleLoadPending）。
 *  hook 接收原始状态 setter + trpc mutation，返回稳定回调；组件只留状态与 JSX。
 *  归位 hooks/（规范 17 §17.2 ②）。`setImportErr` 改名 `setActionError`：它承接
 *  动作失败（删除/下载/同步/载入），按 §17.5.4 走「只有用户重试才清」的通道。 */
import { useCallback, useState } from "react";
import type { useQueryClient } from "@tanstack/react-query";
import type { RouterInputs, RouterOutputs, useTRPC } from "~/trpc/react";
import { runAsyncAction, type ActionReport } from "~/lib/async-action";
import { vanillaApi } from "~/trpc/vanilla";
import type { WorkflowJsonDiff } from "~/lib/workflow/workflow-json-diff";
import type { WorkflowRow } from "../workflow-library-config";

/** 下载落点（#6221）：成功提示的第二行要回答「下到哪儿了」。
 *
 *  桌面壳里的下载发起自应用内部，用户看不到浏览器那一条下载记录 —— 只说文件名
 *  等于让他自己去找。所以这句话既给人读，也给「打开下载目录」那枚动作定位。
 *
 *  落点判据在服务端（`setting.downloadDir`）：浏览器侧的下载目录由**宿主进程**的
 *  用户目录决定，前端猜不到（打包后 cwd 都不是用户目录）。查询失败不编地址，
 *  退成一句「可在浏览器 / 系统的下载目录里找到」（仍是可行动的说法）。 */

export type DownloadTarget = {
  /** 目录存在（据此决定「打开下载目录」是可用还是换一句说明）。 */
  exists: boolean;
  /** 绝对路径；拿不到时为 null。 */
  path: string | null;
};

/** 读一次下载落点。查询失败（服务不可达 / 鉴权过期）回 null —— 由
 *  `describeDownloadTarget` 退成不含地址的那句话，不抛、不挡下载。 */
export async function readDownloadDir(): Promise<DownloadTarget | null> {
  try {
    const result = await vanillaApi.setting.downloadDir.query();
    return { exists: result.exists, path: result.path };
  } catch {
    return null;
  }
}

/** 把「落点」翻译成 toast 第二行。纯函数，好单测。 */
export function describeDownloadTarget(target: DownloadTarget | null): string {
  /* 先取路径再判空：`target?.path` 同时吃掉「没有落点」与「有落点但路径是 null」
   * 两种情形 —— 它们对用户的含义相同（说不出地址，只能给一句可行动的话）。 */
  const dirPath = target?.path ?? null;
  if (dirPath === null) {
    return "文件可在浏览器 / 系统的下载目录里找到";
  }
  return target?.exists === true
    ? `已保存到本机下载目录：${dirPath}`
    : `已交给浏览器保存，落点通常是：${dirPath}（该目录还没创建）`;
}

/** 注入的 mutation 实例只用到 `mutateAsync` 这一面（窄接口口径同
 *  `use-settings-page-save` 的 `MutationLike`）：入参 / 出参类型取自 router
 *  本身（`RouterInputs` / `RouterOutputs`），服务端改了 schema 这里会跟着红，
 *  而不是在动作层里抄一份会漂的字段表。 */
export type MutateAsyncLike<TInput, TOutput> = {
  mutateAsync: (input: TInput) => Promise<TOutput>;
};

/** 转本地同名冲突对话状态（ISSUE #5659）。 */
export type LocalConflict = RouterOutputs["workflow"]["localConflicts"]["conflicts"][number];
export type LocalConflictDialogState = {
  conflicts: Array<LocalConflict>;
  id: string;
  name: string;
};

/** 转本地冲突处理选择。 */
export type LocalConflictChoice = "cancel" | "overwrite" | "rename";

export type UseWorkflowActionsArgs = {
  convertMut: MutateAsyncLike<
    RouterInputs["workflow"]["convertToOnline"],
    RouterOutputs["workflow"]["convertToOnline"]
  >;
  /** 磁盘工作流转官方（#5394）。 */
  convertOfficialMut: MutateAsyncLike<
    RouterInputs["workflow"]["convertToOfficial"],
    RouterOutputs["workflow"]["convertToOfficial"]
  >;
  createMut: MutateAsyncLike<
    RouterInputs["workflow"]["create"],
    RouterOutputs["workflow"]["create"]
  >;
  deleteMut: MutateAsyncLike<
    RouterInputs["workflow"]["delete"],
    RouterOutputs["workflow"]["delete"]
  >;
  /** 「转本地编辑副本」的 mutation（#5341）。 */
  exportMut: MutateAsyncLike<
    RouterInputs["workflow"]["exportForLocalEdit"],
    RouterOutputs["workflow"]["exportForLocalEdit"]
  >;
  load: () => Promise<void> | void;
  publishMut: MutateAsyncLike<
    RouterInputs["workflow"]["publishToOnline"],
    RouterOutputs["workflow"]["publishToOnline"]
  >;
  resyncMut: MutateAsyncLike<
    RouterInputs["workflow"]["resync"],
    RouterOutputs["workflow"]["resync"]
  >;
  /** 「哪一条在下载 / 在同步」的执行态由 `~/components/ui/use-item-action` 给
   *  （规范 16 §16.2.4.40）—— 这里只拿它的 `run`（忙标记 + 同步判重入一次给全）。 */
  runBundle: <T>(id: string, action: () => Promise<T>) => Promise<T | undefined>;
  runConvert: <T>(id: string, action: () => Promise<T>) => Promise<T | undefined>;
  /** 「转本地编辑副本」的执行态（#5341）。 */
  runExportLocal: <T>(id: string, action: () => Promise<T>) => Promise<T | undefined>;
  runPublish: <T>(id: string, action: () => Promise<T>) => Promise<T | undefined>;
  runResync: <T>(id: string, action: () => Promise<T>) => Promise<T | undefined>;
  setActionError: (v: string) => void;
  setDeleting: (v: boolean) => void;
  setPendingDelete: (v: { id: string; name: string } | null) => void;
  setPendingLoading: (fn: (s: Record<string, boolean>) => Record<string, boolean>) => void;
  setWorkflows: (fn: (prev: Array<WorkflowRow>) => Array<WorkflowRow>) => void;
  updateMut: MutateAsyncLike<
    RouterInputs["workflow"]["update"],
    RouterOutputs["workflow"]["update"]
  >;
};

export function useOnlineCopyFlow(args: {
  convertMut: UseWorkflowActionsArgs["convertMut"];
  convertOfficialMut: UseWorkflowActionsArgs["convertOfficialMut"];
  load: UseWorkflowActionsArgs["load"];
  publishMut: UseWorkflowActionsArgs["publishMut"];
  queryClient: ReturnType<typeof useQueryClient>;
  report: ActionReport;
  runConvert: UseWorkflowActionsArgs["runConvert"];
  runPublish: UseWorkflowActionsArgs["runPublish"];
  trpc: ReturnType<typeof useTRPC>;
}) {
  const {
    convertMut,
    convertOfficialMut,
    load,
    publishMut,
    queryClient,
    report,
    runConvert,
    runPublish,
    trpc,
  } = args;
  const [onlineCopyConfirm, setOnlineCopyConfirm] = useState<{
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
  } | null>(null);

  const runOnlineCopy = useCallback(
    async (input: {
      action: "convert" | "convertOfficial" | "publish";
      id: string;
      name: string;
      origin: "official" | "cloud";
      strategy?: "overwrite" | "create-new";
    }) => {
      const run = input.action === "publish" ? runPublish : runConvert;
      await run(input.id, async () => {
        if (input.strategy === undefined) {
          const preview = await queryClient.fetchQuery(
            trpc.workflow.onlineCopyPreview.queryOptions({ id: input.id, origin: input.origin }),
          );
          if (preview.target !== null) {
            setOnlineCopyConfirm({ ...input, diff: preview.diff, target: preview.target });
            return;
          }
        }
        const mutate = async () =>
          input.action === "convert"
            ? convertMut.mutateAsync({ id: input.id, strategy: input.strategy })
            : input.action === "convertOfficial"
              ? convertOfficialMut.mutateAsync({ id: input.id, strategy: input.strategy })
              : publishMut.mutateAsync({ id: input.id, strategy: input.strategy });
        const successText =
          input.action === "publish"
            ? `已推送到同名在线稳定版：${input.name}`
            : input.action === "convertOfficial"
              ? input.strategy === "create-new"
                ? `已另存为新的官方版：${input.name}（本地行保留）`
                : `已另存为官方版：${input.name}（本地行保留）`
              : input.strategy === "create-new"
                ? `已另存为新的云端版：${input.name}（本地行保留）`
                : `已另存为云端版：${input.name}（本地行保留）`;
        const failureText =
          input.action === "publish"
            ? "推送失败"
            : input.action === "convertOfficial"
              ? "转官方失败"
              : "转云端失败";
        const result = await runAsyncAction(mutate, { report, failureText, successText });
        if (result.ok) {
          setOnlineCopyConfirm(null);
          void load();
        }
      });
    },
    [
      convertMut,
      convertOfficialMut,
      load,
      publishMut,
      queryClient,
      report,
      runConvert,
      runPublish,
      trpc,
    ],
  );

  const handleConvertToOnline = useCallback(
    async (id: string, name: string) => {
      await runOnlineCopy({ action: "convert", id, name, origin: "cloud" });
    },
    [runOnlineCopy],
  );
  const handleConvertToOfficial = useCallback(
    async (id: string, name: string) => {
      await runOnlineCopy({ action: "convertOfficial", id, name, origin: "official" });
    },
    [runOnlineCopy],
  );
  const handlePublishToOnline = useCallback(
    async (id: string, name: string) => {
      await runOnlineCopy({ action: "publish", id, name, origin: "cloud" });
    },
    [runOnlineCopy],
  );
  const resolveOnlineCopyConfirm = useCallback(
    async (strategy: "overwrite" | "create-new") => {
      const current = onlineCopyConfirm;
      if (!current) {
        return;
      }
      setOnlineCopyConfirm(null);
      await runOnlineCopy({ ...current, strategy });
    },
    [onlineCopyConfirm, runOnlineCopy],
  );
  const closeOnlineCopyConfirm = useCallback(() => {
    setOnlineCopyConfirm(null);
  }, []);

  return {
    closeOnlineCopyConfirm,
    handleConvertToOfficial,
    handleConvertToOnline,
    handlePublishToOnline,
    onlineCopyConfirm,
    resolveOnlineCopyConfirm,
  };
}
