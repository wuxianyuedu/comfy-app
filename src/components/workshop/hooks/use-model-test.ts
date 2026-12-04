"use client";

// ── 工坊「测试模型能力」：逻辑层（规范 17 §17.2 第②层）──────────────────────
// 候选来自配置 / 工作流库，运行态按「用途 + 模式 + 模型」一格一份；视图只渲染。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { readFileAsDataUrl } from "~/lib/file-io";
import { runAsyncAction } from "~/lib/async-action";
import { errorText } from "~/lib/error-message";
import {
  chatFallbackGroupForCurrentModel,
  effectiveProviderType,
  isChatModelKind,
  splitExtraModels,
} from "~/lib/llm/types";
import { parseCapabilities } from "~/lib/llm/provider-types";
import { isRecord } from "~/lib/is-record";
import {
  fetchWorkshopWorkflows,
  type TaskLogEntry,
  type WorkshopWorkflowOption,
} from "~/lib/workshop/generation-client";
import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import { parseRemoteModeAdapters } from "~/lib/workshop/remote-model-adapter";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import { deriveLocalPreviewRow } from "./model-test-preview";

import type { ModelTestRetryPayload } from "~/components/studio/history/history-detail-derive";
import {
  emptyModelTestSession,
  useModelTestGenerate,
  type ModelTestResult,
  type ModelTestSession,
} from "./use-model-test-generate";
import type { ModelTestUsage } from "../model-test-result";
import { useModelTestReprint } from "./use-model-test-reprint";
import { useModelTestRestoreRun } from "./use-model-test-restore-run";
import { useRequestPreview } from "./use-model-test-request-preview";
import { useReferenceImageGroup } from "./use-reference-image-group";
import { useApplyJsonValues, type JsonApplyResult } from "./use-model-test-json";
import { useOpenResultInBrowser } from "./use-open-result-in-browser";
import { useModelTestRuns, type ModelTestRun } from "../model-test-runs";
import type { ChatParameterPreset } from "./use-model-test-chat-presets";
import { useModelTestChatParameters } from "./use-model-test-chat-parameters";
import { useModelTestSessionMutators } from "./use-model-test-session";

import { useTRPC, useTRPCClient, type RouterInputs } from "~/trpc/react";

import {
  buildRequestBodies,
  buildCandidateLabels,
  candidateValue,
  contractTestRows,
  defaultModeForKind,
  defaultSizeValues,
  modeTabsForKind,
  MODEL_TEST_WORKFLOWS_QUERY_KEY,
  modelTestSessionKey,
  pickWorkshopInputValues,
  randomPromptFor,
  summarizeGeneratingSessions,
  testCandidatesForKind,
  workflowSupportsMode,
  type AdaptersByModel,
  type ChatParameters,
  type ModelTestCatalogErrors,
  type ModelTestInputRow,
  type ModelTestKind,
  type ModelTestValues,
  type ModeTab,
  type TestCandidate,
} from "../model-test-config";
import { workflowModeDefaults } from "../model-test-defaults";

/** 空适配器索引的稳定引用：查询数据未到时兜底，让 useMemo 依赖不逐渲染变化。 */
const EMPTY_ADAPTERS_BY_MODEL: AdaptersByModel = {};

/** 一次测试的结果（工坊同款输出：图片 URL / 视频 URL / 对话回复文本）。
 *  定义住在 use-model-test-generate（生成动作的产物类型），这里再导出。 */
export type { ModelTestResult };

