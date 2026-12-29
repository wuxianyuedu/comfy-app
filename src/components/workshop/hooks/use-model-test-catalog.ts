"use client";

// ── 测试模型 · 候选 / 契约 / 适配器索引的取数与派生 ──────────────────────
// 只读 configGet / modeContractsGet / workshopAdaptersGet 与工作流列表四份读数做派生；
// 主 hook（useModelTest）只留表单状态与动作。§12.18 的复用入口（use-model-catalog /
// use-model-test-tree）与本页都指向这一份口径，不另立第二份。

import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  chatFallbackGroupForCurrentModel,
  effectiveProviderType,
  isChatModelKind,
  splitExtraModels,
  type RemoteModelEntry,
} from "~/lib/llm/types";
import { parseCapabilities } from "~/lib/llm/provider-types";
import { isRecord } from "~/lib/is-record";
import { errorText } from "~/lib/error-message";
import { fetchWorkshopWorkflows } from "~/lib/workshop/generation-client";
import {
  parseRemoteModeAdapters,
  type RemoteModeAdapter,
} from "~/lib/workshop/remote-model-adapter";
import type { useTRPC } from "~/trpc/react";
import {
  candidateValue,
  contractTestRows,
  modeTabsForKind,
  MODEL_TEST_WORKFLOWS_QUERY_KEY,
  testCandidatesForKind,
  workflowSupportsMode,
  type AdaptersByModel,
  type ModelTestCatalogErrors,
  type ModelTestInputRow,
  type ModelTestKind,
  type ModeTab,
  type TestCandidate,
} from "../model-test-config";

/** 空适配器索引的稳定引用：查询数据未到时兜底，让 useMemo 依赖不逐渲染变化。 */
const EMPTY_ADAPTERS_BY_MODEL: AdaptersByModel = {};

function buildSupplierMap(
  providers: ReadonlyArray<{ id: string; name: string }> | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const p of providers ?? []) {
    map.set(p.id, p.name);
  }
  return map;
}

function workflowCandidateOf(
  w: Awaited<ReturnType<typeof fetchWorkshopWorkflows>>[number],
): TestCandidate {
  const category: string = w.category;
  const workflowKind: ModelTestKind =
    category === "video" || category === "chat" ? category : "image";
  return { baseUrl: null, kind: workflowKind, local: true, name: w.name, workflow: w };
}

function modeTabsOf(
  kind: ModelTestKind,
  adapters: AdaptersByModel | undefined,
  candidates: ReadonlyArray<TestCandidate>,
): Array<ModeTab> {
  return modeTabsForKind(
    kind,
    adapters ?? EMPTY_ADAPTERS_BY_MODEL,
    candidates.flatMap((c) => (c.workflow === undefined ? [] : [c.workflow])),
  );
}

/** 设置页配置里的远端条目 → 测试候选。 */
function toConfiguredRemoteCandidate(
  entry: RemoteModelEntry,
  supplierByProviderId: ReadonlyMap<string, string>,
): TestCandidate {
  const providerId = entry.providerId;
  return {
    name: entry.name,
    kind: entry.kind ?? "",
    baseUrl: entry.baseUrl ?? null,
    capabilities: parseCapabilities(entry.capabilities ?? []),
    local: false,
    ...(providerId !== null && providerId !== undefined
      ? { supplier: supplierByProviderId.get(providerId) ?? null }
      : {}),
  };
}

/** 当前生效主模型的远端兜底候选；地址解析不到时不生成。 */
function toRemoteFallbackCandidate(
  name: string,
  remoteEntry: RemoteModelEntry | undefined,
  raw: Record<string, unknown>,
  supplierByProviderId: ReadonlyMap<string, string>,
): TestCandidate | null {
  const resolved =
    remoteEntry?.baseUrl ?? (typeof raw["baseUrl"] === "string" ? raw["baseUrl"] : null);
  if (resolved === null || resolved.trim() === "") {
    return null;
  }
  const providerId = remoteEntry?.providerId;
  return {
    name,
    kind: "chat",
    baseUrl: resolved,
    local: false,
    ...(providerId !== null && providerId !== undefined
      ? { supplier: supplierByProviderId.get(providerId) ?? null }
      : {}),
  };
}

