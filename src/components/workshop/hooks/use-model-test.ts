"use client";

// ── 工坊「测试模型能力」：逻辑层（规范 17 §17.2 第②层）──────────────────────
// 候选来自配置 / 工作流库，运行态按「用途 + 模式 + 模型」一格一份；视图只渲染。

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { readFileAsDataUrl } from "~/lib/file-io";
import { runAsyncAction } from "~/lib/async-action";
import type { TaskLogEntry, WorkshopWorkflowOption } from "~/lib/workshop/generation-client";
import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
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
import { useTestCatalog } from "./use-model-test-catalog";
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
  defaultModeForKind,
  defaultSizeValues,
  modelTestSessionKey,
  pickWorkshopInputValues,
  randomPromptFor,
  summarizeGeneratingSessions,
  workflowSupportsMode,
  type ChatParameters,
  type ModelTestCatalogErrors,
  type ModelTestInputRow,
  type ModelTestKind,
  type ModelTestValues,
  type ModeTab,
  type TestCandidate,
} from "../model-test-config";
import { useWorkflowLocate, type ModelTestWorkflowTarget } from "./use-workflow-locate";
import { useWorkflowModeDefaults } from "./use-workflow-mode-defaults";

/** 一次测试的结果（工坊同款输出：图片 URL / 视频 URL / 对话回复文本）。
 *  定义住在 use-model-test-generate（生成动作的产物类型），这里再导出。 */
export type { ModelTestResult };

export type ModelTestController = ModelTestWorkflowTarget & {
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
  /** 运行记录「查看该次运行」（#6576）：把该次运行的参数 / 参考图 / 产物 / 结束状态载入界面，不发起新生成。 */
  viewRun: (run: ModelTestRun) => void;
  /** 当前格本地工作流任务的进度（SSE state 帧；仅工作流候选生成中非空）。
   *  value/max 是采样步数（ComfyUI progress 帧），进度面板拿它算速度与剩余。 */
  workflowProgress: { label?: string; max?: number; pct: number; value?: number } | null;
};

/* 运行记录捕获「该次运行的实际请求行」时读的会话快照：生成是异步编排，闭包里的
 * sessions 可能滞后，统一经这个每渲染后同步的 ref 取最新预览读数。 */
function usePreviewRowsReader(sessions: Record<string, ModelTestSession>) {
  const sessionsRef = useRef(sessions);
  useEffect(() => {
    sessionsRef.current = sessions;
  });
  return useCallback((key: string) => sessionsRef.current[key]?.previewRows ?? [], []);
}

// 对话 / 工作流 / 中继本地提交行派生见 model-test-preview.ts。
export function useModelTest(): ModelTestController {
  const trpc = useTRPC();
  const [kind, setKindState] = useState<ModelTestKind>("image");
  const [selectedModel, setSelectedModel] = useState("");
  /* 模式由左栏页签选（#3635）：初值取该用途第一个生成类模式，不从适配器播种。
   * 运行态按「用途 + 模式 + 模型」一格一份（#4080 评论 12，含表单值）。 */
  const [mode, setModeState] = useState(() => defaultModeForKind("image"));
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
    allCandidates,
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

  /* 工作流库「测试」的落位（#6358）收在 useWorkflowLocate。 */
  const workflowTarget = useWorkflowLocate(allCandidates, workflowsReady);

  const { reprintPrefill, dropReprintPrefill, applyReprintPrefill } = useModelTestReprint({
    candidates,
    fallbackLocate: workflowTarget.fallbackLocate,
    mode,
    referenceGroup,
    selectedModel,
    setKindState,
    setSelectedModel,
    setModeState,
    workflowsReady,
  });
  const { restoreRun, viewRun } = useModelTestRestoreRun({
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
    return { ...base, ...pickWorkshopInputValues(reprintPrefill.inputs ?? {}) };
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

  const selectModel = useCallback((name: string) => {
    setSelectedModel(name);
    /* 表单值随格走（#4080 评论 19）：切模型不丢已填参数，新格默认档由播种效应初始化。 */
    /* 参考图不清（用户口径）：对比挑选要来回切模型，选好的跟着留 —— 它跟用途 / 模式走（切用途 / 切模式才清）。 */
  }, []);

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

  /* 移除参考图：直取子 hook 里已 memo 的那一枚（deps 空、引用恒稳定）。 */
  const removeReferenceImage = referenceGroup.remove;

  /* 请求体组装的唯一入口：本地提交行、预览、真实调用三处共用同一份结果（#3949
   * 需求 8）；值显式入参，生成可带覆盖值（JSON 输入模式，ISSUE #4769）。 */
  const buildBodies = useCallback(
    (valuesInput: ModelTestValues, referenceImages = referenceGroup.images) =>
      buildRequestBodies({
        kind,
        mode,
        model: selectedModel,
        referenceImages,
        values: valuesInput,
      }),
    [kind, mode, referenceGroup.images, selectedModel],
  );
  const chatParameters = activeSession.chatParameters;
  /* 该格已算出的实际请求行快照（生成结束时随运行记录保存，供「查看」恢复）。 */
  const getPreviewRows = usePreviewRowsReader(sessions);
  /* 生成动作（对话 / 本地工作流 / 中继三条通道的编排）收在 useModelTestGenerate。 */
  const { generate: generateSession } = useModelTestGenerate({
    buildBodies,
    chatTest,
    contract,
    getPreviewRows,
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
    ...workflowTarget,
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
    viewRun,
    ...chat,
    result: activeSession.result,
    retryCatalog,
    values,
  };
}