export type ModelTestController = {
  /** 选中模型的适配器草稿（workshopAdaptersGet 的解析结果）。 */
  adapters: Array<RemoteModeAdapter>;
  /** 追加若干张参考图（读成 data URL 后落组；上限 8 张）。 */
  addReferenceImages: (files: Array<File>) => Promise<void>;
  applyChatPreset: (id: string) => void;
  /** 解析并应用一段 JSON（ISSUE #4769 / #5710）：合法 → 写回并返回值；只丢
   *  一部分 → 返回被忽略键与候选值、不写回，确认后以 allowPartial 再调。 */
  applyJsonValues: (json: string, options?: { allowPartial?: boolean }) => JsonApplyResult;
  /** 应用历史页「重试」的带参预填（#4841）：按任务模式切模式页签，能对上
   *  候选时预选同款工作流；契约口值进预填层。 */
  applyReprintPrefill: (payload: ModelTestRetryPayload) => void;
  /** 取消当前格（用途 + 模式 + 模型）的生成（#3949 需求 5 / #4080 评论 12）：
   *  中断等待与轮询，界面落「已取消生成」。 */
  cancelGenerate: (key?: string) => void;
  /** 下拉选项值 → 显示名：工作流候选只显示挂载的模型标签，同名候选由树来源目录消歧。 */
  candidateLabels: Record<string, string>;
  /** 当前格的候选模型（按当前模式收窄：远端只列配了该模式适配器的；
   *  工作流候选按 modes 声明判支持）。 */
  candidates: Array<TestCandidate>;
  /** 候选三份来源（配置 / 工作流 / 契约）的失败读数（#5709）：全 null = 都成功。
   *  非 null 时视图显示部分失败提示 + 重试，不把失败读成「还没有模型」。 */
  catalogErrors: ModelTestCatalogErrors;
  /** 候选取数的重试在途（按钮显示「重试中…」）。 */
  catalogRetrying: boolean;
  chatParameters: ChatParameters;
  chatPresets: Array<ChatParameterPreset>;
  clearRuns: () => void;
  deleteChatPreset: (id: string) => void;
  /** 最近一次生成的失败文案（空 = 没失败）。 */
  error: string | null;
  /** 生成动作：按适配器映射收集统一输入并发起一次真实调用（消耗额度）。
   *  不传 key = 测当前格。 */
  /** 发起一次真实生成。`valuesOverride`（ISSUE #4769）：JSON 输入模式解析出的
   *  表单值在同一次点击里直接进生成，不吃旧闭包。 */
  generate: (
    key?: string,
    valuesOverride?: ModelTestValues,
    referenceImagesOverride?: Array<string>,
    chatParametersOverride?: ChatParameters,
  ) => Promise<void>;
  /** 当前格是否在生成中。 */
  generating: boolean;
  /** 左栏「生成中」标记的读数（ISSUE #4838）：**全部格**聚合的生成中索引 ——
   *  用途页签 / 模式列表的计数与模型下拉的徽标都读它，不只当前格。 */
  generatingByKind: Record<ModelTestKind, number>;
  /** 键 = `${kind}::${mode}`，值 = 该模式下生成中的模型数。 */
  generatingByMode: Record<string, number>;
  /** 正在生成的模型取值集合（模型名或 `wf::<id>`）。 */
  generatingModels: ReadonlySet<string>;
  /** 当前格生成发起的时刻（ms；null = 不在生成中）：请求详情的已过时间按它走秒。 */
  generatingSince: number | null;
  /** 统一输入行清单（ISSUE #3778：来自当前模式契约，带必备标记与承接状态）。 */
  inputRows: Array<ModelTestInputRow>;
  /** 当前用途（图片 / 视频 / 对话页签）。 */
  kind: ModelTestKind;
  /** 按用途过滤（未按模式收窄）的候选数：区分「这个用途没模型」与
   *  「这个模式没模型」两种空态用。 */
  kindCandidateCount: number;
  /** 适配器查询 / 候选读取的加载态。 */
  loading: boolean;
  /** 当前生效的模式码（左栏页签选中项；"" = 尚未落到任何模式）。 */
  mode: string;
  /** 左栏「所有模式」页签：当前用途的全部生成类模式 + 各自配了适配器的候选数。 */
  modeTabs: Array<ModeTab>;
  /** 当前格的反馈位（如「已交给系统浏览器打开」）：下一次动作或重置时清除。 */
  notice: { kind: "ok" | "err"; text: string } | null;
  /** 外链动作忙碌位（打开中禁用按钮）。 */
  openBusy: boolean;
  /** 用系统默认浏览器打开产物原链（ISSUE #3791）—— 桌面壳内 target=_blank
   *  外链会被壳的 shell ACL 拦下，统一走服务端 openExternal（免重编壳）。 */
  openResultInBrowser: (url: string) => Promise<void>;
  patchChatParameter: <K extends keyof ChatParameters>(key: K, value: ChatParameters[K]) => void;
  /** 局部更新表单值（文本 / 档位）。 */
  patchValue: (type: keyof ModelTestValues, value: string) => void;
  /** 批量更新表单值（尺寸下拉一次写回四个键）。 */
  patchValues: (patch: Partial<ModelTestValues>) => void;
  /** 提示词随机按钮（ISSUE #3742）：从常用样本里随机填一条。 */
  randomizePrompt: () => void;
  /** 参考图组（#3949 需求 6/7）：契约口 reference-image 的多张取值（data URL）。 */
  referenceImages: Array<string>;
  /** 移除第 `index` 张参考图。 */
  removeReferenceImage: (index: number) => void;
  /** 历史页「重试」折好的预填载荷（#4841）：非 null 时统一输入表单显示的是
   *  它叠在默认档上的值，界面上亮出「预填自哪条任务」的提示；用户在任意输入
   *  上动手（改值 / 随机 / 贴 JSON / 选文件）后整份退场，恢复普通测试。 */
  reprintPrefill: ModelTestRetryPayload | null;
  /** 当前格的请求行：本地提交 + 实际请求（#3949 需求 8 / #3995 / 评论 13：
   *  生成后保留，仅徽标翻转）。 */
  requestRows: Array<ApiCallDebugRow>;
  resetChatParameters: () => void;
  /** 当前格的响应读数（真实调用回来了什么）：与「请求」分区显示
   *  （#4080 评论 13）。 */
  responseRows: Array<ApiCallDebugRow>;
  /** 运行记录「按此参数重跑」（#5715）：只恢复参数到表单并提示确认，不发起生成。 */
  restoreRun: (run: ModelTestRun) => void;
  /** 最近一次成功产物（当前格）。 */
  result: ModelTestResult;
  /** 重新取候选三份来源（#5709）：失败 / 部分失败后的重试入口。
   *  保留当前用途、模式与选中模型，不重置表单。 */
  retryCatalog: () => void;
  /** 当前格最近运行记录（最多 30 条），用于摘要与参数对比。 */
  runs: ReturnType<typeof useModelTestRuns>["runs"];
  saveChatPreset: (name: string) => void;
  /** 当前选中的候选（模型 / 工作流），用于展示来源与能力。 */
  selectedCandidate: TestCandidate | null;
  selectedModel: string;
  /** 选中的工作流候选（#4080 评论 4）；null = 选中的是远端 / Ollama 模型或未选。 */
  selectedWorkflow: WorkshopWorkflowOption | null;
  selectModel: (name: string) => void;
  /** 全部格（用途 + 模式 + 模型）的运行状态，并排对比视图按 sessionKey 取。 */
  sessions: Record<string, ModelTestSession>;
  /** 图片输入行选完文件后由视图调用：读成 data URL 存进表单值。 */
  setInputFromFile: (type: "first-frame" | "image", file: File) => Promise<void>;
  /** 切换用途页签（候选 / 选中 / 表单随之重置）。 */
  setKind: (kind: ModelTestKind) => void;
  setMode: (mode: string) => void;
  /** 往当前格反馈位写一条错误读数（拖拽上传等输入侧错误与生成失败同一条
   *  通道，#4975）。 */
  showNotice: (text: string) => void;
  /** 当前格本地工作流任务 id（入队后登记；null = 没有可看大屏的任务）。 */
  taskId: string | null;
  /** 当前格的执行日志（SSE log 帧，#4080 评论 8）。 */
  taskLogs: Array<TaskLogEntry>;
  /** 最近一次对话测试的 Token / 延迟读数（上游未给时 null）。 */
  usage: ModelTestUsage | null;
  values: ModelTestValues;
  /** 当前格本地工作流任务的进度（SSE state 帧；仅工作流候选生成中非空）。
   *  value/max 是采样步数（ComfyUI progress 帧），进度面板拿它算速度与剩余。 */
  workflowProgress: { label?: string; max?: number; pct: number; value?: number } | null;
};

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
  const supplierByProviderId = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of providersQ.data?.providers ?? []) {
      map.set(p.id, p.name);
    }
    return map;
  }, [providersQ.data]);
  /* 设置页配置的候选（extraModels：字符串 = 本地 Ollama，对象 = 远端模型）。
   * 拆分与归一走 `splitExtraModels`（#4823）：与工坊下拉 / 设置页同一次实现，
   * kind 白名单、空名丢弃这些读边界口径在库里只有一个答案，本处不再手搓。 */
  const configuredCandidates = useMemo<Array<TestCandidate>>(() => {
    const raw: unknown = configQ.data?.config;
    if (!isRecord(raw) || !Array.isArray(raw.extraModels)) {
      return [];
    }
    const split = splitExtraModels(raw.extraModels);
    const pool: Array<TestCandidate> = [
      /* 字符串条目 = 本地 Ollama 候选（#4080）：没有 baseUrl / kind，只能做
       * 对话测试 —— 按 local 候选进入下拉的「本地模型」分组。 */
      ...split.localNames.map((name) => ({ name, kind: "chat", baseUrl: null, local: true })),
      ...split.remoteEntries.map((e) => ({
        name: e.name,
        kind: e.kind ?? "",
        baseUrl: e.baseUrl ?? null,
        capabilities: parseCapabilities(e.capabilities ?? []),
        local: false,
        ...(e.providerId !== null && e.providerId !== undefined
          ? { supplier: supplierByProviderId.get(e.providerId) ?? null }
          : {}),
      })),
    ];
    /* 对话候选兜底（#4823）：设置页把「当前生效主模型」排除在 extraModels 外
     * （播种过滤 + 保存不并回），只设了主模型、没勾候选的单模型 Ollama 配置
     * 在这里会空态 —— 按生效提供方把主模型兜底归组，与工坊文本下拉同口径
     * （判据是共享纯函数 chatFallbackGroupForCurrentModel）。远端兜底候选要
     * 带上可解析的地址（条目自己的 → 全局 baseUrl），与既有「远端候选要求
     * baseUrl 非空」的过滤同一条理由。 */
    const model = typeof raw.model === "string" ? raw.model : "";
    const trimmed = model.trim();
    if (trimmed !== "") {
      const remoteEntry = split.remoteEntries.find((e) => e.name === trimmed);
      const fallbackGroup = chatFallbackGroupForCurrentModel({
        model,
        provider: effectiveProviderType(
          raw.provider === "remote" ? "remote" : "local",
          typeof raw.baseUrl === "string" ? raw.baseUrl : null,
          raw.hasApiKey === true,
        ),
        inChatCandidates:
          split.localNames.includes(trimmed) ||
          split.remoteEntries.some((e) => e.name === trimmed && isChatModelKind(e.kind)),
        remoteEntryKind: remoteEntry?.kind,
      });
      if (fallbackGroup === "local") {
        pool.push({ name: trimmed, kind: "chat", baseUrl: null, local: true });
      }
      if (fallbackGroup === "remote") {
        const resolved =
          remoteEntry?.baseUrl ?? (typeof raw.baseUrl === "string" ? raw.baseUrl : null);
        if (resolved !== null && resolved.trim() !== "") {
          const providerId = remoteEntry?.providerId;
          pool.push({
            name: trimmed,
            kind: "chat",
            baseUrl: resolved,
            local: false,
            ...(providerId !== null && providerId !== undefined
              ? { supplier: supplierByProviderId.get(providerId) ?? null }
              : {}),
          });
        }
      }
    }
    return pool;
  }, [configQ.data, supplierByProviderId]);

  /* 工作流提供的图片 / 视频模型（#4080 评论 4）：工作流库条目是「本地模型」
   * 的第二种形态。与工坊「生成资源」下拉同一份来源（fetchWorkshopWorkflows）
   * —— 工坊里配置了哪些工作流，测试页就能测哪些，两处不会各说各话。 */
  const workflowsQ = useQuery({
    queryKey: MODEL_TEST_WORKFLOWS_QUERY_KEY,
    queryFn: fetchWorkshopWorkflows,
  });
  const workflowCandidates = useMemo<Array<TestCandidate>>(() => {
    if (kind === "chat") {
      return [];
    }
    return (workflowsQ.data ?? [])
      .filter((w) => w.category === kind)
      .map((w) => ({ baseUrl: null, kind, local: true, name: w.name, workflow: w }));
  }, [workflowsQ.data, kind]);
  const candidates = useMemo(
    () => testCandidatesForKind(kind, [...configuredCandidates, ...workflowCandidates]),
    [configuredCandidates, workflowCandidates, kind],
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
  const errors = useMemo<ModelTestCatalogErrors>(
    () => ({
      config: configQ.isError ? errorText(configQ.error, "模型配置读取失败") : null,
      contracts: contractsQ.isError ? errorText(contractsQ.error, "模式契约读取失败") : null,
      workflows: workflowsQ.isError ? errorText(workflowsQ.error, "本地工作流清单未加载") : null,
    }),
    [
      configQ.error,
      configQ.isError,
      contractsQ.error,
      contractsQ.isError,
      workflowsQ.error,
      workflowsQ.isError,
    ],
  );
  const retrying = configQ.isFetching || contractsQ.isFetching || workflowsQ.isFetching;
  const retry = useCallback(() => {
    /* 三份一起重取：候选是并集，只补其中一份仍可能留下不完整清单；已成功的
     * 那份顺带刷新一次，成本可忽略。 */
    void configQ.refetch();
    void contractsQ.refetch();
    void workflowsQ.refetch();
  }, [configQ, contractsQ, workflowsQ]);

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
    queryFn: async (): Promise<AdaptersByModel> => {
      const entries = await Promise.all(
        candidateNames.map(async (name) => {
          const res = await queryClient.fetchQuery(
            trpc.llm.workshopAdaptersGet.queryOptions({ name }),
          );
          return [name, parseRemoteModeAdapters(res.adapters ?? [])] as const;
        }),
      );
      return Object.fromEntries(entries);
    },
    enabled: candidateNames.length > 0,
  });
  const modeTabs = useMemo<Array<ModeTab>>(
    () =>
      modeTabsForKind(
        kind,
        adaptersByModelQ.data ?? EMPTY_ADAPTERS_BY_MODEL,
        candidates.flatMap((c) => (c.workflow === undefined ? [] : [c.workflow])),
      ),
    [kind, adaptersByModelQ.data, candidates],
  );

  /* 模式收窄（ISSUE #3778 问题 3）：远端候选只保留配了当前模式适配器的 ——
   * 左栏页签徽标的「N 模型」与下拉是同一份读数，页签说 0 模型时下拉不再出现
   * 不支持该模式的模型。适配器索引未到时远端候选先不收窄（避免下拉先空后跳）。
   * 工作流候选（#4080 评论 4）按 modes / taskType 的**声明**判模式支持 ——
   * 模式码是工坊与库之间唯一的生成模式判据，不从内容类别反推。
   * 对话没有「模式」维度（#4080）：本地 / 远端候选都不做收窄。 */
  const modeCandidates = useMemo<Array<TestCandidate>>(() => {
    if (kind === "chat") {
      return candidates;
    }
    const byModel = adaptersByModelQ.data;
    return candidates.filter((c) => {
      if (c.workflow !== undefined) {
        return workflowSupportsMode(c.workflow, mode);
      }
      if (byModel === undefined) {
        return true;
      }
      return (byModel[c.name] ?? []).some((a) => a.mode === mode);
    });
  }, [candidates, adaptersByModelQ.data, mode, kind]);
  const adaptersQ = useQuery(
    trpc.llm.workshopAdaptersGet.queryOptions(
      { name: selectedModel },
      /* 工作流候选没有适配器（#4080 评论 4）：不去按「模型名」查适配器。 */
      { enabled: selectedModel !== "" && selectedCandidate?.workflow === undefined },
    ),
  );
  const adapters = useMemo(
    () => parseRemoteModeAdapters(adaptersQ.data?.adapters ?? []),
    [adaptersQ.data],
  );

  return {
    adapters,
    adaptersByModel: adaptersByModelQ.data,
    candidates,
    contract,
    errors,
    inputRows,
    kindCandidateCount,
    loading: configQ.isLoading || workflowsQ.isLoading,
    modeCandidates,
    modeTabs,
    retry,
    retrying,
    selectedCandidate,
    workflowsReady: workflowsQ.isSuccess || workflowsQ.isError,
  };
}

