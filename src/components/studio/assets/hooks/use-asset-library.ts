"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */

// ── 资产库：逻辑层（规范 17 §17.2 第②层）──────────────────────────────
// 承载列表查询（归属 / 分类 / 关键词）、卡片尺寸档（本地记忆）、详情弹层与删除。
// AssetLibrary 视图只消费本 hook 返回的 controller，不再自己发请求。

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";
import { runAsyncAction } from "~/lib/async-action";
import { errorText } from "~/lib/error-message";
import { readFileAsDataUrl } from "~/lib/file-io";
import type { RouterOutputs } from "~/trpc/react";
import { useDebouncedValue } from "~/components/ui/use-debounced-value";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { useReentrancyLock } from "~/components/ui/use-reentrancy-lock";

import { useToast } from "../../ToastProvider";
import { useTRPC } from "~/trpc/react";
import {
  ASSET_CATEGORIES,
  ASSET_SIZE_PRESETS,
  assetCategoryLabel,
  isAssetSizeKey,
  type AssetCategoryKey,
  type AssetSizeKey,
} from "../asset-categories";

/** 批量动作结果条（#6061）：逐条点名失败，与历史页 `HistoryBatchReport` 同一口径。 */
export type AssetBatchReport = {
  action: string;
  failed: Array<{ id: string; message: string; name: string }>;
  ok: number;
};

/** 尺寸档的本地记忆键（v1：换档位结构时开新键）。 */
const SIZE_STORAGE_KEY = "comfyapp:asset-grid-size:v1";

/** 尺寸档的默认档：与设计稿主视图一致（4 列）。 */
const DEFAULT_SIZE: AssetSizeKey = "standard";

/** 搜索词防抖：输入框显示即时，喂给列表查询的值降频（#5205 / 规范 16 值侧唯一出口）。 */
const SEARCH_DEBOUNCE_MS = 250;

function readStoredSize(): AssetSizeKey {
  const stored = readStorageJson<string>(SIZE_STORAGE_KEY, DEFAULT_SIZE);
  return isAssetSizeKey(stored) ? stored : DEFAULT_SIZE;
}

/** 列表接口的行形状（服务端响应原样；createdAt 跨 JSON 边界转字符串）。 */
export type AssetListItem = Omit<RouterOutputs["asset"]["list"]["items"][number], "createdAt"> & {
  createdAt: string;
};

/** 列表行的完整形状（createdAt 已是字符串）：网格 / 选择集共用。 */
export type AssetRow = AssetListItem & { createdAt: string };

/** 详情接口的行形状（含完整生成参数快照）。 */
export type AssetDetail = RouterOutputs["asset"]["detail"];

