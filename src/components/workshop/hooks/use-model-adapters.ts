"use client";

// ── 工坊「模型适配」：逻辑层（规范 17 §17.2 第②层）────────────────────────
// 列出设置页配置的远端模型（image / video 类），按模型读取/保存「工坊模式
// 适配器存档」—— 每模式一份字段映射（统一输入 → 请求体字段名 + 产物字段
// 路径）。端点是模型级配置，与模式无关：#3656 起在「设置 → 远程模型」的
// 接口端点下拉配置，#3631 起本页不再读、不再写、也不显示它（保存入参省略
// 这格，服务端保住既有值）。
// 视图（ModelAdaptersView）只渲染 + 上抛，不直接出现 api.*。

import React, { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage, errorText } from "~/lib/error-message";

import { adapterInputsFromContract } from "~/lib/workshop/model-mode-contract";
import { parseRemoteModeAdapters } from "~/lib/workshop/remote-model-adapter";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import { effectiveModeContract } from "~/components/workshop/mode-contract/mode-contract-config";
import { useModeContracts } from "~/components/workshop/mode-contract/hooks/use-mode-contracts";
import { useTRPC } from "~/trpc/react";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { isRecord } from "~/lib/is-record";

export type AdapterCandidate = {
  baseUrl: string | null;
  kind: "image" | "video" | "chat";
  name: string;
};

/** 概览条目：哪些模型配了适配器、各配了哪些模式（清单「已配」标记用）。
 *  official / cloud 是两种来源（ISSUE #5401，与工作流库「官方 / 云端」同一档）：
 *  official = 入库基线（跟代码走），cloud = 本机 DB 存档。两者可同时为真。 */
export type AdapterSummary = {
  /** 本机 DB 存档里配了（云端用户编辑）。 */
  cloud: boolean;
  modes: Array<string>;
  name: string;
  /** 入库官方基线里配了（开发期预制，跟代码走）。 */
  official: boolean;
};

export type AdapterPendingAction = { kind: "switch"; name: string } | { kind: "reset" };

export type ModelAdaptersController = {
  /** 给选中模型追加一个模式的适配器草稿（预填该模式的默认输入清单）。 */
  addMode: (mode: string) => void;
  /** 取消待确认动作（#5761）。 */
  cancelPending: () => void;
  /** 可配置适配器的远端模型（kind=image / video）。 */
  candidates: Array<AdapterCandidate>;
  /** 当前草稿相对已保存基线是否有改动（#5770）。 */
  dirty: boolean;
  /** 放弃未保存改动并执行待确认动作（#5761）。 */
  discardPending: () => void;
  /** 当前选中模型的适配器草稿（选中变化时自动播种）。 */
  draft: Array<RemoteModeAdapter>;
  /** 远端模型配置读取失败的可读原因（#6096：读失败 ≠ 你还没有远端模型）。null = 没失败。 */
  error: string | null;
  loading: boolean;
  message: { kind: "ok" | "err"; text: string } | null;
  /** 模式契约注册表（每种模式的统一输入）。 */
  modeContracts: ReturnType<typeof useModeContracts>;
  /** 当前检出能否写官方预制（正式包没有源码基线，藏起那颗按钮）。 */
  officialEditable: boolean;
  /** 保存为官方预制的忙碌位（与 DB 保存各自独立）。 */
  officialSaving: boolean;
  /** 切模型 / 还原默认的待确认动作（#5761）。 */
  pendingAction: AdapterPendingAction | null;
  /** 还原默认：请求二次确认（#5761/#5770）。 */
  reset: () => void;
  /** 重试读取远端模型配置（#6096 错误态出口）。 */
  retry: () => void;
  save: () => Promise<boolean>;
  /** 把当前草稿写进入库官方基线（开发期显式动作，随代码提交才随包分发）。 */
  /** 当前模型已保存的生效基线（#5761/#5770/#5767 diff 用）。 */
  savedBaseline: Array<RemoteModeAdapter>;
  saveOfficial: () => Promise<void>;
  /** 保存后继续执行待确认动作（#5761）。 */
  savePending: () => Promise<void>;
  saving: boolean;
  selectedModel: string;
  selectModel: (name: string) => void;
  setDraft: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  /** 各模型已配置的适配器概览（「已配」标记；保存后自动刷新）。 */
  summary: Array<AdapterSummary>;
};

