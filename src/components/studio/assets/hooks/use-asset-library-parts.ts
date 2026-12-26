"use client";
/* sequential-await: 相关记录串行逐条，桌面壳 SQLite 单写者；逐条汇总成败不能并发吞错 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";
import { errorText } from "~/lib/error-message";
import type { RouterOutputs } from "~/trpc/react";
import { useDebouncedValue } from "~/components/ui/use-debounced-value";
import { useTRPC } from "~/trpc/react";
import { ASSET_CATEGORIES, assetCategoryLabel, isAssetSizeKey } from "../asset-categories";
import type { AssetCategoryKey, AssetSizeKey } from "../asset-categories";
import type { AssetRegeneratePlan } from "~/lib/workshop/asset-regenerate";
import { useAssetDelete, type AssetBatchReport } from "./use-asset-delete";
import { useAssetUpload, type AssetUploadOptions } from "./use-asset-upload";

export type { AssetBatchReport } from "./use-asset-delete";
export type { AssetUploadOptions } from "./use-asset-upload";

/** 尺寸档的本地记忆键（v1：换档位结构时开新键）。 */
export const SIZE_STORAGE_KEY = "comfyapp:asset-grid-size:v1";

/** 尺寸档的默认档：与设计稿主视图一致（4 列）。 */
export const DEFAULT_SIZE: AssetSizeKey = "standard";

/** 搜索词防抖：输入框显示即时，喂给列表查询的值降频（相关记录 / 规范 16 值侧唯一出口）。 */
export const SEARCH_DEBOUNCE_MS = 250;

export function readStoredSize(): AssetSizeKey {
  const stored = readStorageJson<string>(SIZE_STORAGE_KEY, DEFAULT_SIZE);
  return isAssetSizeKey(stored) ? stored : DEFAULT_SIZE;
}

/** 列表接口的行形状（服务端响应原样；createdAt 跨 JSON 边界转字符串）。 */
export type AssetListItem = Omit<RouterOutputs["asset"]["list"]["items"][number], "createdAt"> & {
  createdAt: string;
};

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
  /** 批量删除（相关记录 / 相关记录 / 相关记录）：**串行**逐条删（桌面壳 SQLite 单写者，不 N 条并发），
   *  逐条点名失败 + 结果条 `batchReport`；**在飞期间重入 no-op** + `removingMany` 供 `ConfirmDialog` 的 `pending`。 */
  confirmRemoveMany: (ids: ReadonlyArray<string>) => Promise<void>;
  /** 删除进行中（按钮禁用）。 */
  deleting: boolean;
  /** 详情弹层的内容（打开时现取；关闭时为 null）。 */
  detail: AssetDetail | null;
  /** 详情读取失败的原因（相关记录 P0）：null = 没失败或正在重试。非 null 时详情弹窗换错误态。 */
  detailError: string | null;
  /** 详情弹层正在展示的资产 id。 */
  detailId: string | null;
  detailLoading: boolean;
  /** 空态文案（区分「还没有资产」与「当前筛选下没有」）。 */
  empty: { hint: string; title: string };
  /** 资产行（列表接口的形状）。 */
  items: Array<AssetListItem & { createdAt: string }>;
  /** 列表查询失败的可读原因（相关记录：读失败 ≠ 该分类还没有资产）。null = 没失败。 */
  listError: string | null;
  loading: boolean;
  /** 打开 / 关闭详情弹层。 */
  openDetail: (id: string) => void;
  /** 打开删除确认弹窗（非阻塞，与历史页同一纪律）。 */
  openRemove: (id: string) => void;
  /** 关键词（受控输入）。 */
  q: string;
  refresh: () => void;
  /** 按参数重生成计划（详情弹窗展示「快照值 → 将要使用的值」与预填按钮）。 */
  regenerateError: string | null;
  regenerateLoading: boolean;
  regeneratePlan: AssetRegeneratePlan | null;
  /** 待删除目标（ConfirmDialog 的 open 侧）。 */
  removeTarget: string | null;
  /** 批量删除在飞（`ConfirmDialog` `pending` / 防重入，相关记录）。 */
  removingMany: boolean;
  /** 重取当前详情（相关记录 P0）：详情读取失败弹窗里的重试出口，直接透传 `detailQ.refetch`。 */
  retryDetail: () => void;
  /** 归属两档（公共 / 项目；「全部」档随树形目录改版移除，相关记录）。 */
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
  /** 上传本地图片：归属 / 项目 / 分类 / 子目录由上传弹窗选择，缺省沿用当前筛选。 */
  uploadFiles: (files: Array<File>, options?: AssetUploadOptions) => Promise<void>;
  /** 上传在途（按钮禁用 / 进度文案）。 */
  uploading: boolean;
};

