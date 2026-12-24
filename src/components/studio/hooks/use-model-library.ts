"use client";

// ── 工作室模型库：逻辑层（规范 17 §17.2 第②层）
// 承载模型列表（useQuery + 静默同步）与「当前目录 + 搜索」状态；视图只消费 controller，不直呼 options。
// 目录列由已同步的模型派生（所有 ComfyUI 目录默认启用，见 `~/lib/models` 的 `syncModels`）。
// 首屏口径：`list` 与 `sync` **并行**发车，`loading` 只表示「列表首次还没有数据」，
// 不被 sync 的全目录扫描挡住（串行会让用户对着空白等整轮扫描）；sync 后的 refetch 不置 loading。
// 因此这里没有「refetch 游离 promise + aliveRef」记账，也没有本地 loading state。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";
import { useToast } from "~/components/studio/panels/ToastProvider.tsx";
import { errorText } from "~/lib/error-message";

import {
  type ModelFolder,
  type ModelRow,
  type ModelSortKey,
  filterModels,
  foldersOf,
  sortModels,
} from "../models/model-library-config.ts";

/** 引用某个模型的工作流（详情侧栏 / 删除前置判据）。 */
export type ModelReference = { id: string; name: string };

export type ModelLibraryController = {
  /** 当前目录；`null` 表示还没有任何目录（空库）。 */
  activeFolder: string | null;
  /** 设置里是否填了 ComfyUI 路径（空态文案据此区分「没配路径」与「没模型」）。 */
  comfyuiPathConfigured: boolean;
  /** 当前目录 + 搜索词 + 排序后的行（视图直接渲染）。 */
  filtered: Array<ModelRow>;
  /** 左侧目录列（由模型数据派生，只含有模型的目录）。 */
  folders: Array<ModelFolder>;
  /** 列表查询失败的原因（null = 没失败）。失败态必须独立于空态呈现（#4236）：
   *  「加载失败」被空态文案盖住 = 谎报「没有模型」。 */
  loadError: string | null;
  /** 列表首次加载中（尚无数据）—— 驱动首屏骨架，不等后台同步。 */
  loading: boolean;
  models: Array<ModelRow>;
  /** 搜索关键字。 */
  q: string;
  /** 选中模型的引用清单（#5817）。 */
  references: Array<ModelReference>;
  referencesError: string | null;
  referencesLoading: boolean;
  /** 引用查询失败 = 引用状态**未知**（护栏必须按「不放行」处理，#6112）。 */
  referencesUnknown: boolean;
  /** 后台同步 / 刷新进行中：不挡首屏，只给轻指示。 */
  refreshing: boolean;
  /** 删除选中的模型（引用非空时服务端拒绝；拒绝文案走 toast）。 */
  removeModel: (id: string) => void;
  removing: boolean;
  /** 空库的「重新扫描」：先跑一轮全目录 sync，再用 list 回读（#5928）。
   *  与 `retry` 的区别：retry 只回读数据库，不看磁盘。 */
  rescan: () => void;
  /** 失败后的重试（重新拉取列表）。 */
  retry: () => void;
  /** 重试引用查询（错误分支的出口）。 */
  retryReferences: () => void;
  /** 在文件管理器里定位路径（打开所在目录 / 定位文件共用）。 */
  revealPath: (path: string, label: string) => void;
  /** 详情侧栏当前模型（不在列表里时为 null，例如刚被删除）。 */
  selectedModel: ModelRow | null;
  selectModel: (id: string | null) => void;
  setActiveFolder: (folder: string) => void;
  setQ: (q: string) => void;
  /** 排序档（#5817）：默认名称；筛选（目录 / 搜索）不受它影响。 */
  setSort: (sort: ModelSortKey) => void;
  sort: ModelSortKey;
};