/** 从 configGet 的脱敏配置组装候选列表（extraModels + 当前主模型兜底）。 */
function buildConfiguredCandidates(
  raw: unknown,
  supplierByProviderId: ReadonlyMap<string, string>,
): Array<TestCandidate> {
  if (!isRecord(raw) || !Array.isArray(raw["extraModels"])) {
    return [];
  }
  const split = splitExtraModels(raw["extraModels"]);
  const pool: Array<TestCandidate> = [
    ...split.localNames.map((name) => ({ name, kind: "chat", baseUrl: null, local: true })),
    ...split.remoteEntries.map((entry) => toConfiguredRemoteCandidate(entry, supplierByProviderId)),
  ];
  const model = typeof raw["model"] === "string" ? raw["model"] : "";
  const trimmed = model.trim();
  if (trimmed === "") {
    return pool;
  }
  const remoteEntry = split.remoteEntries.find((entry) => entry.name === trimmed);
  const fallbackGroup = chatFallbackGroupForCurrentModel({
    model,
    provider: effectiveProviderType(
      raw["provider"] === "remote" ? "remote" : "local",
      typeof raw["baseUrl"] === "string" ? raw["baseUrl"] : null,
      raw["hasApiKey"] === true,
    ),
    inChatCandidates:
      split.localNames.includes(trimmed) ||
      split.remoteEntries.some((entry) => entry.name === trimmed && isChatModelKind(entry.kind)),
    remoteEntryKind: remoteEntry?.kind,
  });
  if (fallbackGroup === "local") {
    pool.push({ name: trimmed, kind: "chat", baseUrl: null, local: true });
  }
  if (fallbackGroup === "remote") {
    const candidate = toRemoteFallbackCandidate(trimmed, remoteEntry, raw, supplierByProviderId);
    if (candidate !== null) {
      pool.push(candidate);
    }
  }
  return pool;
}

/** 按用途收窄候选，工作流候选看模式声明，远端候选看已配适配器。 */
function filterModeCandidates(
  kind: ModelTestKind,
  candidates: Array<TestCandidate>,
  byModel: AdaptersByModel | undefined,
  mode: string,
): Array<TestCandidate> {
  if (kind === "chat") {
    return candidates;
  }
  return candidates.filter((c) => {
    if (c.workflow !== undefined) {
      return workflowSupportsMode(c.workflow, mode);
    }
    if (byModel === undefined) {
      return false;
    }
    return (byModel[c.name] ?? []).some((a) => a.mode === mode);
  });
}

