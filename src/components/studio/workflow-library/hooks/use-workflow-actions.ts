"use client";

/** P4：从 WorkflowLibrary 的动作回调块抽出（handleUpgradeConfirm / handleDelete /
 *  patchModes / patchModelTags / downloadJson / resyncWorkflow / handleLoadPending）。
 *  hook 接收原始状态 setter + trpc mutation，返回稳定回调；组件只留状态与 JSX。
 *  归位 hooks/（规范 17 §17.2 ②）。`setImportErr` 改名 `setActionError`：它承接
 *  动作失败（删除/下载/同步/载入），按 §17.5.4 走「只有用户重试才清」的通道。 */
import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTRPC, type RouterInputs, type RouterOutputs } from "~/trpc/react";
import { runAsyncAction, type ActionReport } from "~/lib/async-action";
import { downloadJson as saveJsonFile } from "~/lib/browser-io";
import { vanillaApi } from "~/trpc/vanilla";
import { errorText } from "~/lib/error-message";
import type { WorkflowJsonDiff } from "~/lib/workflow/workflow-json-diff";
import { omitKey } from "~/lib/omit-key";
import { useToast } from "../../ToastProvider";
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
async function readDownloadDir(): Promise<DownloadTarget | null> {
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

function useOnlineCopyFlow(args: {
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
      if (!current) return;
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
export function useWorkflowActions(args: UseWorkflowActionsArgs) {
  const {
    setDeleting,
    setPendingDelete,
    setActionError,
    runBundle,
    runConvert,
    runResync,
    runPublish,
    runExportLocal,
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
  } = args;
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const toast = useToast();
  /** 一次「库里那一行被改写」之后要作废的客户端缓存（ISSUE #6354）。
   *
   *  `detail` 是详情面板的数据源、`detailFull` 是带服务端富化 IO 的那一份（预览
   *  表单读它）、`list` 是所有按行数据派生的角标与对比页签目标的来源 —— 漏掉
   *  `list`，本地 rows 就还是旧行，「磁盘当前内容（未同步）」会一直挂在盘上。
   *  三处调用点（patchWorkflowIO / patchParamMap / resyncWorkflow）共用这一份，
   *  别再各抄一遍（§12.12）。 */
  const invalidateWorkflowCaches = useCallback(
    async (id: string) => {
      await queryClient.invalidateQueries(trpc.workflow.detail.queryFilter({ id }));
      await queryClient.invalidateQueries(trpc.workflow.detailFull.queryFilter({ id }));
      await queryClient.invalidateQueries(trpc.workflow.list.queryFilter());
    },
    [trpc, queryClient],
  );
  const [conflictDialog, setConflictDialog] = useState<LocalConflictDialogState | null>(null);
  /* 反馈通道适配：**成功静默**（这一批动作大多刷新列表即可见，
   * 再弹一句是噪声），失败走 toast（规范 16 §16.2.4.30）。 */
  const report: ActionReport = useCallback(
    (kind, detail) => {
      if (kind === "err") {
        toast.error(detail);
      }
    },
    [toast],
  );
  const {
    closeOnlineCopyConfirm,
    handleConvertToOfficial,
    handleConvertToOnline,
    handlePublishToOnline,
    onlineCopyConfirm,
    resolveOnlineCopyConfirm,
  } = useOnlineCopyFlow({
    convertMut,
    convertOfficialMut,
    load,
    publishMut,
    queryClient,
    report,
    runConvert,
    runPublish,
    trpc,
  });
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
  /** 多模式持久化。乐观更新本地列表，失败则回滚（重新拉取列表）。 */
  const patchModes = useCallback(
    async (id: string, modes: Array<string>, defaultMode: string) => {
      setWorkflows((prev) =>
        prev.map((workflow) =>
          workflow.id === id
            ? { ...workflow, modes, defaultMode, taskType: defaultMode }
            : workflow,
        ),
      );
      // taskType 与 defaultMode 一并回写：服务端仅在显式传入时才更新该列，
      // 缺了它 DB 的 taskType 会与本地乐观更新的值漂移（旧 type 筛选失准）。
      const result = await runAsyncAction(
        () =>
          updateMut.mutateAsync({
            id,
            modes,
            defaultMode,
            taskType: defaultMode,
          }),
        { report, failureText: "更新模式失败" },
      );
      /* 失败回滚：重新拉取列表，本地乐观更新的值被服务端真值替换。 */
      if (!result.ok) {
        void load();
      }
    },
    [setWorkflows, updateMut, report, load],
  );

  /** 模型标签绑定持久化。乐观更新本地列表，失败回滚。
   *  返回 `null` = 成功；否则回传失败文案（绑定唯一性的冲突原因，ISSUE #4102），
   *  供绑定弹窗就地展示 —— 全局 report 照常走动作错误通道。 */
  const patchModelTags = useCallback(
    async (id: string, names: Array<string>): Promise<string | null> => {
      setWorkflows((prev) =>
        prev.map((workflow) => (workflow.id === id ? { ...workflow, modelTags: names } : workflow)),
      );
      const result = await runAsyncAction(() => updateMut.mutateAsync({ id, modelTags: names }), {
        report,
        failureText: "更新模型标签失败",
      });
      if (!result.ok) {
        void load();
        return result.detail;
      }
      return null;
    },
    [setWorkflows, updateMut, report, load],
  );

  /** 对外参数落点（`paramMap.source.mode:<模式>`）持久化。
   *
   *  与 `patchWorkflowIO` 同一路径（PATCH 整列 + 失效 detail / detailFull / list
   *  缓存）：库里拖一条线改落点，预览与编辑器都不该读到一个过期的 paramMap。
   *  **列表也要失效**（ISSUE #4974）：列表角标的封装状态由行的 paramMap 派生，
   *  只失效 detail 的话，列表查询（30s staleTime + 关闭窗口聚焦刷新）拿到的
   *  还是旧行，角标停在 ⚠️ 直到切视图重挂。 */
  const patchParamMap = useCallback(
    async (id: string, paramMap: Record<string, unknown>) => {
      await runAsyncAction(
        async () => {
          await updateMut.mutateAsync({ id, paramMap });
          await invalidateWorkflowCaches(id);
        },
        { report, failureText: "更新参数映射失败" },
      );
    },
    [updateMut, invalidateWorkflowCaches, report],
  );

  /** 整体落库 workflowIO（详情预览里改 seed「控件后行为」等参数级配置）。
   *  成功后失效 detail / detailFull / list 缓存：detailFull 才是预览表单的数据源
   * （它带服务端富化的 defaultValue），只失效 detail 的话富化 IO 的缓存查询不会
   *  重拉 → 默认值不刷新；列表同理（角标随行数据的封装状态走，ISSUE #4974）。 */
  const patchWorkflowIO = useCallback(
    async (id: string, workflowIO: Record<string, unknown>) => {
      await runAsyncAction(
        async () => {
          await updateMut.mutateAsync({ id, workflowIO });
          await invalidateWorkflowCaches(id);
        },
        { report, failureText: "更新参数配置失败" },
      );
    },
    [updateMut, invalidateWorkflowCaches, report],
  );

  /** 下载当前工作流 JSON —— 下载的是**这条工作流自己的原件**
   *  （ComfyUI 的工作流 / RAW 格式，与导入时逐字一致）。 */
  const downloadJson = useCallback(
    async (id: string, name: string) => {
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
            // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
            if (payload === null || payload === undefined) {
              toast.error("下载失败", "该工作流没有可下载的内容");
              return true;
            }
            // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
            const filename = `${tpl.name ?? name}.json`;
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

  /** 打开本机下载目录（#6221）。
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
      toast.error("打不开下载目录", errorText(error, "请求失败"));
    }
  }, [toast]);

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
            // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
            if (d && "missing" in d && d.missing === true) {
              toast.error("同步失败", "磁盘文件已不存在，无法同步（请检查路径或重新载入）");
              // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
            } else if (d && "unchanged" in d && d.unchanged === true) {
              toast.info("磁盘文件未变化", name);
              // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
            } else if (d && "updated" in d && d.updated === true) {
              toast.success("已同步磁盘内容", name);
              /* #4377：同步后新版本里断掉的 IO 连线要提示重新配置。 */
              // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
              const broken = d.broken ?? [];
              if (broken.length > 0) {
                toast.error(
                  `同步完成，但 ${broken.length} 条 IO 连线已断开，请重新配置`,
                  broken.map((wire) => `${wire.entryId} ⇢ ${wire.ioKey}`).join("；"),
                );
              }
              /* #6354：同步改的是**库里那一行**，所以列表行（`diskDirty` 由它派生）
               * 与详情两份查询都必须作废 —— 只 `load()` 时本地 state 还是旧行，
               * dirty 停在 true，对比页签的「磁盘当前内容（未同步）」目标与差异
               * 一个字节都不动，用户看到的是「点了同步、对比却没刷新」。
               *
               * 详情缓存（服务端 30s TTL）另有入口侧清（mutation 里的
               * `invalidateWorkflowDetailCache`），这里失效的是**客户端**那份
               * react-query 缓存；两者缺一都是「同步完还是旧内容」（ISSUE #288）。 */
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

  /** 在线行一键转本地编辑副本（#5341 + ISSUE #5659）：复制语义 —— 在线行原地不动。
   *  先查同名本地磁盘行：有冲突则打开差异对比弹窗，由用户选择取消 / 覆盖 / 另存为新名；
   *  无冲突保持原有转本地行为。 */
  const handleExportForLocalEdit = useCallback(
    async (id: string, name: string) => {
      await runExportLocal(id, async () => {
        const check = await queryClient.fetchQuery(
          trpc.workflow.localConflicts.queryOptions({ id }),
        );
        if (check.hasConflicts) {
          setConflictDialog({ conflicts: check.conflicts, id, name });
          return;
        }
        const result = await runAsyncAction(() => exportMut.mutateAsync({ id }), {
          report,
          failureText: "转本地失败",
          successText: `已转本地编辑副本：${name}（ComfyUI 工作流目录）`,
        });
        if (result.ok) void load();
      });
    },
    [runExportLocal, queryClient, trpc, exportMut, report, load],
  );

  /** 冲突窗口三分支：取消 / 覆盖既有本地行 / 另存为新名（不覆盖、不重复）。 */
  const resolveConflict = useCallback(
    async (choice: LocalConflictChoice) => {
      const dialog = conflictDialog;
      setConflictDialog(null);
      if (dialog === null || choice === "cancel") return;
      await runExportLocal(dialog.id, async () => {
        const result = await runAsyncAction(
          () => exportMut.mutateAsync({ id: dialog.id, mode: choice }),
          {
            report,
            failureText: "转本地失败",
            successText:
              choice === "overwrite"
                ? `已覆盖本地同名工作流：${dialog.name}`
                : "已另存为新名转本地",
          },
        );
        if (result.ok) void load();
      });
    },
    [conflictDialog, runExportLocal, exportMut, report, load],
  );

  const closeConflict = useCallback(() => {
    setConflictDialog(null);
  }, []);

  /** 把磁盘上发现的一个文件经单文件导入
   *  路由载入 DB（唯一受支持的本地导入流程）。 */
  const handleLoadPending = useCallback(
    async (pending: { id: string; name: string; sourcePath: string }) => {
      setPendingLoading((state) => ({ ...state, [pending.id]: true }));
      const result = await runAsyncAction(
        () => createMut.mutateAsync({ sourcePath: pending.sourcePath, name: pending.name }),
        { report, failureText: "载入失败", successText: `已载入「${pending.name}」` },
      );
      if (result.ok) void load();
      setPendingLoading((state) => omitKey(state, pending.id));
    },
    [setPendingLoading, createMut, report, load],
  );

  return {
    handleDelete,
    patchModes,
    patchModelTags,
    patchParamMap,
    patchWorkflowIO,
    downloadJson,
    openDownloadDir,
    resyncWorkflow,
    handleConvertToOnline,
    handleConvertToOfficial,
    handlePublishToOnline,
    handleExportForLocalEdit,
    handleLoadPending,
    /** 转本地同名冲突对话状态 + 三分支处理（ISSUE #5659）。 */
    conflictDialog,
    resolveConflict,
    closeConflict,
    /** 发布/转官方同名覆盖确认（#5732）。 */
    onlineCopyConfirm,
    resolveOnlineCopyConfirm,
    closeOnlineCopyConfirm,
  };
}