export type AssetLibraryController = {
  /** 批量动作结果条（最近一次批量删除 / 移动…；null = 无）。 */
  batchReport: AssetBatchReport | null;
  /** 取消删除（ConfirmDialog 的关闭侧）。 */
  cancelRemove: () => void;
  /** 当前分类（七个固定键之一；切分类经 switchCategory 校验收敛）。 */
  category: AssetCategoryKey;
  /** 关闭详情弹层。 */
  closeDetail: () => void;
  /** 删除（非阻塞确认由视图挂 ConfirmDialog 承接）。 */
  confirmRemove: () => Promise<void>;
  /** 批量删除（#5811 / #6060 / #6061）：**串行**逐条删（桌面壳 SQLite 单写者，不 N 条并发），
   *  逐条点名失败 + 结果条 `batchReport`；**在飞期间重入 no-op** + `removingMany` 供 `ConfirmDialog` 的 `pending`。 */
  confirmRemoveMany: (ids: ReadonlyArray<string>) => Promise<void>;
  /** 删除进行中（按钮禁用）。 */
  deleting: boolean;
  /** 详情弹层的内容（打开时现取；关闭时为 null）。 */
  detail: AssetDetail | null;
  /** 详情读取失败的原因（#5982 P0）：null = 没失败或正在重试。非 null 时详情弹窗换错误态。 */
  detailError: string | null;
  /** 详情弹层正在展示的资产 id。 */
  detailId: string | null;
  detailLoading: boolean;
  /** 空态文案（区分「还没有资产」与「当前筛选下没有」）。 */
  empty: { hint: string; title: string };
  /** 资产行（列表接口的形状）。 */
  items: Array<AssetListItem & { createdAt: string }>;
  /** 列表查询失败的可读原因（#6096：读失败 ≠ 该分类还没有资产）。null = 没失败。 */
  listError: string | null;
  loading: boolean;
  /** 打开 / 关闭详情弹层。 */
  openDetail: (id: string) => void;
  /** 打开删除确认弹窗（非阻塞，与历史页同一纪律）。 */
  openRemove: (id: string) => void;
  /** 关键词（受控输入）。 */
  q: string;
  refresh: () => void;
  /** 待删除目标（ConfirmDialog 的 open 侧）。 */
  removeTarget: string | null;
  /** 批量删除在飞（`ConfirmDialog` `pending` / 防重入，#6060）。 */
  removingMany: boolean;
  /** 重取当前详情（#5982 P0）：详情读取失败弹窗里的重试出口，直接透传 `detailQ.refetch`。 */
  retryDetail: () => void;
  /** 归属两档（公共 / 项目；「全部」档随树形目录改版移除，#4943）。 */
  scope: "public" | "project";
  /** 选中目录（树节点点击；选分类根传 null）。 */
  selectFolder: (path: string | null) => void;
  setQ: (q: string) => void;
  setScope: (scope: "public" | "project") => void;
  /** 网格尺寸档（本地记忆，跨会话保留）。 */
  setSize: (size: AssetSizeKey) => void;
  size: AssetSizeKey;
  /** 当前选中的目录路径（null = 分类根）。 */
  subdirPath: string | null;
  /** 切分类（同时回到该分类根目录）。 */
  switchCategory: (category: string) => void;
  /** 上传本地图片到当前分类 / 目录（公共资产档）；项目资产走历史页入库。 */
  uploadFiles: (files: Array<File>) => Promise<void>;
  /** 上传在途（按钮禁用 / 进度文案）。 */
  uploading: boolean;
};

/**
 * 资产库的全部逻辑。列表按服务端 take 截断（默认 120、上限 200），**没有**继续
 * 加载 —— 界面上的「选择已加载的 N 份」说的就是这一页（ISSUE #6068：此前文档
 * 写「超出走加载更多」与实现不符，实际没有那一格）；
 * 详情在打开时现取；删除走非阻塞确认（与历史页同一纪律）。
 */