/** 本地工作流候选的详情查询与**模式默认值**播种（ISSUE #4633）。
 *
 * 从 useModelTest 拆出（§12.13：宿主函数越过 400 行硬闸）：这一簇只读
 * `workflow.detailFull`（富化视图）并把 `workflowModeDefaults` 的结果缓存成
 * memo——端口的 defaultValue 要取**图内当前控件值**，原始行里的 IO 列可能是
 * 作者勾选时的旧存档（没有 defaultValue）。
 * `workflowDefaultsReady`：详情 settle（成功 / 失败）前为 false，调用方在此
 * 期间不摆任何默认（打开瞬间的「通用默认 → 工作流默认」闪烁即源于此）。 */
function useWorkflowModeDefaults(
  selectedCandidate: TestCandidate | null,
  mode: string,
): { workflowDefaults: ModelTestValues; workflowDefaultsReady: boolean } {
  const trpc = useTRPC();
  const workflowDetailQ = useQuery(
    trpc.workflow.detailFull.queryOptions(
      { id: selectedCandidate?.workflow?.id ?? "" },
      { enabled: selectedCandidate?.workflow !== undefined },
    ),
  );
  const workflowDefaults = useMemo<ModelTestValues>(() => {
    if (selectedCandidate?.workflow === undefined) {
      return {};
    }
    const detail = workflowDetailQ.data;
    if (detail === null || detail === undefined) {
      return {};
    }
    return workflowModeDefaults({ io: detail.workflowIO, mode, paramMap: detail.paramMap });
  }, [mode, selectedCandidate?.workflow, workflowDetailQ.data]);
  const workflowDefaultsReady =
    selectedCandidate?.workflow === undefined ||
    workflowDetailQ.isSuccess === true ||
    workflowDetailQ.isError === true;
  return { workflowDefaults, workflowDefaultsReady };
}

