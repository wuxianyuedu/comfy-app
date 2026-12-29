"use client";

// 工坊「模型适配」的状态与查询层：远端模型配置、适配器存档与概览查询、
// 草稿播种（含按模型缓存）以及与已保存基线的 dirty 比较。保存 / 切换 / 还原
// 等动作在 `use-model-adapters-actions`，两边由主 hook 接起来。

import React, { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { errorText } from "~/lib/error-message";
import { parseRemoteModeAdapters } from "~/lib/workshop/remote-model-adapter";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import { useModeContracts } from "~/components/workshop/mode-contract/hooks/use-mode-contracts";
import { useTRPC } from "~/trpc/react";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { isRecord } from "~/lib/is-record";

import type { AdapterCandidate, AdapterPendingAction } from "./use-model-adapters-types";

function buildAdapterCandidates(
  data: { config?: unknown } | null | undefined,
): Array<AdapterCandidate> {
  const raw: unknown = data?.config;
  if (!isRecord(raw)) {
    return [];
  }
  const extra = raw["extraModels"];
  if (!Array.isArray(extra)) {
    return [];
  }
  const out: Array<AdapterCandidate> = [];
  for (const item of extra) {
    if (!isRecord(item)) {
      continue;
    }
    const name = typeof item["name"] === "string" ? item["name"] : "";
    const kind = item["kind"] === "video" ? "video" : item["kind"] === "image" ? "image" : "chat";
    const baseUrl = typeof item["baseUrl"] === "string" ? item["baseUrl"] : null;
    if (!name || kind === "chat") {
      continue;
    }
    out.push({ name, kind, baseUrl });
  }
  return out;
}

type AdapterSeedingArgs = {
  baselineCacheRef: { current: Map<string, Array<RemoteModeAdapter>> };
  draftCacheRef: { current: Map<string, Array<RemoteModeAdapter>> };
  fetchedDoc: { adapters?: unknown } | null | undefined;
  fetchedError: boolean;
  fetchedTag: string;
  seeded: { model: string; tag: string } | null;
  selectedModel: string;
  setBaseline: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  setDraftState: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  setSeeded: React.Dispatch<React.SetStateAction<{ model: string; tag: string } | null>>;
};

function mergeServerWithDraft(
  server: Array<RemoteModeAdapter>,
  draft: Array<RemoteModeAdapter>,
): Array<RemoteModeAdapter> {
  const draftByMode = new Map(draft.map((adapter) => [adapter.mode, adapter]));
  const merged = server.map((adapter) => draftByMode.get(adapter.mode) ?? adapter);
  const serverModes = new Set(server.map((adapter) => adapter.mode));
  for (const adapter of draft) {
    if (!serverModes.has(adapter.mode)) {
      merged.push(adapter);
    }
  }
  return merged;
}

function initialDraftFor(
  cachedDraft: Array<RemoteModeAdapter> | undefined,
  cachedBaseline: Array<RemoteModeAdapter> | undefined,
  serverAdapters: Array<RemoteModeAdapter>,
  hasFetched: boolean,
): Array<RemoteModeAdapter> | undefined {
  if (cachedDraft === undefined) {
    return hasFetched ? serverAdapters : undefined;
  }
  if (cachedBaseline === undefined && hasFetched) {
    return mergeServerWithDraft(serverAdapters, cachedDraft);
  }
  return cachedDraft;
}

function seedAdapterDraftIfNeeded({
  baselineCacheRef,
  draftCacheRef,
  fetchedError,
  fetchedDoc,
  fetchedTag,
  selectedModel,
  seeded,
  setBaseline,
  setDraftState,
  setSeeded,
}: AdapterSeedingArgs): void {
  if (fetchedError || !selectedModel) {
    return;
  }
  const serverAdapters = parseRemoteModeAdapters(fetchedDoc?.adapters ?? []);
  const hasFetched = fetchedDoc !== undefined;
  const cachedDraft = draftCacheRef.current.get(selectedModel);
  const cachedBaseline = baselineCacheRef.current.get(selectedModel);
  if (seeded?.model !== selectedModel) {
    const nextDraft = initialDraftFor(cachedDraft, cachedBaseline, serverAdapters, hasFetched);
    if (nextDraft === undefined) {
      /* 查询未就绪且没有缓存草稿：保持 loading，不拿空数组播种 baseline / draft。 */
      return;
    }
    const nextBaseline = cachedBaseline ?? serverAdapters;
    baselineCacheRef.current.set(selectedModel, nextBaseline);
    if (cachedDraft !== undefined && nextDraft !== cachedDraft) {
      draftCacheRef.current.set(selectedModel, nextDraft);
    }
    setSeeded({ model: selectedModel, tag: hasFetched ? fetchedTag : "" });
    setBaseline(nextBaseline);
    setDraftState(nextDraft);
    return;
  }
  if (!(seeded.tag === "" && hasFetched && fetchedTag)) {
    return;
  }
  // 查询晚于选中到达：用服务端存档更新 baseline；已有缓存草稿时按「基于最新存档」合并。
  baselineCacheRef.current.set(selectedModel, serverAdapters);
  setSeeded({ model: selectedModel, tag: fetchedTag });
  setBaseline(serverAdapters);
  if (cachedDraft === undefined) {
    setDraftState(serverAdapters);
    return;
  }
  const merged = mergeServerWithDraft(serverAdapters, cachedDraft);
  draftCacheRef.current.set(selectedModel, merged);
  setDraftState(merged);
}

export function useModelAdaptersState() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const configQ = useQuery(trpc.llm.configGet.queryOptions());
  const modeContracts = useModeContracts();
  /* 概览：哪些模型已经配了适配器（保存后失效重取，「已配」标记跟着亮）。 */
  const summaryQ = useQuery(trpc.llm.workshopAdaptersSummary.queryOptions());
  const [selectedModel, setSelectedModel] = useState("");
  const [draft, setDraftState] = useState<Array<RemoteModeAdapter>>([]);
  /** 当前模型的「已保存基线」：与 draft 比较得 dirty。 */
  const [baseline, setBaseline] = useState<Array<RemoteModeAdapter>>([]);
  /** 按模型缓存草稿：切走再切回能恢复未保存改动。 */
  const draftCacheRef = React.useRef<Map<string, Array<RemoteModeAdapter>>>(new Map());
  const baselineCacheRef = React.useRef<Map<string, Array<RemoteModeAdapter>>>(new Map());
  /** 切模型 / 还原默认时的待确认动作。 */
  const [pendingAction, setPendingAction] = useState<AdapterPendingAction | null>(null);
  /* 忙碌位走唯一出口（规范 16 §16.2.4.71）。 */
  const saveBusy = useBusyAction();
  const [message, setMessage] = useState<{
    kind: "ok" | "err";
    retry?: "save" | "saveOfficial";
    text: string;
  } | null>(null);

  const candidates: Array<AdapterCandidate> = React.useMemo(
    () => buildAdapterCandidates(configQ.data),
    [configQ.data],
  );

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
   * 切模型时若有缓存草稿，优先恢复（切回来能恢复未保存改动）。 */
  const fetchedDoc = adaptersQ.data;
  const fetchedTag = fetchedDoc ? JSON.stringify(fetchedDoc) : "";
  const adaptersError = adaptersQ.isError ? errorText(adaptersQ.error, "适配存档读取失败") : null;
  const adaptersLoading = selectedModel !== "" && adaptersQ.isLoading;
  const [seeded, setSeeded] = useState<{ model: string; tag: string } | null>(null);
  /* oxlint-disable react/refs -- 渲染期播种读缓存（React 19 模式），写入只在事件/回调 */
  seedAdapterDraftIfNeeded({
    baselineCacheRef,
    draftCacheRef,
    fetchedError: adaptersQ.isError,
    fetchedDoc,
    fetchedTag,
    selectedModel,
    seeded,
    setBaseline,
    setDraftState,
    setSeeded,
  });
  /* oxlint-enable react/refs */

  const dirty = React.useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(baseline),
    [draft, baseline],
  );

  /** 复制到其他模型后：清掉目标模型的草稿/基线缓存，并失效详情与概览查询。 */
  const invalidateAdapters = useCallback(
    async (models: Array<string>): Promise<void> => {
      for (const model of models) {
        draftCacheRef.current.delete(model);
        baselineCacheRef.current.delete(model);
      }
      await queryClient.invalidateQueries({
        queryKey: trpc.llm.workshopAdaptersSummary.queryKey(),
      });
      await Promise.all(
        models.map((model) =>
          queryClient.invalidateQueries({
            queryKey: trpc.llm.workshopAdaptersGet.queryKey({ name: model }),
          }),
        ),
      );
    },
    [queryClient, trpc],
  );

  /** 本页缓存里有未保存改动的模型（复制到其他模型时提示覆盖风险）。 */
  const cachedDirtyModels = useCallback((models: Array<string>): Array<string> => {
    const dirtyModels: Array<string> = [];
    for (const model of models) {
      const cachedDraft = draftCacheRef.current.get(model);
      const cachedBaseline = baselineCacheRef.current.get(model);
      if (
        cachedDraft !== undefined &&
        cachedBaseline !== undefined &&
        JSON.stringify(cachedDraft) !== JSON.stringify(cachedBaseline)
      ) {
        dirtyModels.push(model);
      }
    }
    return dirtyModels;
  }, []);

  /** 编辑草稿：更新缓存并清掉旧的成功消息。 */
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

  return {
    adaptersError,
    adaptersLoading,
    adaptersQ,
    baseline,
    baselineCacheRef,
    cachedDirtyModels,
    candidates,
    dirty,
    draft,
    draftCacheRef,
    error: configQ.isError ? errorText(configQ.error, "远端模型配置读取失败") : null,
    invalidateAdapters,
    loading: configQ.isLoading,
    message,
    modeContracts,
    officialEditable: summaryQ.data?.officialEditable ?? false,
    pendingAction,
    queryClient,
    retry: () => {
      void configQ.refetch();
      if (adaptersQ.isError) {
        void adaptersQ.refetch();
      }
    },
    saveBusy,
    selectedModel,
    setBaseline,
    setDraft,
    setDraftState,
    setMessage,
    setPendingAction,
    setSelectedModel,
    summary: summaryQ.data?.models ?? [],
    trpc,
  };
}