export function useAssetLibrary(): AssetLibraryController {
  const trpc = useTRPC();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [scope, setScope] = useState<"public" | "project">("public");
  const [category, setCategory] = useState<AssetCategoryKey>("reference");
  const [subdirPath, setSubdirPath] = useState<string | null>(null);
  const [q, setQ] = useState<string>("");
  /* 显示即时、请求滞后：q 给输入框，debouncedQ 喂列表查询与空态（#5205）。 */
  const debouncedQ = useDebouncedValue(q, SEARCH_DEBOUNCE_MS);
  const [size, setSize] = useState<AssetSizeKey>(DEFAULT_SIZE);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);

  /* 尺寸档从 localStorage 恢复（SSR / 隐私模式回落默认档）。 */
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- 本地记忆 hydrate（与 canvas-settings 同族）
    setSize(readStoredSize());
  }, []);

  const setSizeAndRemember = useCallback((next: AssetSizeKey) => {
    setSize(next);
    writeStorageJson(SIZE_STORAGE_KEY, next);
  }, []);

  const listQ = useQuery(
    trpc.asset.list.queryOptions({
      scope,
      category,
      mediaType: "all",
      q: debouncedQ.trim() === "" ? undefined : debouncedQ.trim(),
      ...(subdirPath === null ? {} : { subdirPrefix: subdirPath }),
    }),
  );

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: trpc.asset.list.queryKey() });
  }, [queryClient, trpc]);

  const deleteMutation = useMutation(trpc.asset.delete.mutationOptions());
  const confirmRemove = useCallback(async () => {
    const id = removeTarget;
    if (id === null) {
      return;
    }
    setRemoveTarget(null);
    await runAsyncAction(
      async () => {
        await deleteMutation.mutateAsync({ id });
        return { ok: true as const };
      },
      {
        report: (kind, detail) => (kind === "ok" ? toast.info(detail) : toast.error(detail)),
        failureText: "删除资产失败",
        successText: "已删除资产",
      },
    );
    refresh();
  }, [deleteMutation, refresh, removeTarget, toast]);

  /* #6060 在飞门禁 + #6061 串行 + 逐条点名失败 + 结果条。 */
  const removingManyAction = useBusyAction();
  const removingManyLock = useReentrancyLock();
  const [batchReport, setBatchReport] = useState<AssetBatchReport | null>(null);
  const nameOf = useCallback(
    (id: string): string => listQ.data?.items.find((item) => item.id === id)?.name ?? id,
    [listQ.data],
  );

  const confirmRemoveMany = useCallback(
    async (ids: ReadonlyArray<string>): Promise<void> => {
      if (ids.length === 0 || removingManyLock.isLocked()) {
        return;
      }
      if (!removingManyLock.tryEnter()) {
        return; // #6060：在飞期间重入 no-op
      }
      try {
        await removingManyAction.run(async () => {
          let ok = 0;
          const failed: AssetBatchReport["failed"] = [];
          for (const id of ids) {
            try {
              // oxlint-disable-next-line no-await-in-loop -- #6061 串行逐条，桌面壳 SQLite 单写者；逐条汇总成败不能并发吞错
              await deleteMutation.mutateAsync({ id });
              ok += 1;
            } catch (error) {
              failed.push({ id, message: errorText(error, "删除失败"), name: nameOf(id) });
            }
          }
          refresh();
          if (ok > 0) {
            toast.info(`已删除 ${String(ok)} 份资产`);
          }
          if (failed.length > 0) {
            toast.error(
              `${String(failed.length)} 份资产删除失败：${failed.map((f) => `${f.name}（${f.message}）`).join("、")}`,
            );
          }
          setBatchReport({ action: "删除资产", failed, ok });
        });
      } finally {
        removingManyLock.exit();
      }
    },
    [deleteMutation, nameOf, refresh, removingManyAction, removingManyLock, toast],
  );

  const uploadMutation = useMutation(trpc.asset.createFromUpload.mutationOptions());
  const uploadFiles = useCallback(
    async (files: Array<File>) => {
      if (files.length === 0) {
        return;
      }
      if (scope === "project") {
        toast.error("项目资产请在项目内从历史页加入；公共资产可直接上传");
        return;
      }
      /* 各文件互不依赖：并行上传，失败逐条收集（顺序失败不挡其余文件）。 */
      const results = await Promise.all(
        files.map(async (file) => {
          try {
            const dataUrl = await readFileAsDataUrl(file);
            await uploadMutation.mutateAsync({
              category,
              dataUrl,
              fileName: file.name,
              scope: "public",
              ...(subdirPath === null ? {} : { subdir: subdirPath }),
            });
            return null;
          } catch (error) {
            return `${file.name}：${errorText(error, "上传失败")}`;
          }
        }),
      );
      const ok = results.filter((failure) => failure === null).length;
      const failures = results.filter((failure) => failure !== null);
      refresh();
      if (ok > 0) {
        toast.info(`已上传 ${String(ok)} 个文件到「${assetCategoryLabel(category)}」`);
      }
      if (failures.length > 0) {
        toast.error(`部分文件上传失败：${failures[0] ?? ""}`);
      }
    },
    [category, refresh, scope, subdirPath, toast, uploadMutation],
  );

  const detailQ = useQuery(
    trpc.asset.detail.queryOptions({ id: detailId ?? "" }, { enabled: detailId !== null }),
  );

  /* 传给 memo 卡片的回调：跨渲染稳定引用（规范 14 C7）。 */
  const openDetail = useCallback((id: string) => {
    setDetailId(id);
  }, []);
  const closeDetail = useCallback(() => {
    setDetailId(null);
  }, []);
  const openRemove = useCallback((id: string) => {
    setRemoveTarget(id);
  }, []);
  const cancelRemove = useCallback(() => {
    setRemoveTarget(null);
  }, []);

  const items = useMemo(() => {
    const rows = listQ.data?.items ?? [];
    return rows.map((row) => ({ ...row, createdAt: String(row.createdAt) }));
  }, [listQ.data]);

  const empty = useMemo(() => {
    if (debouncedQ.trim() !== "" || subdirPath !== null) {
      return { title: "没有符合条件的资产", hint: "换个目录或关键词，或先把生成结果加入资产库。" };
    }
    /* 分类级空态（#5810）：任何一个分类为 0 都只描述这个分类，不冒充全局空库。 */
    const label = assetCategoryLabel(category);
    if (scope === "project") {
      return {
        title: `「${label}」分类还没有项目资产`,
        hint: "到「历史」页把满意的生成结果加入项目资产；项目资产需要指定所属项目。",
      };
    }
    return {
      title: `「${label}」分类还没有资产`,
      hint: "到「历史」页把满意的生成结果加入资产库，或直接上传图片文件——它们会沉淀在这里。",
    };
  }, [category, debouncedQ, scope, subdirPath]);

  return {
    category,
    confirmRemove,
    confirmRemoveMany,
    batchReport,
    removingMany: removingManyAction.busy,
    deleting: deleteMutation.isPending,
    detail: detailQ.isSuccess ? detailQ.data : null,
    /* 详情读取失败 ≠ 不存在（#5982 P0）：isError 时把错误文本给到视图，
       同时 refetch 期间清掉旧错误以免弹窗「停在失败」。 */
    detailError:
      detailQ.isError && !detailQ.isFetching ? errorText(detailQ.error, "读取资产详情失败") : null,
    detailLoading: detailQ.isPending,
    empty,
    loading: listQ.isPending,
    /* #6096：列表查询失败 ≠ 该分类还没有资产；旧版只有 detailError（弹窗用），
     * 列表 error 没出口。 */
    listError: listQ.isError ? errorText(listQ.error, "资产列表读取失败") : null,
    removeTarget,
    cancelRemove,
    openDetail,
    closeDetail,
    detailId,
    openRemove,
    q,
    setQ,
    size,
    setSize: setSizeAndRemember,
    scope,
    setScope,
    switchCategory: (next) => {
      /* 字符串出口收敛回七个固定键（树 / 弹窗都只传登记过的键）。 */
      const key = ASSET_CATEGORIES.find((option) => option.key === next)?.key;
      if (key === undefined) {
        return;
      }
      setCategory(key);
      setSubdirPath(null);
    },
    subdirPath,
    selectFolder: (path) => {
      setSubdirPath(path);
    },
    items,
    refresh,
    /* 重试出口给弹窗的「重试」按钮；refetch 触发后 hook 侧 isError && isFetching 会把
       detailError 清空、视图退回骨架态，成功或再失败再切相应视图（#5982 P0）。 */
    retryDetail: () => {
      void detailQ.refetch();
    },
    uploadFiles,
    uploading: uploadMutation.isPending,
  };
}