/**
 * 资产库的全部逻辑。列表按服务端 take 截断（默认 120、上限 200），**没有**继续
 * 加载 —— 界面上的「选择已加载的 N 份」说的就是这一页（相关记录：此前文档
 * 写「超出走加载更多」与实现不符，实际没有那一格）；
 * 详情在打开时现取；删除走非阻塞确认（与历史页同一纪律）。
 */
export function useAssetLibrary(): AssetLibraryController {
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const [scope, setScope] = useState<"public" | "project">("public");
  const [category, setCategory] = useState<AssetCategoryKey>("reference");
  const [subdirPath, setSubdirPath] = useState<string | null>(null);
  const [q, setQ] = useState<string>("");
  /* 显示即时、请求滞后：q 给输入框，debouncedQ 喂列表查询与空态（相关记录）。 */
  const debouncedQ = useDebouncedValue(q, SEARCH_DEBOUNCE_MS);
  const [size, setSize] = useState<AssetSizeKey>(DEFAULT_SIZE);
  const [detailId, setDetailId] = useState<string | null>(null);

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

  const deletion = useAssetDelete({ items: listQ.data?.items ?? [], refresh });

  const { uploadFiles, uploading } = useAssetUpload({
    category,
    refresh,
    scope,
    subdirPath,
  });

  const detailQ = useQuery(
    trpc.asset.detail.queryOptions({ id: detailId ?? "" }, { enabled: detailId !== null }),
  );
  const regenerateQ = useQuery(
    trpc.asset.regeneratePlan.queryOptions(
      { id: detailId ?? "" },
      { enabled: detailId !== null && detailQ.isSuccess },
    ),
  );

  /* 传给 memo 卡片的回调：跨渲染稳定引用（规范 14 C7）。 */
  const openDetail = useCallback((id: string) => {
    setDetailId(id);
  }, []);
  const closeDetail = useCallback(() => {
    setDetailId(null);
  }, []);
  const items = useMemo(() => {
    const rows = listQ.data?.items ?? [];
    return rows.map((row) => ({ ...row, createdAt: String(row.createdAt) }));
  }, [listQ.data]);

  const empty = useMemo(() => {
    if (debouncedQ.trim() !== "" || subdirPath !== null) {
      return { title: "没有符合条件的资产", hint: "换个目录或关键词，或先把生成结果加入资产库。" };
    }
    /* 分类级空态（相关记录）：任何一个分类为 0 都只描述这个分类，不冒充全局空库。 */
    const label = assetCategoryLabel(category);
    if (scope === "project") {
      return {
        title: `「${label}」分类还没有项目资产`,
        hint: "直接上传图片文件并选择所属项目，或到「历史」页把满意的生成结果加入项目资产。",
      };
    }
    return {
      title: `「${label}」分类还没有资产`,
      hint: "到「历史」页把满意的生成结果加入资产库，或直接上传图片文件——它们会沉淀在这里。",
    };
  }, [category, debouncedQ, scope, subdirPath]);

  return {
    ...deletion,
    category,
    detail: detailQ.isSuccess ? detailQ.data : null,
    /* 详情读取失败 ≠ 不存在（相关记录 P0）：isError 时把错误文本给到视图，
       同时 refetch 期间清掉旧错误以免弹窗「停在失败」。 */
    detailError:
      detailQ.isError && !detailQ.isFetching ? errorText(detailQ.error, "读取资产详情失败") : null,
    detailLoading: detailQ.isPending,
    regenerateError:
      regenerateQ.isError && !regenerateQ.isFetching
        ? errorText(regenerateQ.error, "读取重生成参数失败")
        : null,
    regenerateLoading: regenerateQ.isFetching,
    regeneratePlan: regenerateQ.data ?? null,
    empty,
    loading: listQ.isPending,
    /* 相关记录：列表查询失败 ≠ 该分类还没有资产；旧版只有 detailError（弹窗用），
     * 列表 error 没出口。 */
    listError: listQ.isError ? errorText(listQ.error, "资产列表读取失败") : null,
    openDetail,
    closeDetail,
    detailId,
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
       detailError 清空、视图退回骨架态，成功或再失败再切相应视图（相关记录 P0）。 */
    retryDetail: () => {
      void detailQ.refetch();
    },
    uploadFiles,
    uploading,
  };
}