export function useModelLibrary(): ModelLibraryController {
  const trpc = useTRPC();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [sort, setSort] = useState<ModelSortKey>("name");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const listQ = useQuery(trpc.model.list.queryOptions());
  const configQ = useQuery(trpc.model.configList.queryOptions());
  const referencesQ = useQuery(
    trpc.model.references.queryOptions({ id: selectedId ?? "" }, { enabled: selectedId !== null }),
  );
  const syncMut = useMutation(
    trpc.model.sync.mutationOptions({
      /* 挂载期静默同步失败不再无声（#4236）：用户看到的库可能因此落后于磁盘。 */
      onError: (e) => {
        toast.error(errorText(e, "模型同步失败"));
      },
    }),
  );
  const removeMut = useMutation(
    trpc.model.delete.mutationOptions({
      onError: (e) => {
        toast.error(errorText(e, "删除模型失败"));
      },
      onSuccess: (result) => {
        setSelectedId(null);
        toast.success(result.deletedFile ? "模型文件已删除" : "模型记录已移除（磁盘文件未找到）");
        void listQ.refetch().catch(() => {
          /* 错误态走 react-query */
        });
      },
    }),
  );
  const revealMut = useMutation(
    trpc.model.reveal.mutationOptions({
      onError: (e) => {
        toast.error(errorText(e, "打开失败"));
      },
      onSuccess: (result) => {
        if (result.ok) {
          toast.success(result.detail);
        } else {
          toast.error(result.detail);
        }
      },
    }),
  );

  /* 静默刷新：不置 `loading`（首屏骨架由 listQ.isLoading 驱动），
   * refetch 失败由 query 自身的 error 态承载 —— 这里不补 setState，
   * 也就没有「卸载后击穿环境」的入口（见文件头）。 */
  const reload = useCallback(() => {
    void listQ.refetch().catch(() => {
      /* 同上：错误态走 react-query */
    });
  }, [listQ]);

  /* 空库的「重新扫描」（#5928）：`reload` 只回读数据库，不看磁盘；这里必须
   * 先跑一轮 sync 再回读，否则用户刚放进目录的文件仍不会出现。 */
  const rescan = useCallback(() => {
    syncMut.mutate(undefined, {
      onSettled: () => {
        reload();
      },
    });
  }, [reload, syncMut]);

  /* `useQuery` / `useMutation` 返回的**对象每次渲染都是新引用**，把依赖它们的 `reload`
   * 放进 effect 依赖数组会让「effect 跑一次」变成「每渲染一次跑一次」；effect 体内
   * sync 完成又触发渲染，于是自激：实测静置时 `model.sync` 每 10~12ms 打一次（6 秒 505 次）。
   * 修法：把不稳的引用收进 ref，effect 只依赖 `[]` —— 语义本就是「挂载时同步一次」。
   * `reload` 每次渲染都是新函数，收进 ref；`syncMut.mutate` 是 mutation 稳定引用，直接用。 */
  const reloadRef = useRef(reload);

  /* 把最新一份 `reload` 同步进 ref。写在 effect 里而不是渲染期直接赋值：
   * 后者是并发渲染下不允许的副作用（被丢弃的那次渲染也会改 ref）。 */
  useEffect(() => {
    reloadRef.current = reload;
  });

  /* `syncMut` 是 `useMutation` 返回的对象（每次渲染都是新引用，见上面的自激说明），
   * 但它的 `.mutate` 本身在 react-query 里是稳定引用 ⇒ 挂载那一刻取一份收进 ref：
   * 「挂载时同步一次」的语义不变，也不再有需要靠 `oxlint-disable` 压规则的老虎口
   * （`react/rule-suppression`）。 */
  const syncMutateRef = useRef(syncMut.mutate);

  useEffect(() => {
    // 挂载时静默同步一次，让库反映磁盘现状；它与 list 的首帧**并行**发车，
    // defer 出 effect body（React 19 规则：effect 内不直接 setState）。
    const t = setTimeout(() => {
      syncMutateRef.current(undefined, {
        onSettled: () => {
          reloadRef.current();
        },
      });
    }, 0);
    return () => {
      clearTimeout(t);
    };
    /* `[]` 现在是真的「没有外部依赖」：`syncMut.mutate` 与 `reload` 都在 ref 里，
     * 其余在本 effect 里只读模块作用域的常量。 */
  }, []);

  /* react-query 数据 → 本地行：`models` 是 `listQ.data` 的纯派生，不是独立可变状态。
   * 服务端返回 `Model` 全行，`ModelRow` 是它的**子集**，结构上天然兼容。 */
  const models: Array<ModelRow> = useMemo(() => listQ.data?.models ?? [], [listQ.data]);

  const folders = useMemo(() => foldersOf(models), [models]);
  /* 选中目录失效（该目录已无模型 / 首次进入）时回落到第一项 —— 选择本身是 UI 状态，
   * 目录列表是数据的派生，两者不一致时以数据为准。 */
  const activeFolder = useMemo(() => {
    if (selectedFolder !== null && folders.some((folder) => folder.type === selectedFolder)) {
      return selectedFolder;
    }
    return folders[0]?.type ?? null;
  }, [folders, selectedFolder]);

  const filtered = useMemo(
    () => sortModels(filterModels(models, activeFolder, q), sort),
    [models, activeFolder, q, sort],
  );
  const selectedModel = useMemo(
    () => (selectedId === null ? null : (models.find((model) => model.id === selectedId) ?? null)),
    [models, selectedId],
  );
  const references = useMemo(
    () => (selectedModel === null ? [] : (referencesQ.data?.workflows ?? [])),
    [referencesQ.data, selectedModel],
  );

  const removeModel = useCallback(
    (id: string) => {
      removeMut.mutate({ id });
    },
    [removeMut],
  );
  const retryReferences = useCallback(() => {
    void referencesQ.refetch();
  }, [referencesQ]);
  const revealPath = useCallback(
    (target: string, label: string) => {
      if (target.trim() === "") {
        toast.error(`${label}不存在`);
        return;
      }
      revealMut.mutate({ path: target });
    },
    [revealMut, toast],
  );

  return {
    models,
    folders,
    activeFolder,
    filtered,
    loading: listQ.isLoading,
    /* 失败原因走 errorMessage 唯一出口（§10.7.1）：网络层原文翻译成人话。 */
    loadError:
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      listQ.error === null || listQ.error === undefined
        ? null
        : errorText(listQ.error, "模型库加载失败"),
    retry: reload,
    rescan,
    refreshing: syncMut.isPending || listQ.isFetching,
    q,
    setQ,
    /* 配置查询未回包前按「已配置」处理：避免空库首帧闪一句「没有配置 ComfyUI」。 */
    comfyuiPathConfigured: configQ.data?.comfyuiPathConfigured ?? true,
    setActiveFolder: setSelectedFolder,
    sort,
    setSort,
    selectedModel,
    selectModel: setSelectedId,
    references,
    referencesLoading: selectedModel !== null && referencesQ.isLoading,
    referencesError:
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      referencesQ.error === null || referencesQ.error === undefined
        ? null
        : errorText(referencesQ.error, "引用清单加载失败"),
    referencesUnknown:
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      selectedModel !== null && referencesQ.error !== null && referencesQ.error !== undefined,
    retryReferences,
    removeModel,
    removing: removeMut.isPending,
    revealPath,
  };
}