/** 调研页（脸库 / 风格库）远端生图结果的入库候选：没有任务行，参数由调用方随行带。 */
export type AssetCandidate = {
  category: AssetCategoryKey;
  modelName?: string;
  negativePrompt?: string;
  params?: Record<string, unknown>;
  prompt: string;
  sourceUrl: string;
  workflowName?: string;
};

/** 「加入资产库」弹窗的逻辑（历史页与调研页共用；与列表页互不共享状态）。 */
export function useAddToAssetLibrary(onDone?: () => void) {
  const trpc = useTRPC();
  const toast = useToast();
  const queryClient = useQueryClient();
  const mutation = useMutation(trpc.asset.createFromTask.mutationOptions());
  const urlMutation = useMutation(trpc.asset.createFromUrl.mutationOptions());

  const addToLibrary = useCallback(
    async (args: {
      category: AssetCategoryKey;
      projectId?: string;
      scope: "public" | "project";
      subdir?: string;
      taskId: string;
    }): Promise<boolean> => {
      const result = await runAsyncAction(
        async () => {
          const res = await mutation.mutateAsync({
            category: args.category,
            ...(args.projectId === undefined ? {} : { projectId: args.projectId }),
            scope: args.scope,
            ...(args.subdir === undefined || args.subdir === "" ? {} : { subdir: args.subdir }),
            taskId: args.taskId,
          });
          /* 成功文案按入库结论定制（信封的 `detail` 由 runAsyncAction 原样
           * 上屏）：全部重复不是失败，但也不能说「已加入」。 */
          return {
            ok: true,
            detail:
              res.created === 0 && res.duplicated > 0
                ? "该资产已在此目录中"
                : res.skipped > 0
                  ? `已加入资产库（${res.skipped} 张读取失败已跳过）`
                  : "已加入资产库",
          };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.info(detail) : toast.error(detail)),
          failureText: "加入资产库失败，请稍后重试",
        },
      );
      if (result.ok) {
        /* 写后失效列表缓存：全局 staleTime 30s（src/trpc/query-client.ts）内，
         * 资产库页会继续显示加入前的旧列表（空态 / 角标不变），像「加入了
         * 却没进去」。与同文件删除路径的 refresh() 同一纪律：写成功即失效
         * asset.list，两个视图立刻看到新资产。 */
        await queryClient.invalidateQueries({ queryKey: trpc.asset.list.queryKey() });
        onDone?.();
      }
      return result.ok;
    },
    [mutation, onDone, queryClient, toast, trpc],
  );

  /** 批量版：逐条调用同一个 createFromTask，返回成功数与失败明细（#5704）。
   *  刻意不在循环里 toast：批量结果由调用方汇总一次，避免 N 条成功弹 N 次。 */
  const addManyToLibrary = useCallback(
    async (args: {
      category: AssetCategoryKey;
      projectId?: string;
      scope: "public" | "project";
      subdir?: string;
      taskIds: Array<string>;
    }): Promise<{ failed: Array<{ message: string; taskId: string }>; ok: number }> => {
      let ok = 0;
      const failed: Array<{ message: string; taskId: string }> = [];
      for (const taskId of args.taskIds) {
        try {
          // oxlint-disable-next-line no-await-in-loop -- 逐条入库要按任务汇总成败，不能并发吞错
          await mutation.mutateAsync({
            category: args.category,
            ...(args.projectId === undefined ? {} : { projectId: args.projectId }),
            scope: args.scope,
            ...(args.subdir === undefined || args.subdir === "" ? {} : { subdir: args.subdir }),
            taskId,
          });
          ok += 1;
        } catch (error) {
          failed.push({ taskId, message: errorText(error, "加入资产库失败") });
        }
      }
      if (ok > 0) {
        await queryClient.invalidateQueries({ queryKey: trpc.asset.list.queryKey() });
      }
      return { failed, ok };
    },
    [mutation, queryClient, trpc],
  );

  /** 远端生图结果入库（无任务行）：复用同一个弹窗的归属 / 分类 / 子目录，走 createFromUrl。 */
  const addFromCandidate = useCallback(
    async (
      args: AssetCandidate & {
        projectId?: string;
        scope: "public" | "project";
        subdir?: string;
      },
    ): Promise<boolean> => {
      const result = await runAsyncAction(
        async () => {
          await urlMutation.mutateAsync({
            category: args.category,
            ...(args.modelName === undefined ? {} : { modelName: args.modelName }),
            ...(args.negativePrompt === undefined ? {} : { negativePrompt: args.negativePrompt }),
            ...(args.params === undefined ? {} : { params: args.params }),
            ...(args.projectId === undefined ? {} : { projectId: args.projectId }),
            prompt: args.prompt,
            scope: args.scope,
            sourceUrl: args.sourceUrl,
            ...(args.subdir === undefined || args.subdir === "" ? {} : { subdir: args.subdir }),
            ...(args.workflowName === undefined ? {} : { workflowName: args.workflowName }),
          });
          return { ok: true, detail: "已加入资产库" };
        },
        {
          report: (kind, detail) => (kind === "ok" ? toast.info(detail) : toast.error(detail)),
          failureText: "加入资产库失败，请稍后重试",
        },
      );
      if (result.ok) {
        await queryClient.invalidateQueries({ queryKey: trpc.asset.list.queryKey() });
        onDone?.();
      }
      return result.ok;
    },
    [onDone, queryClient, toast, trpc, urlMutation],
  );

  return {
    addFromCandidate,
    addManyToLibrary,
    addToLibrary,
    pending: mutation.isPending || urlMutation.isPending,
  };
}
/** 尺寸档 → 网格列宽（Tailwind 任意值走 style，避免动态类名被 purge）。 */
export function assetGridStyle(size: AssetSizeKey): CSSProperties {
  const preset = ASSET_SIZE_PRESETS[size];
  return {
    gridTemplateColumns: `repeat(auto-fill, minmax(${preset.minWidth}px, 1fr))`,
  };
}