export function useModelAdapters(): ModelAdaptersController {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const configQ = useQuery(trpc.llm.configGet.queryOptions());
  const modeContracts = useModeContracts();
  /* 概览：哪些模型已经配了适配器（保存后失效重取，「已配」标记跟着亮）。 */
  const summaryQ = useQuery(trpc.llm.workshopAdaptersSummary.queryOptions());
  const [selectedModel, setSelectedModel] = useState("");
  const [draft, setDraftState] = useState<Array<RemoteModeAdapter>>([]);
  /** 当前模型的「已保存基线」（#5761/#5770）：与 draft 比较得 dirty。 */
  const [baseline, setBaseline] = useState<Array<RemoteModeAdapter>>([]);
  /** 按模型缓存草稿（#5761）：切走再切回能恢复未保存改动。 */
  const draftCacheRef = React.useRef<Map<string, Array<RemoteModeAdapter>>>(new Map());
  const baselineCacheRef = React.useRef<Map<string, Array<RemoteModeAdapter>>>(new Map());
  /** 切模型 / 还原默认时的待确认动作（#5761）。 */
  const [pendingAction, setPendingAction] = useState<
    { kind: "switch"; name: string } | { kind: "reset" } | null
  >(null);
  /* 忙碌位走唯一出口（规范 16 §16.2.4.71）。 */
  const saveBusy = useBusyAction();
  const [message, setMessage] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const candidates: Array<AdapterCandidate> = React.useMemo(() => {
    const raw: unknown = configQ.data?.config;
    if (!isRecord(raw)) {
      return [];
    }
    const extra = raw.extraModels;
    if (!Array.isArray(extra)) {
      return [];
    }
    const out: Array<AdapterCandidate> = [];
    for (const item of extra) {
      if (!isRecord(item)) {
        continue;
      }
      const name = typeof item.name === "string" ? item.name : "";
      const kind = item.kind === "video" ? "video" : item.kind === "image" ? "image" : "chat";
      const baseUrl = typeof item.baseUrl === "string" ? item.baseUrl : null;
      if (!name || kind === "chat") {
        continue;
      } // 文本模型不参与工坊生图/视频
      out.push({ name, kind, baseUrl });
    }
    return out;
  }, [configQ.data]);

  const adaptersQ = useQuery(
    trpc.llm.workshopAdaptersGet.queryOptions(
      { name: selectedModel },
      { enabled: selectedModel !== "" },
    ),
  );

  /* 存档查询结果 → 本地草稿（渲染期播种，React 19 模式，见 §17.2）。
   * 记账用「本轮选中模型是否已播种过、播种时结果是否已到达」，而不是
   * `draft.length === 0`——后者在用户把适配器**删空**后恒真，会被反复灌回
   * （表现为删不掉）；只播种一次也保留了「不覆盖用户编辑」的原意。
   * #5761：切模型时若有缓存草稿，优先恢复（切回来能恢复未保存改动）。 */
  const fetchedDoc = adaptersQ.data;
  const fetchedTag = fetchedDoc ? JSON.stringify(fetchedDoc) : "";
  const [seeded, setSeeded] = useState<{ model: string; tag: string } | null>(null);
  /* oxlint-disable react/refs -- 渲染期播种读缓存（React 19 模式），写入只在事件/回调 */
  if (selectedModel && seeded?.model !== selectedModel) {
    const cachedDraft = draftCacheRef.current.get(selectedModel);
    const cachedBaseline = baselineCacheRef.current.get(selectedModel);
    const nextBaseline = cachedBaseline ?? parseRemoteModeAdapters(fetchedDoc?.adapters ?? []);
    const nextDraft = cachedDraft ?? parseRemoteModeAdapters(fetchedDoc?.adapters ?? []);
    setSeeded({ model: selectedModel, tag: fetchedTag });
    setBaseline(nextBaseline);
    setDraftState(nextDraft);
  } else if (selectedModel && seeded?.tag === "" && fetchedTag) {
    // 查询晚于选中到达：首次结果落地时补种一次（之后不再覆盖用户编辑）。
    // 若用户已在该模型上编辑过（有缓存），不覆盖。
    if (draftCacheRef.current.has(selectedModel)) {
      setSeeded({ model: selectedModel, tag: fetchedTag });
    } else {
      const next = parseRemoteModeAdapters(fetchedDoc?.adapters ?? []);
      setSeeded({ model: selectedModel, tag: fetchedTag });
      setBaseline(next);
      setDraftState(next);
      baselineCacheRef.current.set(selectedModel, next);
    }
  }
  /* oxlint-enable react/refs */

  const dirty = React.useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(baseline),
    [draft, baseline],
  );

  /** 编辑草稿：更新缓存并清掉旧的成功消息（#5770）。 */
  const setDraft = useCallback<React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>>(
    (next) => {
      setDraftState((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        if (selectedModel) {
          draftCacheRef.current.set(selectedModel, resolved);
        }
        return resolved;
      });
      setMessage((prev) => (prev?.kind === "ok" ? null : prev));
    },
    [selectedModel],
  );

  const saveMutation = useMutation(trpc.llm.workshopAdaptersSave.mutationOptions());
  /* 保存为官方预制（ISSUE #5401）：写 `model-adapter-defaults.json`。忙碌位与
   * DB 保存分开 —— 两颗按钮可以分别转圈；判据（isDevCheckout）在服务端。 */
  const saveOfficialMutation = useMutation(trpc.llm.workshopAdaptersSaveOfficial.mutationOptions());
  const officialBusy = useBusyAction();

  const applySelectModel = useCallback((name: string) => {
    setPendingAction(null);
    setSelectedModel(name);
    setMessage(null);
    // draft/baseline 由渲染期播种逻辑接管（含缓存恢复）。
  }, []);

  const selectModel = useCallback(
    (name: string) => {
      if (name === selectedModel) {
        return;
      }
      if (dirty) {
        setPendingAction({ kind: "switch", name });
        return;
      }
      applySelectModel(name);
    },
    [selectedModel, dirty, applySelectModel],
  );

  const addMode = useCallback(
    (mode: string) => {
      setDraft((prev) =>
        prev.some((a) => a.mode === mode)
          ? prev
          : [
              ...prev,
              {
                mode,
                // 默认输入清单来自**生效的模式契约**（effectiveModeContract =
                // 成品配置〔项目默认〕→ 本机覆盖逐模式压过它，#3634）——
                // 统一口在这里先定义、适配器只做翻译；与契约编辑器的初值同源，
                // 不会出现「编辑器看到 A、适配器预填 B」。
                inputs: adapterInputsFromContract(
                  effectiveModeContract(mode, modeContracts.contracts, modeContracts.configured)
                    .contract,
                ),
                outputField: "",
              },
            ],
      );
    },
    [modeContracts.configured, modeContracts.contracts, setDraft],
  );

  const save = useCallback(async (): Promise<boolean> => {
    if (!selectedModel) {
      return false;
    }
    setMessage(null);
    try {
      /* 保存入参不带端点路径（#3631）：本页不读不写它 —— 服务端在入参省略
       * 时保住既有值（设置页「接口端点」下拉写的那个），不会被这里冲掉。 */
      const saved = await saveBusy.run(() =>
        saveMutation.mutateAsync({
          name: selectedModel,
          adapters: draft,
        }),
      );
      /* 保存成功后**失效**相关查询（ISSUE #3622 评论 1 的根因）：存档查询的
       * 缓存还停在保存前，页签切走再切回来时草稿按旧缓存播种，刚配的模式
       * 「消失」一轮。失效让 react-query 重取，页签往返读到的就是已存档。 */
      await queryClient.invalidateQueries({
        queryKey: trpc.llm.workshopAdaptersGet.queryKey({ name: selectedModel }),
      });
      await queryClient.invalidateQueries({
        queryKey: trpc.llm.workshopAdaptersSummary.queryKey(),
      });
      const next = parseRemoteModeAdapters(saved.adapters);
      setDraftState(next);
      setBaseline(next);
      draftCacheRef.current.set(selectedModel, next);
      baselineCacheRef.current.set(selectedModel, next);
      setMessage({
        kind: "ok",
        text: `已保存 ${selectedModel} 的模式适配器。`,
      });
      return true;
    } catch (error) {
      setMessage({
        kind: "err",
        text: errorMessage(error, "保存失败"),
      });
      return false;
    }
  }, [selectedModel, draft, saveMutation, saveBusy, queryClient, trpc]);

  /* 保存为官方预制（ISSUE #5401）：当前草稿写进入库基线，成为应用自带配置。
   * 与「保存适配器」（落 DB = 云端）刻意分开：这颗按钮只在开发检出出现，
   * 写完提示「随代码提交」—— 它不进用户库，要提交/发版才随包到别人机器。 */
  const saveOfficial = useCallback(async () => {
    if (!selectedModel) {
      return;
    }
    setMessage(null);
    try {
      const saved = await officialBusy.run(() =>
        saveOfficialMutation.mutateAsync({
          name: selectedModel,
          adapters: draft,
        }),
      );
      /* 官方基线变了 ⇒ 生效档与概览（「官方」来源）跟着刷新。 */
      await queryClient.invalidateQueries({
        queryKey: trpc.llm.workshopAdaptersGet.queryKey({ name: selectedModel }),
      });
      await queryClient.invalidateQueries({
        queryKey: trpc.llm.workshopAdaptersSummary.queryKey(),
      });
      const next = parseRemoteModeAdapters(saved.doc.adapters);
      setDraftState(next);
      setBaseline(next);
      draftCacheRef.current.set(selectedModel, next);
      baselineCacheRef.current.set(selectedModel, next);
      setMessage({
        kind: "ok",
        text: `已把 ${selectedModel} 的适配器存为官方预制（${saved.relPath}）· 记得随代码提交。`,
      });
    } catch (error) {
      setMessage({
        kind: "err",
        text: errorMessage(error, "保存为官方预制失败"),
      });
    }
  }, [selectedModel, draft, saveOfficialMutation, officialBusy, queryClient, trpc]);

  /* 还原默认（ISSUE #3741/#5761）：回到服务端当前存档——二次确认后才执行。 */
  const executeReset = useCallback(() => {
    const next = parseRemoteModeAdapters(adaptersQ.data?.adapters ?? []);
    setDraftState(next);
    if (selectedModel) {
      draftCacheRef.current.set(selectedModel, next);
    }
    setMessage(null);
    setPendingAction(null);
  }, [adaptersQ.data, selectedModel]);

  const reset = useCallback(() => {
    if (!selectedModel) {
      return;
    }
    setPendingAction({ kind: "reset" });
  }, [selectedModel]);

  const cancelPending = useCallback(() => {
    setPendingAction(null);
  }, []);

  const discardPending = useCallback(() => {
    const action = pendingAction;
    if (!action) {
      return;
    }
    if (action.kind === "switch") {
      setDraftState(baseline);
      if (selectedModel) {
        draftCacheRef.current.set(selectedModel, baseline);
      }
      applySelectModel(action.name);
      return;
    }
    executeReset();
  }, [pendingAction, baseline, selectedModel, applySelectModel, executeReset]);

  const savePending = useCallback(async () => {
    const action = pendingAction;
    if (!action) {
      return;
    }
    const ok = await save();
    if (!ok) {
      return;
    }
    if (action.kind === "switch") {
      applySelectModel(action.name);
      return;
    }
    setPendingAction(null);
  }, [pendingAction, save, applySelectModel]);

  return {
    addMode,
    cancelPending,
    candidates,
    dirty,
    discardPending,
    draft,
    error: configQ.isError ? errorText(configQ.error, "远端模型配置读取失败") : null,
    loading: configQ.isLoading,
    message,
    modeContracts,
    officialEditable: summaryQ.data?.officialEditable ?? false,
    officialSaving: officialBusy.busy,
    pendingAction,
    reset,
    retry: () => {
      void configQ.refetch();
    },
    save,
    saveOfficial,
    savePending,
    saving: saveBusy.busy,
    selectedModel,
    selectModel,
    setDraft,
    savedBaseline: baseline,
    summary: summaryQ.data?.models ?? [],
  };
}