/** 并行取各候选已配的适配器索引。 */
async function fetchAllModelAdapters(
  queryClient: ReturnType<typeof useQueryClient>,
  trpc: ReturnType<typeof useTRPC>,
  candidateNames: ReadonlyArray<string>,
): Promise<AdaptersByModel> {
  const entries = await Promise.all(
    candidateNames.map(async (name) => {
      const res = await queryClient.fetchQuery(trpc.llm.workshopAdaptersGet.queryOptions({ name }));
      return [name, parseRemoteModeAdapters(res.adapters)] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/** 候选 / 契约 / 适配器索引的取数与派生（§12.13 第二刀）：这一簇只读
 *  configGet / modeContractsGet / workshopAdaptersGet 与工作流列表四份读数做
 *  派生，主 hook（useModelTest）只留表单状态与动作。
 *  导出（#4834）：项目里各生成入口统一成测试模型的级联选择，候选装配与
 *  模式收窄的口径只有这一份（use-model-catalog 薄封装消费），不另立第二份。 */
export function useTestCatalog(args: {
  kind: ModelTestKind;
  mode: string;
  selectedModel: string;
  trpc: ReturnType<typeof useTRPC>;
}): {
  adapters: Array<RemoteModeAdapter>;
  adaptersByModel: AdaptersByModel | undefined;
  /** 未按用途 / 模式收窄的全部候选（含跨用途的工作流条目，#6358）。 */
  allCandidates: Array<TestCandidate>;
  candidates: Array<TestCandidate>;
  contract: Parameters<typeof contractTestRows>[0];
  /** 三份候选来源（配置 / 工作流 / 契约）各自的失败读数（#5709）：全 null =
   *  本轮都成功；非 null 时视图给错误或部分失败提示 + 重试，不冒充空态。 */
  errors: ModelTestCatalogErrors;
  inputRows: Array<ModelTestInputRow>;
  kindCandidateCount: number;
  loading: boolean;
  modeCandidates: Array<TestCandidate>;
  modeTabs: Array<ModeTab>;
  /** 重新取这三份读数（保留当前用途 / 模式 / 选中模型，不重置表单）。 */
  retry: () => void;
  /** 重试请求在途（按钮据此显示「重试中…」）。 */
  retrying: boolean;
  /** 工作流候选清单的查询是否已 settle（成功 / 失败）：重试预填的「预选同款
   *  工作流」等它到位再补，不能拿「已有若干候选」当就绪判据 —— 配置型候选
   *  先于工作流清单到达时，长度非空但工作流候选还缺。 */
  selectedCandidate: TestCandidate | null;
  workflowsReady: boolean;
} {
  const { kind, mode, selectedModel, trpc } = args;
  const queryClient = useQueryClient();
  const configQ = useQuery(trpc.llm.configGet.queryOptions());
  /* 供应商名（#5896）：设置页的 providersGet 给出 provider.id → name，远端候选
   * 的 providerId 映射成供应商名，供对话模型树做二级分组。缺这个查询时（如失败）
   * 候选仍返回，只是不分组到供应商下 —— 不把「取不到名字」误判成「没有候选」。 */
  const providersQ = useQuery(trpc.llm.providersGet.queryOptions());
  const supplierByProviderId = useMemo(
    () => buildSupplierMap(providersQ.data?.providers),
    [providersQ.data],
  );
  /* 设置页配置的候选（extraModels：字符串 = 本地 Ollama，对象 = 远端模型）。
   * 拆分与归一走 `splitExtraModels`（#4823）：与工坊下拉 / 设置页同一次实现，
   * kind 白名单、空名丢弃这些读边界口径在库里只有一个答案，本处不再手搓。 */
  const configuredCandidates = useMemo<Array<TestCandidate>>(
    () => buildConfiguredCandidates(configQ.data?.config, supplierByProviderId),
    [configQ.data, supplierByProviderId],
  );

  /* 工作流提供的图片 / 视频模型（#4080 评论 4）：工作流库条目是「本地模型」
   * 的第二种形态。与工坊「生成资源」下拉同一份来源（fetchWorkshopWorkflows）
   * —— 工坊里配置了哪些工作流，测试页就能测哪些，两处不会各说各话。 */
  const workflowsQ = useQuery({
    queryKey: MODEL_TEST_WORKFLOWS_QUERY_KEY,
    queryFn: fetchWorkshopWorkflows,
  });
  const allWorkflowCandidates = useMemo<Array<TestCandidate>>(
    () => (workflowsQ.data ?? []).map(workflowCandidateOf),
    [workflowsQ.data],
  );
  const candidates = useMemo(
    () => testCandidatesForKind(kind, [...configuredCandidates, ...allWorkflowCandidates]),
    [configuredCandidates, allWorkflowCandidates, kind],
  );
  /* 未按用途 / 模式收窄的全部候选（#6358）：工作流库「测试」直送要在它里面
   * 找目标工作流 —— 全量工作流候选按自身 category 标好 kind，不跟着当前页收窄。 */
  const allCandidates = useMemo(
    () => [...configuredCandidates, ...allWorkflowCandidates],
    [configuredCandidates, allWorkflowCandidates],
  );

  /* 选中的候选：下拉的取值空间是「模型名 / wf::<工作流id>」（candidateValue）。 */
  const selectedCandidate = useMemo<TestCandidate | null>(
    () => candidates.find((c) => candidateValue(c) === selectedModel) ?? null,
    [candidates, selectedModel],
  );

  /* 模式契约（ISSUE #3778：统一输入行来自这里，不再来自适配器映射）。
   * 注册表是服务端合好的生效值（成品配置 + 本机覆盖），按模式取当前那份。 */
  const contractsQ = useQuery(trpc.llm.modeContractsGet.queryOptions());
  const contract = useMemo(() => {
    const rows = contractsQ.data?.contracts;
    if (!Array.isArray(rows)) {
      return null;
    }
    return rows.find((c) => c.mode === mode) ?? null;
  }, [contractsQ.data, mode]);

  /* 三份来源的失败读数（#5709）：文案经 errorText 翻成人话。 */
  /* 统一输入行：顺序 = 契约口的顺序；必备标记来自契约；承接状态来自通道
   * 集合。工作流候选（#4080 评论 4）按本地 ComfyUI 通道的承接集合判「未承接」，
   * 远端候选按 API 中继的集合。契约读数未到时退兜底行，表单不至于闪空。 */
  const inputRows = useMemo<Array<ModelTestInputRow>>(
    () =>
      contractTestRows(contract, kind, selectedCandidate?.workflow === undefined ? "api" : "local"),
    [contract, kind, selectedCandidate],
  );
  const kindCandidateCount = candidates.length;
  const candidateNames = useMemo(
    () => candidates.filter((c) => c.workflow === undefined).map((c) => c.name),
    [candidates],
  );

  /* 全部候选的适配器（#3635：左栏每个模式页签要显示「配了几个可用模型」）。
   * 候选是设置页配置的少量条目，并行逐个取已配适配器即可，不为此新增批量端点。
   * 工作流候选没有适配器，不参与这批查询（它的模式支持看 modes 声明）。 */
  const adaptersByModelQ = useQuery({
    queryKey: ["llm", "workshopAdaptersAll", candidateNames],
    queryFn: () => fetchAllModelAdapters(queryClient, trpc, candidateNames),
    enabled: candidateNames.length > 0,
  });
  const adaptersQ = useQuery(
    trpc.llm.workshopAdaptersGet.queryOptions(
      { name: selectedModel },
      /* 工作流候选没有适配器：不去按「模型名」查适配器。 */
      { enabled: selectedModel !== "" && selectedCandidate?.workflow === undefined },
    ),
  );
  const errors = useMemo<ModelTestCatalogErrors>(
    () => ({
      adapters:
        adaptersByModelQ.isError || adaptersQ.isError
          ? errorText(
              adaptersByModelQ.error ?? adaptersQ.error,
              "模型适配器索引读取失败，模式过滤可能不准确",
            )
          : null,
      config: configQ.isError ? errorText(configQ.error, "模型配置读取失败") : null,
      contracts: contractsQ.isError ? errorText(contractsQ.error, "模式契约读取失败") : null,
      workflows: workflowsQ.isError ? errorText(workflowsQ.error, "本地工作流清单未加载") : null,
    }),
    [
      adaptersByModelQ.error,
      adaptersByModelQ.isError,
      adaptersQ.error,
      adaptersQ.isError,
      configQ.error,
      configQ.isError,
      contractsQ.error,
      contractsQ.isError,
      workflowsQ.error,
      workflowsQ.isError,
    ],
  );
  const retrying =
    configQ.isFetching ||
    contractsQ.isFetching ||
    workflowsQ.isFetching ||
    adaptersByModelQ.isFetching ||
    adaptersQ.isFetching;
  const retry = useCallback(() => {
    /* 各来源一起重取：候选是并集，只补其中一份仍可能留下不完整清单；已成功的
     * 那份顺带刷新一次，成本可忽略。 */
    void configQ.refetch();
    void contractsQ.refetch();
    void workflowsQ.refetch();
    void adaptersByModelQ.refetch();
    if (adaptersQ.isEnabled) {
      void adaptersQ.refetch();
    }
  }, [adaptersByModelQ, adaptersQ, configQ, contractsQ, workflowsQ]);
  const modeTabs = useMemo<Array<ModeTab>>(
    () => modeTabsOf(kind, adaptersByModelQ.data, candidates),
    [kind, adaptersByModelQ.data, candidates],
  );

  /* 模式收窄（#3778 问题 3 / #4080 评论 4）：远端候选只留配了当前模式适配器的
   * （页签徽标的「N 模型」与下拉是同一份读数），工作流候选按 modes / taskType 的
   * 声明判支持；适配器索引未就绪 / 失败时不放行远端候选（避免列出不支持当前模式
   * 的模型，错误读数与重试由 errors.adapters 给出），对话无模式维度。 */
  const modeCandidates = useMemo<Array<TestCandidate>>(
    () => filterModeCandidates(kind, candidates, adaptersByModelQ.data, mode),
    [candidates, adaptersByModelQ.data, mode, kind],
  );
  const adapters = useMemo(
    () => parseRemoteModeAdapters(adaptersQ.data?.adapters ?? []),
    [adaptersQ.data],
  );

  return {
    adapters,
    adaptersByModel: adaptersByModelQ.data,
    allCandidates,
    candidates,
    contract,
    errors,
    inputRows,
    kindCandidateCount,
    loading: configQ.isLoading || workflowsQ.isLoading || adaptersByModelQ.isLoading,
    modeCandidates,
    modeTabs,
    retry,
    retrying,
    selectedCandidate,
    workflowsReady: workflowsQ.isSuccess || workflowsQ.isError,
  };
}