// 对话 / 工作流 / 中继本地提交行派生见 model-test-preview.ts。
export function useModelTest(): ModelTestController {
  const trpc = useTRPC();
  const [kind, setKindState] = useState<ModelTestKind>("image");
  const [selectedModel, setSelectedModel] = useState("");
  /* 模式由左栏页签直接选定（#3635）：初值与切用途时都取该用途的第一个生成类
   * 模式，不从「选中模型的适配器」播种 —— 模式先选，模型是在下拉里挑执行者。 */
  const [mode, setModeState] = useState(() => defaultModeForKind("image"));
  /* 运行态按「用途 + 模式 + 模型」一格一份（#4080 评论 12）：状态 / 请求读数 /
   * 执行日志 / 产物 / **表单值**互相隔离，不同模型可以同时测试。 */
  const [sessions, setSessions] = useState<Record<string, ModelTestSession>>({});
  const runHistory = useModelTestRuns();

  /* 当前格的键：用途 + 模式 + 模型（候选取值空间 = 模型名 / wf::<id>）。 */
  const activeKey = modelTestSessionKey(kind, mode, selectedModel);
  /* 回调里读「当前格」用 ref 转发，保持回调身份稳定（每次渲染后同步）。 */
  const activeKeyRef = useRef(activeKey);
  useEffect(() => {
    activeKeyRef.current = activeKey;
  });
  const activeSession = sessions[activeKey] ?? emptyModelTestSession();
  const { appendResponseRows, appendTaskLog, patchSession } =
    useModelTestSessionMutators(setSessions);
  const chat = useModelTestChatParameters({
    activeChatParameters: activeSession.chatParameters,
    activeKey,
    activeKeyRef,
    patchSession,
  });
  // 响应行 / 任务日志追加见 use-model-test-session.ts。
  /* 每格自己的取消句柄（#4080 评论 12）：取消只中止那一格的任务。 */
  const cancelControllersRef = useRef<Map<string, AbortController>>(new Map());
  const setCancelController = useCallback((key: string, controller: AbortController | null) => {
    if (controller === null) {
      cancelControllersRef.current.delete(key);
      return;
    }
    cancelControllersRef.current.set(key, controller);
  }, []);
  /* 参考图组（#3949 需求 6/7）：表单级共享状态（切模型重置）。 */
  const referenceGroup = useReferenceImageGroup((text) => {
    patchSession(activeKeyRef.current, { error: text });
  });

  /* 产物原链交给系统浏览器（服务端 openExternal；免重编壳，#3791）见子 hook。 */
  const { openBusy, openResultInBrowser } = useOpenResultInBrowser({
    activeKeyRef,
    patchSession,
  });
  /* 对话测试（#4080）：向本地 / 远端被测模型发一条提示词，返回补全与耗时。 */
  const trpcClient = useTRPCClient();
  const chatTest = useCallback(
    (input: RouterInputs["llm"]["chatTest"], signal: AbortSignal) =>
      trpcClient.llm.chatTest.mutate(input, { signal }),
    [trpcClient],
  );

  /* 候选 / 契约 / 适配器索引：取数与派生收在 useTestCatalog（§12.13 第二刀）。 */
  const {
    adapters,
    adaptersByModel,
    candidates,
    contract,
    errors: catalogErrorsRaw,
    inputRows,
    kindCandidateCount,
    loading,
    modeCandidates,
    modeTabs,
    retry: retryCatalog,
    retrying: catalogRetrying,
    selectedCandidate,
    workflowsReady,
  } = useTestCatalog({ kind, mode, selectedModel, trpc });

  /* 对话用途不用工作流候选（#4080），不把工作流失败塞进提示。 */
  const catalogErrors = useMemo<ModelTestCatalogErrors>(
    () => (kind === "chat" ? { ...catalogErrorsRaw, workflows: null } : catalogErrorsRaw),
    [catalogErrorsRaw, kind],
  );

  /* 本地工作流候选的模式默认值与就绪位（#4633）：详情没 settle 前不摆通用默认。 */
  const { workflowDefaults, workflowDefaultsReady } = useWorkflowModeDefaults(
    selectedCandidate,
    mode,
  );

  /* 历史「重试」预填（#4841）收在 useModelTestReprint；这里只接线。 */
  const { reprintPrefill, dropReprintPrefill, applyReprintPrefill } = useModelTestReprint({
    candidates,
    referenceGroup,
    selectedModel,
    setKindState,
    setSelectedModel,
    setModeState,
    workflowsReady,
  });
  const { restoreRun } = useModelTestRestoreRun({
    dropReprintPrefill,
    patchSession,
    referenceGroup,
    setKindState,
    setModeState,
    setSelectedModel,
  });

  /* 表单值随格走（#4080）：会话已写值优先；否则播工作流默认（#4633）或通用档，
   * 最后叠历史「重试」预填（#4841，仅在当前模式且会话为空时）。 */
  const values = useMemo(() => {
    const base =
      Object.keys(activeSession.values).length > 0
        ? activeSession.values
        : workflowDefaultsReady
          ? { ...defaultSizeValues(mode), ...workflowDefaults }
          : {};
    if (reprintPrefill === null || reprintPrefill.mode !== mode) {
      return base;
    }
    return { ...base, ...pickWorkshopInputValues(reprintPrefill.inputs) };
  }, [activeSession.values, mode, workflowDefaults, workflowDefaultsReady, reprintPrefill]);

  /* 下拉只显示模型标签；同名候选由左栏树的来源目录区分，无标签工作流已在候选过滤阶段移除。 */
  const candidateLabels = useMemo(() => buildCandidateLabels(modeCandidates), [modeCandidates]);
  const setKind = useCallback(
    (next: ModelTestKind) => {
      setKindState(next);
      setSelectedModel("");
      const nextMode = defaultModeForKind(next);
      setModeState(nextMode);
      referenceGroup.reset();
      /* 运行态按格隔离（#4080）：切用途不删别的格的状态。 */
    },
    [referenceGroup],
  );

  const setMode = useCallback(
    (next: string) => {
      setModeState(next);
      /* 模式收窄后当前模型可能不支持新模式 → 清掉选择、下拉回占位态；工作流候选
       * 按 modes 声明判支持（#4080 评论 4），远端候选按适配器判。 */
      if (selectedCandidate?.workflow !== undefined) {
        if (!workflowSupportsMode(selectedCandidate.workflow, next)) {
          setSelectedModel("");
        }
      } else if (selectedModel !== "") {
        const supports = adaptersByModel?.[selectedModel]?.some((a) => a.mode === next) ?? false;
        if (!supports) {
          setSelectedModel("");
        }
      }
      referenceGroup.reset();
      /* 运行态按格隔离（#4080 评论 12）：切模式不删别的格的状态。 */
    },
    [adaptersByModel, referenceGroup, selectedCandidate, selectedModel],
  );

  const selectModel = useCallback(
    (name: string) => {
      setSelectedModel(name);
      /* 表单值随格走（#4080 评论 19）：切模型不丢已填参数，新格默认档由播种效应初始化。 */
      referenceGroup.reset();
    },
    [referenceGroup],
  );

  const patchValue = useCallback(
    (type: keyof ModelTestValues, value: string) => {
      dropReprintPrefill();
      patchSession(activeKeyRef.current, { values: { ...values, [type]: value } });
    },
    [dropReprintPrefill, patchSession, values],
  );

  /* 批量更新（尺寸下拉一次写回比例 / 百万像素 / 分辨率 / 倍数四个键）。 */
  const patchValues = useCallback(
    (patch: Partial<ModelTestValues>) => {
      dropReprintPrefill();
      patchSession(activeKeyRef.current, { values: { ...values, ...patch } });
    },
    [dropReprintPrefill, patchSession, values],
  );

  /* 提示词随机按钮（ISSUE #3742）：从常用样本里随机填一条。 */
  const randomizePrompt = useCallback(() => {
    dropReprintPrefill();
    patchSession(activeKeyRef.current, { values: { ...values, prompt: randomPromptFor() } });
  }, [dropReprintPrefill, patchSession, values]);

  const setInputFromFile = useCallback(
    async (type: "first-frame" | "image", file: File) => {
      /* 失败反馈走 runAsyncAction（P27：try/catch + setError 的样板不手写）。 */
      await runAsyncAction(
        async () => {
          const dataUrl = await readFileAsDataUrl(file);
          dropReprintPrefill();
          patchSession(activeKeyRef.current, { values: { ...values, [type]: dataUrl } });
          return { ok: true as const };
        },
        {
          report: (k, text) => {
            if (k === "err") {
              patchSession(activeKeyRef.current, { error: text });
            }
          },
          failureText: "读取图片失败",
        },
      );
    },
    [dropReprintPrefill, patchSession, values],
  );

  const addReferenceImages = useCallback(
    (files: Array<File>) => referenceGroup.add(files),
    [referenceGroup],
  );

  const removeReferenceImage = useCallback(
    (index: number) => {
      referenceGroup.remove(index);
    },
    [referenceGroup],
  );

  /* 请求体组装的唯一入口：本地提交行、预览、真实调用三处共用同一份结果（#3949
   * 需求 8）；值显式入参，生成可带覆盖值（JSON 输入模式，ISSUE #4769）。 */
  const buildBodies = useCallback(
    (values: ModelTestValues, referenceImages = referenceGroup.images) =>
      buildRequestBodies({
        kind,
        mode,
        model: selectedModel,
        referenceImages,
        values,
      }),
    [kind, mode, referenceGroup.images, selectedModel],
  );
  const chatParameters = activeSession.chatParameters;
  /* 生成动作（对话 / 本地工作流 / 中继三条通道的编排）收在 useModelTestGenerate。 */
  const { generate: generateSession } = useModelTestGenerate({
    buildBodies,
    chatTest,
    contract,
    inputRows,
    kind,
    mode,
    onRunRecord: runHistory.recordRun,
    referenceGroup,
    selectedCandidate,
    selectedModel,
    patchSession,
    appendResponseRows,
    appendTaskLog,
    chatParameters,
    setCancelController,
    values,
  });
  const generate = useCallback(
    (
      key?: string,
      valuesOverride?: ModelTestValues,
      referenceImagesOverride?: Array<string>,
      chatParametersOverride?: ChatParameters,
    ) =>
      generateSession(
        key ?? activeKeyRef.current,
        valuesOverride,
        referenceImagesOverride,
        chatParametersOverride,
      ),
    [generateSession],
  );

  /* JSON 输入模式的解析与应用（ISSUE #4769）收在 useApplyJsonValues；贴 JSON 是
   * 一次用户接管：历史「重试」的预填层一并退场（#4841）。 */
  const { applyJsonValues } = useApplyJsonValues({
    values,
    activeKeyRef,
    inputRows,
    mode,
    patchSession,
    onApplied: dropReprintPrefill,
  });

  /** 取消当前格（或指定格）的生成（#3949 需求 5 / #4080 评论 12）。 */
  const cancelGenerate = useCallback((key?: string) => {
    cancelControllersRef.current.get(key ?? activeKeyRef.current)?.abort();
  }, []);

  /** 预览失败的出口（与生成失败同一反馈位；#3637 失败必须可见）。 */
  const showPreviewError = useCallback(
    (text: string) => {
      patchSession(activeKeyRef.current, { notice: { kind: "err", text } });
    },
    [patchSession],
  );
  /* 生成前的「准备请求」读数（#3949 需求 8）：子 hook 里走服务端 dry-run，现算
   * **实际上游请求**并落在当前格；生成中不清空、不重算（#4080 评论 20）。工作流
   * 候选（#4080 评论 4）跳过 —— dry-run 是 API 中继的预演，本地通道没有这一步。 */
  useRequestPreview({
    buildBodies,
    busy: activeSession.generating,
    kind,
    onError: showPreviewError,
    selectedModel,
    sessionKey: activeKey,
    values,
    patchSession,
    skip: selectedCandidate?.workflow === undefined ? false : true,
  });
  /* 生成前的「本地提交」行（ISSUE #3995）：与点生成那一步同一份组装
   * （buildBodies + relayDebugRow，两处各拼一套必然漂移）。派生本体收在
   * `deriveLocalPreviewRow`（§12.13：主 hook 越过函数长度硬闸，按职责搬出
   * 函数体），这里只剩接线。 */
  const localPreviewRow = useMemo(
    () =>
      deriveLocalPreviewRow({
        buildBodies,
        chatParameters,
        kind,
        mode,
        selectedCandidate,
        selectedModel,
        values,
      }),
    [buildBodies, chatParameters, kind, mode, selectedCandidate, selectedModel, values],
  );
  /* 当前格的请求行 = 本地提交 + 实际请求（#4080 评论 13：生成后保留，仅徽标
   * 翻转；实际请求来自该格会话的 dry-run 读数）。 */
  const requestRows = useMemo(() => {
    const submission = activeSession.submissionRow ?? localPreviewRow;
    return submission === null
      ? [...activeSession.previewRows]
      : [submission, ...activeSession.previewRows];
  }, [activeSession.previewRows, activeSession.submissionRow, localPreviewRow]);

  /* 左栏「生成中」标记的读数（ISSUE #4838）：全部格聚合，随 sessions 变化
   * （任一格开始 / 结束生成都会重算）。 */
  const generatingIndex = useMemo(() => summarizeGeneratingSessions(sessions), [sessions]);

  return {
    candidates: modeCandidates,
    catalogErrors,
    catalogRetrying,
    runs: runHistory.runs,
    clearRuns: runHistory.clearRuns,
    candidateLabels,
    responseRows: activeSession.responseRows,
    usage: activeSession.usage,
    requestRows,
    kindCandidateCount,
    inputRows,
    applyJsonValues,
    kind,
    error: activeSession.error,
    generating: activeSession.generating,
    generatingSince: activeSession.generatingSince,
    generatingByKind: generatingIndex.byKind,
    generatingByMode: generatingIndex.byMode,
    generatingModels: generatingIndex.models,
    cancelGenerate,
    referenceImages: referenceGroup.images,
    addReferenceImages,
    removeReferenceImage,
    adapters,
    mode,
    modeTabs,
    notice: activeSession.notice,
    /* 拖拽上传等输入侧错误与生成失败走同一条 notice 反馈位（#4975）：
     * 输入行只把读数递上来，落到哪个格由这里统一接管。 */
    showNotice: showPreviewError,
    generate,
    openBusy,
    openResultInBrowser,
    loading,
    selectedCandidate,
    selectedModel,
    selectedWorkflow: selectedCandidate?.workflow ?? null,
    sessions,
    taskLogs: activeSession.taskLogs,
    taskId: activeSession.taskId,
    workflowProgress: activeSession.workflowProgress,
    setInputFromFile,
    setKind,
    setMode,
    selectModel,
    patchValue,
    patchValues,
    randomizePrompt,
    reprintPrefill,
    applyReprintPrefill,
    restoreRun,
    ...chat,
    result: activeSession.result,
    retryCatalog,
    values,
  };
}
