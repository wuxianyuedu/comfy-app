// 「测试模型能力」逻辑层行为（ISSUE #3995）：生成前（未点生成）请求详情面板
// 就要能同时看到「本地提交」与「实际请求」两部分 —— 此前预览请求缺 `kind`、
// 被中继路由按 400 拒掉，预览读数从未到达界面（`kind` 本身的补法已随 #3985
// 落在 master）。本文件锁：
// ① 预览请求按 `kind` 分流（第二参显式传，与真实发送同一条路由）；
// ② 生成前 previewRows 首行是「本地提交」行（relay 端点 + 统一输入），
//    后随服务端 dry-run 算出的「实际请求」行；
// ③ 未选模型时不发预览、也不给行；
// ④ 点生成后 debugRows 首行是本地提交行，结果落位（真实读数接棒）。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as TanStackQuery from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type * as FileIoModule from "~/lib/file-io";
import type { ModelTestRetryPayload } from "~/components/studio/history/history-detail-derive";
import type { ModelTestRun } from "../model-test-runs";
import { isRecord } from "~/lib/is-record";
import type { TaskWatchHandlers, WorkshopWorkflowOption } from "~/lib/workshop/generation-client";
import {
  MODEL_TEST_DEFAULT_RESOLUTION,
  modeTabsForKind,
  summarizeGeneratingSessions,
} from "../model-test-config";
import { useModelTest } from "./use-model-test";
/* 测试态（声明在 vi.mock 之前：工厂闭包在调用时才读它们）。 */
let configData: unknown;
let contractsData: unknown;
let adaptersByName: Record<string, unknown>;
let adaptersAll: unknown;
let upstreamPreview: Array<ApiCallDebugRow>;
const apiPreviewRequestMock =
  vi.fn<
    (body: Record<string, unknown>, kind: "image" | "video") => Promise<Array<ApiCallDebugRow>>
  >();
const fileIoMock = vi.hoisted(() => ({
  actual: null as ((file: File) => Promise<string>) | null,
  call: vi.fn<(file: File) => Promise<string>>(),
}));
vi.mock("~/lib/file-io", async (importOriginal) => {
  const actual = await importOriginal<typeof FileIoModule>();
  fileIoMock.actual = actual.readFileAsDataUrl;
  return { ...actual, readFileAsDataUrl: (file: File) => fileIoMock.call(file) };
});
const apiGenerateImageMock =
  vi.fn<
    (
      req: unknown,
      opts?: { onDebug?: (rows: Array<ApiCallDebugRow>) => void; signal?: AbortSignal },
    ) => Promise<string>
  >();
const apiSubmitVideoMock =
  vi.fn<(req: unknown, opts?: { signal?: AbortSignal }) => Promise<unknown>>();
const pollVideoUntilDoneMock = vi.fn<(opts: { signal?: AbortSignal }) => Promise<unknown>>();
/** tRPC mutation 的统一替身：对话测试（#4080）与外链打开都走它，按需给返回值。 */
const mutateAsyncSpy =
  vi.fn<(input: unknown, opts?: { signal?: AbortSignal }) => Promise<unknown>>();
/* 工作流候选（#4080 评论 4）的测试态：fetchWorkshopWorkflows 的读数走 useQuery
 * 替身的 workshop 分支；本地通道的四个执行者各自给替身。 */
let workflowsData: Array<Record<string, unknown>>;
/** 工作流清单查询是否在途（#4841 预选等 settle 的替身开关；beforeEach 归 false）。 */
let workflowsQueryPending: boolean;
/** 候选三份来源的失败开关（#5709）：打开后对应查询回 isError + 人话错误。 */
let configQueryFailed: boolean;
let contractsQueryFailed: boolean;
let workflowsQueryFailed: boolean;
let adaptersAllQueryFailed: boolean;
let adapterByNameQueryFailed: boolean;
/** 重试入口的替身：三份查询各自 refetch 都记在这里。 */
const refetchSpy = vi.fn(() => Promise.resolve({ data: undefined }));
/** detailFull 替身读数（#4633 评论 2 闪烁修复）：缺省 = 已成功且无数据（组件
 *  回落通用默认，与既有用例同形）；`pending` = 查询进行中（组件不摆任何默认）；
 *  `data` = 已到位的工作流详情（组件播种工作流默认）；`failed` = 查询失败
 *  （组件回落通用默认）。 */
let detailFullState: { data?: unknown; failed?: boolean; pending?: boolean } = {};
const buildLibraryWorkflowInputMock =
  vi.fn<
    (
      workflowId: string,
      values: unknown,
      mode?: string | null,
      contractIds?: ReadonlyArray<string>,
    ) => Promise<unknown>
  >();
const startLocalGenerateMock = vi.fn<(input: unknown) => Promise<string>>();
const watchTaskMock = vi.fn<(taskId: string, handlers: TaskWatchHandlers) => () => void>();
const cancelLocalTaskMock = vi.fn<(taskId: string) => Promise<void>>();
const prepareLocalInputImageMock = vi.fn<(image: string) => Promise<string>>();
/* 运行记录回读「实际使用的 seed」（#6602）：默认无 seed（回落输入值），用例可按需置。 */
const fetchTaskSnapshotMock = vi.fn<(taskId: string) => Promise<{ seed?: string } | null>>();

vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    llm: {
      configGet: { queryOptions: () => ({ queryKey: ["llm", "configGet"] }) },
      /* #5896：对话候选读供应商名做二级分组；替身返回空清单，候选不分组。 */
      providersGet: { queryOptions: () => ({ queryKey: ["llm", "providersGet"] }) },
      modeContractsGet: { queryOptions: () => ({ queryKey: ["llm", "modeContractsGet"] }) },
      workshopAdaptersGet: {
        queryOptions: (input: { name: string }) => ({
          queryKey: ["llm", "workshopAdaptersGet", input.name],
        }),
      },
      chatTest: { mutationOptions: () => ({ mutationKey: ["llm", "chatTest"] }) },
    },
    setting: {
      openExternal: { mutationOptions: () => ({ mutationKey: ["setting", "openExternal"] }) },
    },
    workflow: {
      detailFull: {
        queryOptions: (input: { id: string }) => ({
          queryKey: ["workflow", "detailFull", input],
        }),
      },
    },
  }),
  useTRPCClient: () => ({
    llm: {
      chatTest: {
        mutate: (input: unknown, opts?: { signal?: AbortSignal }) => mutateAsyncSpy(input, opts),
      },
    },
  }),
}));

vi.mock("~/lib/workshop/generation-client", () => ({
  apiGenerateImage: (
    req: unknown,
    opts?: { onDebug?: (rows: Array<ApiCallDebugRow>) => void; signal?: AbortSignal },
  ) => apiGenerateImageMock(req, opts),
  apiPollVideo: vi.fn(),
  apiPreviewRequest: (body: Record<string, unknown>, kind: "image" | "video") =>
    apiPreviewRequestMock(body, kind),
  apiSubmitVideo: (req: unknown, opts?: { signal?: AbortSignal }) => apiSubmitVideoMock(req, opts),
  fetchWorkshopWorkflows: () => Promise.resolve(workflowsData),
  pollVideoUntilDone: (opts: { signal?: AbortSignal }) => pollVideoUntilDoneMock(opts),
  buildLibraryWorkflowInput: (
    workflowId: string,
    values: unknown,
    mode?: string | null,
    contractIds?: ReadonlyArray<string>,
  ) => buildLibraryWorkflowInputMock(workflowId, values, mode, contractIds),
  startLocalGenerate: (input: unknown) => startLocalGenerateMock(input),
  watchTask: (taskId: string, handlers: TaskWatchHandlers) => watchTaskMock(taskId, handlers),
  cancelLocalTask: (taskId: string) => cancelLocalTaskMock(taskId),
  prepareLocalInputImage: (image: string) => prepareLocalInputImageMock(image),
  fetchTaskSnapshot: (taskId: string) => fetchTaskSnapshotMock(taskId),
  /* workflow-model-test（真实实现）会读这个常量配超时安全阀。 */
  LOCAL_TASK_TIMEOUT_MS: 30 * 60 * 1000,
  WORKSHOP_BATCH_CONCURRENCY: 2,
}));

vi.mock("~/components/ui/use-busy-action", () => ({
  useBusyAction: () => ({
    busy: false,
    run: (fn: () => Promise<unknown>) => fn(),
  }),
}));

vi.mock("~/components/ui/use-external-action", () => ({
  useExternalAction: () => ({
    busy: false,
    runWithTarget: async (target: string, run: (t: string) => Promise<unknown>) => run(target),
  }),
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof TanStackQuery>();
  return {
    ...actual,
    useQuery: (options: { queryKey: ReadonlyArray<unknown> }) => {
      const [ns, ep, name] = options.queryKey;
      if (ns === "llm" && ep === "configGet") {
        return {
          data: configQueryFailed ? undefined : configData,
          error: configQueryFailed ? new Error("Failed to fetch") : null,
          isError: configQueryFailed,
          isFetching: false,
          isLoading: false,
          refetch: refetchSpy,
        };
      }
      if (ns === "workshop" && ep === "workflows") {
        if (workflowsQueryFailed) {
          return {
            data: undefined,
            error: new Error("timeout of 10000ms exceeded"),
            isError: true,
            isFetching: false,
            isLoading: false,
            isSuccess: false,
            refetch: refetchSpy,
          };
        }
        return workflowsQueryPending
          ? {
              data: undefined,
              isError: false,
              isLoading: true,
              isSuccess: false,
              refetch: refetchSpy,
            }
          : {
              data: workflowsData,
              isError: false,
              isLoading: false,
              isSuccess: true,
              refetch: refetchSpy,
            };
      }
      if (ns === "llm" && ep === "modeContractsGet") {
        return {
          data: contractsQueryFailed ? undefined : contractsData,
          error: contractsQueryFailed ? new Error("Failed to fetch") : null,
          isError: contractsQueryFailed,
          isFetching: false,
          isLoading: false,
          refetch: refetchSpy,
        };
      }
      if (ns === "llm" && ep === "workshopAdaptersGet") {
        return {
          data: typeof name === "string" ? adaptersByName[name] : undefined,
          error: adapterByNameQueryFailed ? new Error("Failed to fetch") : null,
          isEnabled: typeof name === "string" && name !== "",
          isError: adapterByNameQueryFailed,
          isFetching: false,
          isLoading: false,
          refetch: refetchSpy,
        };
      }
      if (ns === "llm" && ep === "workshopAdaptersAll") {
        return {
          data: adaptersAllQueryFailed ? undefined : adaptersAll,
          error: adaptersAllQueryFailed ? new Error("Failed to fetch") : null,
          isError: adaptersAllQueryFailed,
          isFetching: false,
          isLoading: false,
          refetch: refetchSpy,
        };
      }
      if (ns === "workflow" && ep === "detailFull") {
        return {
          data: detailFullState.data,
          isError: detailFullState.failed === true,
          isLoading: detailFullState.pending === true,
          isSuccess: detailFullState.pending !== true && detailFullState.failed !== true,
        };
      }
      return { data: undefined, isError: false, isLoading: false, isSuccess: false };
    },
    useMutation: () => ({ mutateAsync: mutateAsyncSpy }),
  };
});

/** 独立 QueryClient + 替掉的 useQuery / useMutation。 */
function renderModelTest() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useModelTest(), { wrapper });
}

const UPSTREAM_ROW: ApiCallDebugRow = {
  body: { model: "agnes-image", prompt: "测试提示词" },
  durationMs: null,
  endpoint: "https://a/v1/images/generations",
  excerpt: null,
  ok: true,
  phase: "image",
  status: null,
};

beforeEach(() => {
  /* 运行记录现在 localStorage 写穿（#6527）：逐例清干净，避免上一例落盘的记录被下一例 hydrate 进来。 */
  localStorage.clear();
  /* 预览有 600ms 去抖：整档走假定时器（等异步落定的合法形态之一）。 */
  vi.useFakeTimers();
  configData = {
    config: {
      extraModels: [{ baseUrl: "https://a/v1", kind: "image", name: "agnes-image" }],
    },
  };
  contractsData = { contracts: [] };
  adaptersByName = {};
  workflowsData = [];
  workflowsQueryPending = false;
  configQueryFailed = false;
  contractsQueryFailed = false;
  workflowsQueryFailed = false;
  adaptersAllQueryFailed = false;
  adapterByNameQueryFailed = false;
  refetchSpy.mockReset();
  detailFullState = {};
  /* 适配器索引给上该模型的 T2I 条目：索引已加载且模型支持默认模式，
   * 候选不会被「按模式收窄」滤空。 */
  adaptersAll = { "agnes-image": [{ mode: "T2I" }] };
  upstreamPreview = [];
  apiPreviewRequestMock.mockReset();
  apiGenerateImageMock.mockReset();
  apiSubmitVideoMock.mockReset();
  pollVideoUntilDoneMock.mockReset();
  mutateAsyncSpy.mockReset();
  buildLibraryWorkflowInputMock.mockReset();
  startLocalGenerateMock.mockReset();
  watchTaskMock.mockReset();
  cancelLocalTaskMock.mockReset();
  prepareLocalInputImageMock.mockReset();
  fetchTaskSnapshotMock.mockReset().mockResolvedValue(null);
  fileIoMock.call.mockReset();
  fileIoMock.call.mockImplementation((file: File) => {
    if (fileIoMock.actual === null) {
      throw new Error("file-io 实际实现未装载");
    }
    return fileIoMock.actual(file);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("useModelTest：生成前的请求预览（ISSUE #3995）", () => {
  it("选中模型、未点生成：requestRows 首行是本地提交行、后随实际请求行，预览请求带 kind", async () => {
    upstreamPreview = [UPSTREAM_ROW];
    apiPreviewRequestMock.mockResolvedValue(upstreamPreview);
    const { result } = renderModelTest();
    expect(result.current.candidates).toHaveLength(1);

    act(() => {
      result.current.selectModel("agnes-image");
    });
    act(() => {
      result.current.patchValue("prompt", "测试提示词");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });

    /* 预览请求与真实发送同一条路由：kind 走第二参显式分流（缺它路由 400）。 */
    expect(apiPreviewRequestMock).toHaveBeenCalledTimes(1);
    expect(apiPreviewRequestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "T2I",
        model: "agnes-image",
        prompt: "测试提示词",
      }),
      "image",
    );

    /* 面板读数：首行本地提交（relay 端点 + 统一输入），后随实际上游请求。 */
    expect(result.current.requestRows).toHaveLength(2);
    const localRow = result.current.requestRows[0];
    expect(localRow?.phase).toBe("relay");
    expect(localRow?.endpoint).toBe("/api/workshop-api/generate");
    expect(localRow?.body).toMatchObject({
      kind: "image",
      mode: "T2I",
      model: "agnes-image",
      prompt: "测试提示词",
    });
    expect(result.current.requestRows[1]).toEqual(UPSTREAM_ROW);
  });

  it("未选模型：不发预览请求，也不给预览行", async () => {
    const { result } = renderModelTest();
    act(() => {
      result.current.patchValue("prompt", "测试提示词");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(apiPreviewRequestMock).not.toHaveBeenCalled();
    expect(result.current.requestRows).toEqual([]);
  });

  it("点生成：请求行保留（本地提交），真实读数进响应区（#4080 评论 13）", async () => {
    apiGenerateImageMock.mockImplementation(
      (
        _req: unknown,
        opts?: { onDebug?: (rows: Array<ApiCallDebugRow>) => void; signal?: AbortSignal },
      ) => {
        opts?.onDebug?.([UPSTREAM_ROW]);
        return Promise.resolve("https://img.example/x.png");
      },
    );
    const { result } = renderModelTest();

    act(() => {
      result.current.selectModel("agnes-image");
    });
    act(() => {
      result.current.patchValue("prompt", "测试提示词");
    });
    await act(async () => {
      await result.current.generate();
    });

    expect(apiGenerateImageMock).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "T2I", model: "agnes-image", prompt: "测试提示词" }),
      expect.anything(),
    );
    expect(result.current.result).toEqual({ kind: "image", url: "https://img.example/x.png" });
    expect(result.current.generating).toBe(false);
    /* 请求行保留（本地提交行还在），真实读数单独进响应区（#4080 评论 13）。 */
    expect(result.current.requestRows).toHaveLength(1);
    const localRow = result.current.requestRows[0];
    expect(localRow?.phase).toBe("relay");
    expect(localRow?.endpoint).toBe("/api/workshop-api/generate");
    expect(localRow?.body).toMatchObject({ kind: "image", prompt: "测试提示词" });
    expect(result.current.responseRows).toHaveLength(1);
    expect(result.current.responseRows[0]).toEqual(UPSTREAM_ROW);
  });
  it("历史重跑固定当次参数与参考图快照，不读取后来修改的表单", async () => {
    apiGenerateImageMock.mockResolvedValue("https://img.example/x.png");
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });
    const historicalValues = { prompt: "历史提示词", image: "表单里的旧图" };
    const historicalImages = ["data:image/png;base64,history-a", "data:image/png;base64,history-b"];

    await act(async () => {
      await result.current.generate(undefined, historicalValues, historicalImages);
    });
    expect(result.current.runs[0]?.referenceImages).toEqual(historicalImages);

    act(() => {
      result.current.patchValue("prompt", "后来修改的提示词");
      result.current.patchValue("image", "data:image/png;base64,current");
    });
    const historicalRun = result.current.runs[0];
    expect(historicalRun).toBeDefined();
    await act(async () => {
      await result.current.generate(
        historicalRun?.sessionKey,
        historicalRun?.values,
        historicalRun?.referenceImages,
      );
    });

    expect(apiGenerateImageMock).toHaveBeenCalledTimes(2);
    expect(apiGenerateImageMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        image: historicalImages[0],
        images: historicalImages,
        prompt: "历史提示词",
      }),
      expect.anything(),
    );
    expect(result.current.runs[0]?.values).toEqual(historicalValues);
    expect(result.current.runs[0]?.referenceImages).toEqual(historicalImages);
  });
  it.for(["image", "video"] as const)("%s 取消后迟到成功不写结果", async (kind) => {
    configData = {
      config: {
        extraModels: [
          kind === "image"
            ? { baseUrl: "https://a/v1", kind, name: "agnes-image" }
            : { baseUrl: "https://a/v1", kind, name: "agnes-video" },
        ],
      },
    };
    adaptersAll = {
      "agnes-image": [{ mode: "T2I" }],
      "agnes-video": [{ mode: "T2V" }],
    };
    let settle!: () => void;
    const pending = new Promise<string>((resolve) => {
      settle = () => {
        resolve("https://media.example/late.png");
      };
    });
    const requestMock = kind === "image" ? apiGenerateImageMock : apiSubmitVideoMock;
    requestMock.mockReturnValue(pending);
    const { result } = renderModelTest();
    act(() => {
      result.current.setKind(kind);
      result.current.selectModel(kind === "image" ? "agnes-image" : "agnes-video");
    });
    act(() => {
      result.current.patchValue("prompt", "测试提示词");
    });

    let generation!: Promise<void>;
    act(() => {
      generation = result.current.generate();
    });
    const signal = requestMock.mock.calls[0]?.[1]?.signal;
    act(() => {
      result.current.cancelGenerate();
    });
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      settle();
      await generation;
    });

    expect(result.current.error).toBe("已取消生成");
    expect(result.current.result).toBeNull();
    expect(result.current.runs[0]).toMatchObject({ error: "已取消生成", status: "cancelled" });
  });
});

describe("useModelTest：本地模型与对话测试（ISSUE #4080）", () => {
  it("本地 Ollama 候选（extraModels 字符串条目）按 local 解析，只在对话用途出现", () => {
    configData = {
      config: {
        extraModels: ["qwen3-8b", { baseUrl: "https://a/v1", kind: "image", name: "agnes-image" }],
      },
    };
    const { result } = renderModelTest();
    /* 图片用途：本地候选不出现（Ollama 不做生图），远端按 kind 命中。 */
    expect(result.current.candidates.map((c) => c.name)).toEqual(["agnes-image"]);

    act(() => {
      result.current.setKind("chat");
    });
    /* 对话用途：本地候选进来（无模式维度、不做收窄），带 local 标记。 */
    expect(result.current.candidates).toEqual([
      { name: "qwen3-8b", kind: "chat", baseUrl: null, local: true },
    ]);
  });

  it("对话测试：点发送走 llm.chatTest，产物是回复文本，请求详情带端点与耗时", async () => {
    configData = { config: { extraModels: ["qwen3-8b"] } };
    mutateAsyncSpy.mockResolvedValue({
      reply: "pong",
      durationMs: 1234,
      endpoint: "http://127.0.0.1:11434/v1/chat/completions",
      model: "qwen3-8b",
    });
    const { result } = renderModelTest();

    act(() => {
      result.current.setKind("chat");
    });
    act(() => {
      result.current.selectModel("qwen3-8b");
    });
    act(() => {
      result.current.patchValue("prompt", "ping");
    });
    await act(async () => {
      await result.current.generate();
    });

    expect(mutateAsyncSpy).toHaveBeenCalledTimes(1);
    const [chatInput, chatOptions] = mutateAsyncSpy.mock.calls[0] ?? [];
    expect(chatInput).toMatchObject({
      name: "qwen3-8b",
      local: true,
      prompt: "ping",
      systemPrompt: "",
      temperature: 0.7,
      topP: 1,
      maxTokens: 2048,
    });
    expect(chatOptions?.signal).toBeInstanceOf(AbortSignal);
    expect(result.current.result).toEqual({ kind: "chat", text: "pong" });
    expect(result.current.runs).toHaveLength(1);
    const recorded = result.current.runs[0];
    expect(recorded?.endpoint).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(recorded?.model).toBe("qwen3-8b");
    expect(recorded?.result).toEqual({ kind: "chat", text: "pong" });
    expect(recorded?.status).toBe("succeeded");
    expect(recorded?.values.prompt).toBe("ping");
    expect(result.current.generating).toBe(false);
    /* 请求行保留（对话的本地提交预览），真实读数单独进响应区（#4080 评论 13）。 */
    expect(result.current.requestRows).toHaveLength(1);
    expect(result.current.requestRows[0]?.body).toMatchObject({
      kind: "chat",
      model: "qwen3-8b",
      prompt: "ping",
    });
    expect(result.current.responseRows).toHaveLength(1);
    const chatRow = result.current.responseRows[0];
    expect(chatRow?.endpoint).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(chatRow?.durationMs).toBe(1234);
    expect(chatRow?.excerpt).toBe("pong");
    expect(chatRow?.body).toMatchObject({ kind: "chat", model: "qwen3-8b", prompt: "ping" });
  });

  it("对话测试取消：信号传到执行层，迟到回复不回写当前格", async () => {
    configData = { config: { extraModels: ["qwen3-8b"] } };
    let settle: (() => void) | undefined;
    mutateAsyncSpy.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = () => {
            resolve({
              reply: "迟到的回复",
              durationMs: 9999,
              endpoint: "http://127.0.0.1:11434/v1/chat/completions",
              model: "qwen3-8b",
            });
          };
        }),
    );
    const { result } = renderModelTest();
    act(() => {
      result.current.setKind("chat");
    });
    act(() => {
      result.current.selectModel("qwen3-8b");
    });
    act(() => {
      result.current.patchValue("prompt", "ping");
    });

    let generation: Promise<void> | undefined;
    act(() => {
      generation = result.current.generate();
    });
    expect(result.current.generating).toBe(true);
    const signal = mutateAsyncSpy.mock.calls[0]?.[1]?.signal;
    act(() => {
      result.current.cancelGenerate();
    });
    expect(signal?.aborted).toBe(true);

    await act(async () => {
      settle?.();
      await generation;
    });
    expect(mutateAsyncSpy).toHaveBeenCalledTimes(1);
    const [chatInput, chatOptions] = mutateAsyncSpy.mock.calls[0] ?? [];
    expect(chatInput).toMatchObject({
      name: "qwen3-8b",
      local: true,
      prompt: "ping",
      systemPrompt: "",
      temperature: 0.7,
      topP: 1,
      maxTokens: 2048,
    });
    expect(chatOptions?.signal).toBeInstanceOf(AbortSignal);
    expect(result.current.error).toBe("已取消生成");
    expect(result.current.result).toBeNull();
    expect(result.current.responseRows).toEqual([]);
    expect(result.current.generating).toBe(false);
    expect(result.current.runs).toHaveLength(1);
    expect(result.current.runs[0]).toMatchObject({ error: "已取消生成", status: "cancelled" });
  });
});

/* 对话候选的「当前生效主模型」兜底（ISSUE #4823）：设置页把主模型排除在
 * extraModels 外（播种过滤 + 保存不并回），测试页此前只读 extraModels ——
 * 只设了主模型、没勾候选的单模型 Ollama 配置在对话页签永远空态，而工坊
 * 文本下拉有兜底能看到它。判据是共享纯函数（chatFallbackGroupForCurrentModel），
 * 这里锁测试页消费侧的行为：归组、发送通道与去重。 */
describe("useModelTest：对话候选的主模型兜底（ISSUE #4823）", () => {
  it("只设主模型、没勾候选的单模型 Ollama：对话页签仍能看到本地候选", () => {
    configData = {
      config: {
        model: "qwen3:14b",
        provider: "local",
        baseUrl: "http://127.0.0.1:11434/v1",
        extraModels: [],
      },
    };
    const { result } = renderModelTest();
    act(() => {
      result.current.setKind("chat");
    });
    expect(result.current.candidates).toEqual([
      { name: "qwen3:14b", kind: "chat", baseUrl: null, local: true },
    ]);
    expect(result.current.kindCandidateCount).toBe(1);
  });

  it("误存成远端的主模型（回环 + 无密钥）按生效提供方归本地组", () => {
    configData = {
      config: {
        model: "qwen3:14b",
        provider: "remote",
        baseUrl: "http://127.0.0.1:11434/v1",
        hasApiKey: false,
        extraModels: [],
      },
    };
    const { result } = renderModelTest();
    act(() => {
      result.current.setKind("chat");
    });
    expect(result.current.candidates).toEqual([
      { name: "qwen3:14b", kind: "chat", baseUrl: null, local: true },
    ]);
  });

  it("真远端主模型归远端组：候选带地址，点发送走 llm.chatTest 且 local:false", async () => {
    configData = {
      config: {
        model: "gpt-x",
        provider: "remote",
        baseUrl: "https://api.x.com/v1",
        extraModels: [],
      },
    };
    mutateAsyncSpy.mockResolvedValue({
      reply: "pong",
      durationMs: 5,
      endpoint: "https://api.x.com/v1/chat/completions",
      model: "gpt-x",
    });
    const { result } = renderModelTest();
    act(() => {
      result.current.setKind("chat");
    });
    expect(result.current.candidates).toEqual([
      { name: "gpt-x", kind: "chat", baseUrl: "https://api.x.com/v1", local: false },
    ]);
    act(() => {
      result.current.selectModel("gpt-x");
    });
    act(() => {
      result.current.patchValue("prompt", "ping");
    });
    await act(async () => {
      await result.current.generate();
    });
    expect(mutateAsyncSpy).toHaveBeenCalledTimes(1);
    const [chatInput, chatOptions] = mutateAsyncSpy.mock.calls[0] ?? [];
    expect(chatInput).toMatchObject({
      name: "gpt-x",
      local: false,
      prompt: "ping",
      systemPrompt: "",
      temperature: 0.7,
      topP: 1,
      maxTokens: 2048,
    });
    expect(chatOptions?.signal).toBeInstanceOf(AbortSignal);
    expect(result.current.result).toEqual({ kind: "chat", text: "pong" });
  });

  it("主模型已在候选清单里时不重复兜底；远端 image 用途的主模型不进对话", () => {
    configData = {
      config: {
        model: "qwen3-8b",
        provider: "local",
        extraModels: ["qwen3-8b"],
      },
    };
    const { result } = renderModelTest();
    act(() => {
      result.current.setKind("chat");
    });
    expect(result.current.candidates).toEqual([
      { name: "qwen3-8b", kind: "chat", baseUrl: null, local: true },
    ]);

    configData = {
      config: {
        model: "agnes-image",
        provider: "remote",
        baseUrl: "https://a/v1",
        extraModels: [{ name: "agnes-image", kind: "image", baseUrl: "https://a/v1" }],
      },
    };
    const rerendered = renderModelTest();
    act(() => {
      rerendered.result.current.setKind("chat");
    });
    expect(rerendered.result.current.candidates).toEqual([]);
    expect(rerendered.result.current.kindCandidateCount).toBe(0);
  });
});

/* 工作流提供的图片/视频模型（ISSUE #4080 评论 4）：工作流库条目作为「本地模型」
 * 的第二种形态进测试页，走工坊本地 ComfyUI 通道测试。 */
describe("useModelTest：工作流提供的图片/视频模型（ISSUE #4080 评论 4）", () => {
  const WF_IMAGE: WorkshopWorkflowOption = {
    id: "wf-1",
    name: "工作流·生图A",
    category: "image",
    modes: ["T2I"],
    taskType: "T2I",
    modelTags: ["workflow-image"],
    source: "disk",
    encapsulationReady: true,
  };

  it("工作流候选作为本地候选进入图片/视频用途，对话用途不出现", () => {
    workflowsData = [
      WF_IMAGE,
      {
        ...WF_IMAGE,
        id: "wf-2",
        name: "工作流·视频B",
        category: "video",
        modes: ["T2V"],
        taskType: "T2V",
      },
    ];
    configData = {
      config: {
        extraModels: ["qwen3-8b", { baseUrl: "https://a/v1", kind: "image", name: "agnes-image" }],
      },
    };
    const { result } = renderModelTest();
    /* 图片用途：远端按 kind 命中 + 工作流候选（本地）。 */
    expect(result.current.candidates.map((c) => c.name)).toEqual(["agnes-image", "工作流·生图A"]);
    const wf = result.current.candidates[1];
    expect(wf?.local).toBe(true);
    expect(wf?.workflow?.id).toBe("wf-1");
    /* 对话用途：只有 Ollama 候选，工作流不进来（工作流不做对话）。 */
    act(() => {
      result.current.setKind("chat");
    });
    expect(result.current.candidates.map((c) => c.name)).toEqual(["qwen3-8b"]);
    /* 视频用途：只有视频类工作流（远端 image 条目被 kind 过滤掉）。 */
    act(() => {
      result.current.setKind("video");
    });
    expect(result.current.candidates.map((c) => c.name)).toEqual(["工作流·视频B"]);
  });

  it("工作流候选按 modes 声明做模式收窄，选中后切到不支持的模式会清空选择", () => {
    workflowsData = [WF_IMAGE];
    const { result } = renderModelTest();
    expect(result.current.candidates).toHaveLength(2);
    act(() => {
      result.current.setMode("I2I");
    });
    /* agnes-image 没配 I2I 适配器、工作流只声明了 T2I —— 都被收窄掉。 */
    expect(result.current.candidates).toHaveLength(0);
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    act(() => {
      result.current.setMode("I2I");
    });
    /* 选中工作流后切到不支持的模式：按 modes 判支持并清掉选择。 */
    expect(result.current.selectedModel).toBe("");
  });

  it("modeTabsForKind 的页签徽标计入工作流候选", () => {
    const tabs = modeTabsForKind("image", {}, [WF_IMAGE]);
    expect(tabs.find((t) => t.mode === "T2I")?.modelCount).toBe(1);
    expect(tabs.find((t) => t.mode === "I2I")?.modelCount).toBe(0);
  });

  it("未封装工作流不进候选（#5713）：不可选中，也就到不了生成入口", () => {
    workflowsData = [{ ...WF_IMAGE, encapsulationReady: false }];
    const { result } = renderModelTest();
    /* 远端配置候选照常可用；未封装的工作流被候选过滤挡在树外。 */
    expect(result.current.candidates.map((candidate) => candidate.name)).toEqual(["agnes-image"]);
    expect(result.current.candidates.some((candidate) => candidate.workflow !== undefined)).toBe(
      false,
    );
    expect(result.current.kindCandidateCount).toBe(1);
    expect(startLocalGenerateMock).not.toHaveBeenCalled();
  });

  it("点生成走本地 ComfyUI 通道：封装 → 入队 → 观察，产物落位", async () => {
    workflowsData = [WF_IMAGE];
    buildLibraryWorkflowInputMock.mockResolvedValue({
      input: {
        workflow: "wf-1",
        prompt: "测试提示词",
        /* 尺寸等落进端口的输入随提交体逐条可见（#4080 评论 8）。 */
        workflowInputs: [{ name: "width", nodeId: "5", value: 832 }],
      },
      unmatched: [],
      mode: "T2I",
      modes: ["T2I"],
      usesFirstFrame: false,
      usesLastFrame: false,
    });
    startLocalGenerateMock.mockResolvedValue("task-abcd1234");
    watchTaskMock.mockImplementation((_taskId: string, handlers: TaskWatchHandlers) => {
      handlers.onLog?.({ t: Date.now(), level: "info", msg: "[watchTask] 已订阅 SSE" });
      handlers.onOutput?.({ kind: "image", url: "http://local/preview.png" });
      handlers.onSettled({ ok: true });
      return () => undefined;
    });
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    act(() => {
      result.current.patchValue("prompt", "测试提示词");
    });
    await act(async () => {
      await result.current.generate();
    });

    expect(buildLibraryWorkflowInputMock).toHaveBeenCalledWith(
      "wf-1",
      expect.objectContaining({ prompt: "测试提示词" }),
      "T2I",
      undefined,
    );
    expect(startLocalGenerateMock).toHaveBeenCalledTimes(1);
    expect(result.current.result).toEqual({ kind: "image", url: "http://local/preview.png" });
    expect(result.current.generating).toBe(false);
    /* 请求行（本地提交，带落点清单）与响应行（本地任务）分区（#4080 评论 13）。 */
    expect(result.current.requestRows).toHaveLength(1);
    expect(result.current.requestRows[0]?.phase).toBe("relay");
    expect(result.current.requestRows[0]?.endpoint).toBe("generate.generate（本地 ComfyUI）");
    /* 提交体带完整的落点清单（口 → 节点 → 值），尺寸等不再只见条数（#4080 评论 8）。 */
    expect(result.current.requestRows[0]?.body).toMatchObject({
      workflowInputs: [{ name: "width", nodeId: "5", value: 832 }],
    });
    expect(result.current.responseRows).toHaveLength(1);
    expect(result.current.responseRows[0]?.phase).toBe("local-task");
    expect(result.current.responseRows[0]?.excerpt).toBe("http://local/preview.png");
    /* 执行日志随 SSE log 帧进 taskLogs（#4080 评论 8）。 */
    expect(result.current.taskLogs.length).toBeGreaterThan(0);
    expect(result.current.taskLogs[0]?.msg).toContain("已订阅 SSE");
    /* 运行记录保留该次运行的日志 / 提交行 / 响应与任务 id，供「查看」整份恢复。 */
    const recorded = result.current.runs[0];
    expect(recorded?.taskId).toBe("task-abcd1234");
    expect(recorded?.taskLogs?.map((entry) => entry.msg)).toContain("[watchTask] 已订阅 SSE");
    expect(recorded?.submissionRow?.body).toMatchObject({
      workflowInputs: [{ name: "width", nodeId: "5", value: 832 }],
    });
    expect(recorded?.responseRows?.[0]?.phase).toBe("local-task");
  });

  it("seed 四态接线：表单选固定值，下发的 control_after_generate 必须是 fixed", async () => {
    /* 接线层判据（此前只有纯函数层有）：封装层会按模板把 control_after_generate
     * 原样带下来（ComfyUI 默认 randomize），用户在 seed 行选的四态必须在提交前
     * 覆盖它 —— 显示「固定值」就下发 fixed，显示与下发同一口径。 */
    workflowsData = [WF_IMAGE];
    buildLibraryWorkflowInputMock.mockResolvedValue({
      input: {
        workflow: "wf-1",
        prompt: "测试提示词",
        workflowInputs: [
          { name: "seed_i", nodeId: "30", value: 45_862_206_397_178 },
          { name: "control_after_generate", nodeId: "30", value: "randomize" },
        ],
      },
      unmatched: [],
      mode: "T2I",
      modes: ["T2I"],
      usesFirstFrame: false,
      usesLastFrame: false,
    });
    startLocalGenerateMock.mockResolvedValue("task-abcd1234");
    watchTaskMock.mockImplementation((_taskId: string, handlers: TaskWatchHandlers) => {
      handlers.onOutput?.({ kind: "image", url: "http://local/preview.png" });
      handlers.onSettled({ ok: true });
      return () => undefined;
    });
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    act(() => {
      result.current.patchValue("prompt", "测试提示词");
    });
    act(() => {
      result.current.patchValue("seed-mode", "fixed");
    });
    await act(async () => {
      await result.current.generate();
    });
    expect(result.current.requestRows[0]?.body).toMatchObject({
      workflowInputs: [
        { name: "seed_i", nodeId: "30", value: 45_862_206_397_178 },
        { name: "control_after_generate", nodeId: "30", value: "fixed" },
      ],
    });
  });

  it("工作流库「测试」直送：目标不支持当前模式时按声明摆位（树里才有那格）", async () => {
    /* 树条目按 modes 声明建：I2I 工作流只挂在「图像编辑」组下。直送补选若不看
     * 当前模式就把模型设上，页面停在默认 T2I —— 参数进来了、左栏树里却没有
     * 那一格可高亮（用户实测现场）。 */
    workflowsData = [{ ...WF_IMAGE, id: "wf-edit", modes: ["I2I"], taskType: "I2I" }];
    const { result } = renderModelTest();
    act(() => {
      result.current.applyReprintPrefill({ workflowId: "wf-edit" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.mode).toBe("I2I");
    expect(result.current.selectedModel).toBe("wf::wf-edit");
  });

  it("切模型不清参考图（对比挑选要来回切）：回来还在", async () => {
    /* 参考图跟用途 / 模式走，不随模型清空 —— 对比挑选要在几个模型间来回切，
     * 选好的参考图每次都被清掉就得重选（用户实测现场）。 */
    workflowsData = [WF_IMAGE, { ...WF_IMAGE, id: "wf-2", name: "工作流·生图B" }];
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    await act(async () => {
      await result.current.addReferenceImages([
        new File(["fake-bytes"], "ref.png", { type: "image/png" }),
      ]);
    });
    expect(result.current.referenceImages).toHaveLength(1);
    act(() => {
      result.current.selectModel("wf::wf-2");
    });
    expect(result.current.referenceImages).toHaveLength(1);
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    expect(result.current.referenceImages).toHaveLength(1);
  });

  it("打开相对路径产物：传给 openExternal 的是 origin + 路径的绝对 URL（#4750）", async () => {
    /* 本地工作流产物是 /api/generated/<task>/<file>（相对路径）；openExternal 入参是
     * z.url()，直接传会 invalid_format。openResultInBrowser 必须先补 origin。 */
    const relative = "/api/generated/task-abcd/img_0.png";
    mutateAsyncSpy.mockResolvedValue({ ok: true, detail: "" });
    const { result } = renderModelTest();
    await act(async () => {
      await result.current.openResultInBrowser(relative);
    });
    expect(mutateAsyncSpy).toHaveBeenCalledTimes(1);
    expect(mutateAsyncSpy).toHaveBeenCalledWith({
      url: new URL(relative, window.location.origin).toString(),
    });
  });

  it("打开已是绝对地址的产物：原样交给 openExternal，不改 host（#4750）", async () => {
    const absolute = "https://cdn.example.com/clip.mp4";
    mutateAsyncSpy.mockResolvedValue({ ok: true, detail: "" });
    const { result } = renderModelTest();
    await act(async () => {
      await result.current.openResultInBrowser(absolute);
    });
    expect(mutateAsyncSpy).toHaveBeenCalledWith({ url: absolute });
  });

  it("生成前的本地提交预览行带尺寸等非空表单值（#4080 评论 8）", () => {
    workflowsData = [WF_IMAGE];
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    /* selectModel 已按最常用档预置尺寸（1:1 + 1k）—— 预览行里原样可见。 */
    expect(result.current.requestRows).toHaveLength(1);
    expect(result.current.requestRows[0]?.endpoint).toBe("generate.generate（本地 ComfyUI）");
    expect(result.current.requestRows[0]?.body).toMatchObject({
      workflow: "工作流·生图A",
      mode: "T2I",
      "aspect-ratio": "1:1",
      resolution: MODEL_TEST_DEFAULT_RESOLUTION,
    });
  });

  it("工作流详情未到时不摆通用默认，到了再一次性播工作流默认（#4633 评论 2 闪烁）", () => {
    workflowsData = [WF_IMAGE];
    detailFullState = { pending: true };
    const { result, rerender } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    /* 查询进行中：表单不先摆「1:1 / 1k」，详情到达后不再跳一次（不闪）。 */
    expect(result.current.values).toEqual({});

    /* 详情到位：一次性播工作流在所选模式下的端口默认值（模式覆盖层生效）；
     * 工作流用「百万像素 + 倍数」表达尺寸时通用分辨率档清空。 */
    detailFullState = {
      data: {
        paramMap: {
          source: {
            "mode:T2I": {
              "size-aspect": "7::widget::aspect_ratio",
              "size-megapixels": "7::widget::megapixels",
              "size-multiple": "7::widget::multiple",
            },
          },
        },
        workflowIO: {
          "7::widget::aspect_ratio": {
            defaultValue: "16:9 (Widescreen)",
            direction: "input",
            kind: "widget",
            label: "aspect_ratio",
            name: "aspect_ratio",
            nodeId: "7",
            type: "COMBO",
          },
          "7::widget::megapixels": {
            defaultValue: 4,
            direction: "input",
            kind: "widget",
            label: "megapixels",
            name: "megapixels",
            nodeId: "7",
            type: "INT",
          },
          "7::widget::multiple": {
            defaultValue: 32,
            direction: "input",
            kind: "widget",
            label: "multiple",
            name: "multiple",
            nodeId: "7",
            type: "INT",
          },
        },
      },
    };
    rerender();
    expect(result.current.values).toMatchObject({
      "aspect-ratio": "16:9",
      megapixels: "4",
      multiple: "32",
      resolution: "",
    });
  });

  it("工作流详情查询失败也回落通用默认（表单不至于永远空着）（#4633 评论 2）", () => {
    workflowsData = [WF_IMAGE];
    detailFullState = { failed: true };
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    expect(result.current.values).toMatchObject({
      "aspect-ratio": "1:1",
      resolution: MODEL_TEST_DEFAULT_RESOLUTION,
    });
  });

  it("工作流候选只显示模型名；同标签不追加工作流名，无标签工作流被过滤", () => {
    workflowsData = [
      { ...WF_IMAGE, name: "image_z_image_int8_t2i", modelTags: ["z-image"] },
      { ...WF_IMAGE, id: "wf-3", name: "image_z_image_v2", modelTags: ["z-image"] },
      { ...WF_IMAGE, id: "wf-4", name: "image_no_tag", modelTags: [] },
    ];
    const { result } = renderModelTest();
    expect(result.current.candidateLabels).toEqual({
      "agnes-image": "agnes-image",
      "wf::wf-1": "z-image",
      "wf::wf-3": "z-image",
    });
    expect(
      result.current.candidates.flatMap((candidate) =>
        candidate.workflow === undefined ? [] : [candidate.workflow.id],
      ),
    ).toEqual(["wf-1", "wf-3"]);
  });

  it("切换模型保留各自已填参数（#4080 评论 19）", () => {
    workflowsData = [
      WF_IMAGE,
      { ...WF_IMAGE, id: "wf-2", name: "工作流·生图B", modelTags: ["b-image"] },
    ];
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    act(() => {
      result.current.patchValue("prompt", "甲模型的提示词");
    });
    act(() => {
      result.current.selectModel("wf::wf-2");
    });
    /* 切到 B：B 是新格，参数是该模式的默认档（提示词为空）。 */
    expect(result.current.values.prompt ?? "").toBe("");
    act(() => {
      result.current.patchValue("prompt", "乙模型的提示词");
    });
    /* 切回 A：A 已填的参数原样保留（#4080 评论 19）。 */
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    expect(result.current.values.prompt).toBe("甲模型的提示词");
    act(() => {
      result.current.selectModel("wf::wf-2");
    });
    expect(result.current.values.prompt).toBe("乙模型的提示词");
  });

  it("切走模型后，已完模型的响应读数不串格（#4080 评论 12/19）", async () => {
    workflowsData = [WF_IMAGE];
    apiGenerateImageMock.mockImplementation((_req, opts) => {
      opts?.onDebug?.([UPSTREAM_ROW]);
      return Promise.resolve("https://img.example/x.png");
    });
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });
    act(() => {
      result.current.patchValue("prompt", "测试提示词");
    });
    await act(async () => {
      await result.current.generate();
    });
    expect(result.current.responseRows).toHaveLength(1);
    /* 切到另一格：那一格没有 A 的响应读数（按格隔离）。 */
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    expect(result.current.responseRows).toEqual([]);
  });

  it("取消生成：中止本地任务并取消服务端任务（#4080 评论 12 回归）", async () => {
    workflowsData = [WF_IMAGE];
    buildLibraryWorkflowInputMock.mockResolvedValue({
      input: { workflow: "wf-1", prompt: "测试提示词", workflowInputs: [] },
      unmatched: [],
      mode: "T2I",
      modes: ["T2I"],
      usesFirstFrame: false,
      usesLastFrame: false,
    });
    startLocalGenerateMock.mockResolvedValue("task-abcd1234");
    cancelLocalTaskMock.mockResolvedValue(undefined);
    /* 任务不落定：停在等 SSE 的状态，等取消来救。 */
    watchTaskMock.mockImplementation(() => () => undefined);
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    act(() => {
      result.current.patchValue("prompt", "测试提示词");
    });
    void result.current.generate();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => {
      result.current.cancelGenerate();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.error).toBe("已取消生成");
    expect(result.current.generating).toBe(false);
    expect(cancelLocalTaskMock).toHaveBeenCalledWith("task-abcd1234");
  });

  it("不同模型可同时测试：第二格的生成不被第一格拦下（#4080 评论 12）", async () => {
    workflowsData = [
      WF_IMAGE,
      { ...WF_IMAGE, id: "wf-2", name: "工作流·生图B", modes: ["T2I"], taskType: "T2I" },
    ];
    /* 按请求的工作流 id 区分任务号：两格并发的断言才分得出彼此。 */
    buildLibraryWorkflowInputMock.mockImplementation((id: string) =>
      Promise.resolve({
        input: { workflow: id, prompt: "x", workflowInputs: [] },
        unmatched: [],
        mode: "T2I",
        modes: ["T2I"],
        usesFirstFrame: false,
        usesLastFrame: false,
      }),
    );
    startLocalGenerateMock.mockImplementation((input: unknown) =>
      Promise.resolve(isRecord(input) && input["workflow"] === "wf-1" ? "task-1" : "task-2"),
    );
    cancelLocalTaskMock.mockResolvedValue(undefined);
    /* 任务不落定：停在等 SSE 的状态。 */
    watchTaskMock.mockImplementation(() => () => undefined);
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    act(() => {
      result.current.patchValue("prompt", "x");
    });
    void result.current.generate();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(startLocalGenerateMock).toHaveBeenCalledTimes(1);
    /* 切到另一个模型再发起：不被第一格的重入闸门拦下（可同时测试）。 */
    act(() => {
      result.current.selectModel("wf::wf-2");
    });
    act(() => {
      result.current.patchValue("prompt", "y");
    });
    void result.current.generate();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(startLocalGenerateMock).toHaveBeenCalledTimes(2);
    expect(cancelLocalTaskMock).not.toHaveBeenCalled();
    /* 收尾：取消两格，让挂起的 promise 落定（不留悬挂任务）。 */
    act(() => {
      result.current.cancelGenerate("image::T2I::wf::wf-1");
      result.current.cancelGenerate("image::T2I::wf::wf-2");
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(cancelLocalTaskMock).toHaveBeenCalledWith("task-1");
    expect(cancelLocalTaskMock).toHaveBeenCalledWith("task-2");
  });
});

describe("useModelTest：JSON 输入模式（ISSUE #4769）", () => {
  it("applyJsonValues：合法载荷写回当前格表单值（认识的键才写）", () => {
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });
    let res: ReturnType<typeof result.current.applyJsonValues> | undefined;
    act(() => {
      res = result.current.applyJsonValues(
        JSON.stringify({
          mode: "T2I",
          inputs: {
            prompt: "历史那次的提示词",
            seed: "731030653625918",
            "aspect-ratio": "1:1 (Square)",
          },
        }),
      );
    });
    expect(res?.ok).toBe(true);
    /* 不用 expect.objectContaining（它返回 any，撞 no-unsafe-assignment）：
       先取 ok 侧的 values，再逐键断言。 */
    const applied = res?.ok === true ? res.values : undefined;
    expect(applied?.prompt).toBe("历史那次的提示词");
    expect(applied?.seed).toBe("731030653625918");
    expect(applied?.["aspect-ratio"]).toBe("1:1 (Square)");
    expect(result.current.values.prompt).toBe("历史那次的提示词");
    expect(result.current.values.seed).toBe("731030653625918");
  });

  it("部分丢弃：逐键列出原因，默认不写回；确认后才按已识别参数应用（#5710）", () => {
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });
    const json = JSON.stringify({
      mode: "T2I",
      inputs: {
        prompt: "已知参数保留",
        seede: "123",
        duration: "5",
        seed: 42,
        negative: "   ",
      },
    });
    let res: ReturnType<typeof result.current.applyJsonValues> | undefined;
    act(() => {
      res = result.current.applyJsonValues(json);
    });
    /* 只丢一部分：ok:false 但带着折好的候选值；逐键原因覆盖四类。 */
    expect(res?.ok).toBe(false);
    const partial = res !== undefined && !res.ok && "values" in res ? res : null;
    if (partial === null) {
      throw new Error("部分丢弃应返回带 values 的确认态");
    }
    expect(partial.issues).toEqual([
      { key: "seede", reason: "unknown" },
      { key: "duration", reason: "unsupported" },
      { key: "seed", reason: "invalid-type" },
      { key: "negative", reason: "empty" },
    ]);
    expect(partial.values.prompt).toBe("已知参数保留");
    /* 默认不写回：表单与反馈位都不动（不能静默成功）。 */
    expect(result.current.values.prompt ?? "").toBe("");
    expect(result.current.error).toBeNull();

    let confirmed: ReturnType<typeof result.current.applyJsonValues> | undefined;
    act(() => {
      confirmed = result.current.applyJsonValues(json, { allowPartial: true });
    });
    expect(confirmed?.ok).toBe(true);
    expect(result.current.values.prompt).toBe("已知参数保留");
  });

  it("applyJsonValues：非法 JSON / 缺 inputs → ok:false，错误落当前格反馈位，表单不动", () => {
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });
    act(() => {
      result.current.patchValue("prompt", "原有提示词");
    });
    for (const bad of ["不是 JSON", '{"mode":"T2I"}', '{"inputs":"不是对象"}', "[1,2]"]) {
      let res: ReturnType<typeof result.current.applyJsonValues> | undefined;
      act(() => {
        res = result.current.applyJsonValues(bad);
      });
      expect(res?.ok, `载荷 ${bad} 应被拒`).toBe(false);
      expect(result.current.error ?? "").not.toBe("");
    }
    /* 表单值未被任何一次失败污染。 */
    expect(result.current.values.prompt).toBe("原有提示词");
    expect(result.current.error).toContain("JSON");
  });

  it("generate 带覆盖值：JSON 解析出的值在同一次点击里进真实请求（不吃旧闭包）", async () => {
    apiGenerateImageMock.mockImplementation(
      (
        _req: unknown,
        opts?: { onDebug?: (rows: Array<ApiCallDebugRow>) => void; signal?: AbortSignal },
      ) => {
        opts?.onDebug?.([UPSTREAM_ROW]);
        return Promise.resolve("https://img.example/x.png");
      },
    );
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });
    /* 没先 patchValue：提示词只存在于解析结果里。解析与 generate 必须在同一个
       同步事件里完成 —— 中间一旦 act flush，React 已提交新闭包，旧缺陷会被藏住。 */
    let generation: Promise<void> | undefined;
    act(() => {
      const res = result.current.applyJsonValues(
        JSON.stringify({ mode: "T2I", inputs: { prompt: "历史那次的提示词", seed: "42" } }),
      );
      if (res.ok) {
        generation = result.current.generate(undefined, res.values);
      }
    });
    expect(generation).toBeDefined();
    await act(async () => {
      await generation;
    });
    expect(apiGenerateImageMock).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "T2I", model: "agnes-image", prompt: "历史那次的提示词" }),
      expect.anything(),
    );
    expect(result.current.result).toEqual({ kind: "image", url: "https://img.example/x.png" });
  });

  it("applyJsonValues 失败（缺提示词等必备口）不会发起生成", async () => {
    apiGenerateImageMock.mockClear();
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });
    let values: Record<string, string> = {};
    act(() => {
      const res = result.current.applyJsonValues(
        JSON.stringify({ mode: "T2I", inputs: { seed: "42" } }),
      );
      if (res.ok) {
        values = res.values;
      }
    });
    await act(async () => {
      await result.current.generate(undefined, values);
    });
    /* 契约必备口（提示词）缺失被拦，生成不发起。 */
    expect(apiGenerateImageMock).not.toHaveBeenCalled();
    expect(result.current.error).toContain("提示词");
  });
});

/* ── 历史页「重试」的带参预填（#4841）─────────────────────────────────
 * 预填是**兜底层**不是会话值：换模型不丢（重试换模型再跑是常态），用户在
 * 任意输入上动手后整份退场；模式切走（与载荷不一致）也不叠加。 */
describe("useModelTest：历史「重试」的带参预填（#4841）", () => {
  /* 与上方工作流候选用例同形的本地候选（工作流库条目，支持 T2I）。 */
  const WF_IMAGE: WorkshopWorkflowOption = {
    id: "wf-1",
    name: "工作流·生图A",
    category: "image",
    modes: ["T2I"],
    taskType: "T2I",
    modelTags: ["workflow-image"],
    source: "disk",
    encapsulationReady: true,
  };
  const REPRINT: ModelTestRetryPayload = {
    mode: "T2I",
    inputs: { prompt: "赛博朋克城市夜景", negative: "模糊", seed: "731030653625918" },
    sourceTaskId: "task-old",
    workflowId: "wf-1",
  };

  it("应用预填：按载荷切模式页签、预选同款工作流候选，表单显示预填值", () => {
    workflowsData = [WF_IMAGE];
    const { result } = renderModelTest();
    act(() => {
      result.current.applyReprintPrefill(REPRINT);
    });
    expect(result.current.mode).toBe("T2I");
    expect(result.current.selectedModel).toBe("wf::wf-1");
    expect(result.current.values.prompt).toBe("赛博朋克城市夜景");
    expect(result.current.values.negative).toBe("模糊");
    expect(result.current.reprintPrefill?.sourceTaskId).toBe("task-old");
  });

  it("工作流候选对不上号（已删除）时留给用户重挑，参数照常预填", () => {
    workflowsData = [];
    const { result } = renderModelTest();
    act(() => {
      result.current.applyReprintPrefill({ ...REPRINT, workflowId: undefined });
    });
    expect(result.current.selectedModel).toBe("");
    act(() => {
      result.current.selectModel("agnes-image");
    });
    expect(result.current.values.prompt).toBe("赛博朋克城市夜景");
    expect(result.current.values.seed).toBe("731030653625918");
  });

  it("候选清单晚于预填到达（首次进入本页的懒加载竞速）也能补上同款工作流预选", () => {
    /* 首次进入本页：懒分块 + 工作流查询竞速 —— 预填应用时清单在途。 */
    workflowsQueryPending = true;
    const { result, rerender } = renderModelTest();
    act(() => {
      result.current.applyReprintPrefill(REPRINT);
    });
    /* 预填那一刻清单还没 settle：不误判「没有这个工作流」，先不标记。 */
    expect(result.current.selectedModel).toBe("");
    expect(result.current.reprintPrefill?.sourceTaskId).toBe("task-old");
    workflowsData = [WF_IMAGE];
    workflowsQueryPending = false;
    rerender();
    /* settle 后补一次预选 —— 统一输入表单随模型选中立刻可见。 */
    expect(result.current.selectedModel).toBe("wf::wf-1");
    expect(result.current.values.prompt).toBe("赛博朋克城市夜景");
  });

  it("清单 settle 为空（工作流已删）时补选一次就收，用户清空选择不被抢回", () => {
    workflowsData = [];
    const { result, rerender } = renderModelTest();
    act(() => {
      result.current.applyReprintPrefill(REPRINT);
    });
    /* settle 为空 = 对不上号：留给用户重挑，参数照常预填。 */
    expect(result.current.selectedModel).toBe("");
    expect(result.current.values.prompt).toBe("赛博朋克城市夜景");
    /* 用户随后清空/另选，同一份载荷不再自动改选择。 */
    workflowsData = [WF_IMAGE];
    rerender();
    expect(result.current.selectedModel).toBe("");
    act(() => {
      result.current.selectModel("agnes-image");
    });
    expect(result.current.selectedModel).toBe("agnes-image");
  });

  it("用户改任意输入即接管：预填退场，换模型后不再复活", () => {
    const { result } = renderModelTest();
    act(() => {
      result.current.applyReprintPrefill({ ...REPRINT, workflowId: undefined });
    });
    act(() => {
      result.current.patchValue("prompt", "自定义提示词");
    });
    expect(result.current.reprintPrefill).toBeNull();
    expect(result.current.values.prompt).toBe("自定义提示词");
    act(() => {
      result.current.selectModel("agnes-image");
    });
    /* 新会话回落默认档，预填不再叠加。 */
    expect(result.current.values.prompt).toBeUndefined();
    expect(result.current.values.seed).toBeUndefined();
  });

  it("模式切走（与载荷模式不一致）后预填不再叠加", () => {
    const { result } = renderModelTest();
    act(() => {
      result.current.applyReprintPrefill({ ...REPRINT, workflowId: undefined });
    });
    act(() => {
      result.current.setMode("I2I");
    });
    expect(result.current.values.prompt).toBeUndefined();
  });
});

/* 左栏「生成中」标记（ISSUE #4838）：聚合函数是纯派生（第①层），直接判
 * 三处读数的形状；接线由下面的 hook 用例判。 */
describe("summarizeGeneratingSessions：生成中索引（ISSUE #4838）", () => {
  it("聚合各格生成中状态：模型集合 / 用途去重计数 / 模式计数；坏键与已结束的格跳过", () => {
    const index = summarizeGeneratingSessions({
      "image::T2I::wf::1": { generating: true },
      /* 同一模型在另一模式各开一格：模式各计一次，用途按模型去重不重复计。 */
      "image::I2I::wf::1": { generating: true },
      "image::T2I::agnes-image": { generating: true },
      "video::T2V::wf::2": { generating: true },
      "image::T2I::idle-model": { generating: false },
      "broken-key": { generating: true },
    });
    expect(index.models).toEqual(new Set(["wf::1", "agnes-image", "wf::2"]));
    expect(index.byKind).toEqual({ image: 2, video: 1, chat: 0 });
    expect(index.byMode).toEqual({
      "image::T2I": 2,
      "image::I2I": 1,
      "video::T2V": 1,
    });
  });

  it("空会话：三处读数归零", () => {
    const index = summarizeGeneratingSessions({});
    expect(index.models.size).toBe(0);
    expect(index.byKind).toEqual({ image: 0, video: 0, chat: 0 });
    expect(index.byMode).toEqual({});
  });
});

describe("useModelTest：生成中读数接线（ISSUE #4838）", () => {
  it("点生成后模型进 generatingModels / byKind / byMode，结束后归零", async () => {
    configData = { config: { extraModels: ["qwen3-8b"] } };
    /* 挂起的 mutation = 生成一直进行中：挂起期间读数就要可见。 */
    let resolveChat: (value: unknown) => void = () => undefined;
    mutateAsyncSpy.mockReturnValue(
      new Promise((resolve) => {
        resolveChat = resolve;
      }),
    );
    const { result } = renderModelTest();
    act(() => {
      result.current.setKind("chat");
    });
    act(() => {
      result.current.selectModel("qwen3-8b");
    });
    act(() => {
      result.current.patchValue("prompt", "ping");
    });
    act(() => {
      void result.current.generate();
    });
    expect(result.current.generating).toBe(true);
    expect(result.current.generatingModels.has("qwen3-8b")).toBe(true);
    expect(result.current.generatingByKind).toEqual({ image: 0, video: 0, chat: 1 });
    expect(result.current.generatingByMode["chat::"]).toBe(1);

    /* 生成落定：读数归零（模型从集合里摘掉）。resolve 后把 generate 的
       续体（finally 落 generating=false）微任务排干再断言 —— 本档在假定时器
       下跑，用 advanceTimersByTimeAsync 清队列（不用 setTimeout / 循环 await）。 */
    await act(async () => {
      resolveChat({ reply: "pong", durationMs: 1, endpoint: "http://x", model: "qwen3-8b" });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.generating).toBe(false);
    expect(result.current.generatingModels.has("qwen3-8b")).toBe(false);
    expect(result.current.generatingByKind.chat).toBe(0);
    /* 视图侧按「缺键 = 0」消费（`?? 0`）：全格结束后键整个不在，同口径判。 */
    expect(result.current.generatingByMode["chat::"] ?? 0).toBe(0);
  });
});

describe("运行记录「按此参数重跑」（#5715）", () => {
  it("恢复用途 / 模式 / 模型 / 参数与参考图到表单，不发起上游调用", () => {
    const { result } = renderModelTest();
    const run: ModelTestRun = {
      chatParameters: { maxTokens: 512, systemPrompt: "旧系统提示", temperature: 0.2, topP: 0.9 },
      durationMs: 1200,
      error: null,
      id: "run-1",
      kind: "image",
      mode: "T2I",
      model: "agnes-image",
      referenceImages: ["data:image/png;base64,older"],
      result: { kind: "image", url: "https://img.example/old.png" },
      sessionKey: "image::T2I::agnes-image",
      startedAt: 1,
      status: "succeeded",
      values: { prompt: "历史提示词", seed: "42" },
    };

    act(() => {
      result.current.restoreRun(run);
    });

    expect(result.current.kind).toBe("image");
    expect(result.current.mode).toBe("T2I");
    expect(result.current.selectedModel).toBe("agnes-image");
    expect(result.current.values.prompt).toBe("历史提示词");
    expect(result.current.values.seed).toBe("42");
    /* 对话参数也属于「这次运行的参数」，随记录恢复。 */
    expect(result.current.chatParameters.temperature).toBe(0.2);
    expect(result.current.chatParameters.systemPrompt).toBe("旧系统提示");
    /* 参考图快照随重跑一并恢复；提示里说清「确认后点生成」。 */
    expect(result.current.referenceImages).toEqual(["data:image/png;base64,older"]);
    expect(result.current.notice?.text).toContain("参数已恢复");
    expect(result.current.notice?.text).toContain("参考图");
    expect(result.current.notice?.text).toContain("生成");
    /* 零上游调用：恢复不是重跑。 */
    expect(apiGenerateImageMock).not.toHaveBeenCalled();
    expect(startLocalGenerateMock).not.toHaveBeenCalled();

    /* 快照为空时清空当前参考图组（不残留别的作品图）。 */
    act(() => {
      result.current.restoreRun({ ...run, referenceImages: [] });
    });
    expect(result.current.referenceImages).toEqual([]);
  });
});

describe("运行记录「查看该次运行」恢复日志与请求响应", () => {
  const responseRow: ApiCallDebugRow = {
    body: { model: "agnes-image", prompt: "历史提示词" },
    durationMs: 321,
    endpoint: "https://a/v1/images/generations",
    excerpt: "https://img.example/history.png",
    ok: true,
    phase: "image",
    status: 200,
  };

  it("viewRun 恢复执行日志、实际请求行、响应读数与任务入口", () => {
    const run: ModelTestRun = {
      durationMs: 500,
      error: null,
      id: "run-view",
      kind: "image",
      mode: "T2I",
      model: "agnes-image",
      previewRows: [UPSTREAM_ROW],
      referenceImages: ["data:image/png;base64,history"],
      responseRows: [responseRow],
      result: { kind: "image", url: "https://img.example/history.png" },
      sessionKey: "image::T2I::agnes-image",
      startedAt: 1,
      status: "succeeded",
      taskId: "task-history",
      taskLogs: [{ t: 10, level: "info", msg: "历史执行日志" }],
      values: { prompt: "历史提示词" },
    };
    const { result } = renderModelTest();

    act(() => {
      result.current.viewRun(run);
    });

    expect(result.current.kind).toBe("image");
    expect(result.current.mode).toBe("T2I");
    expect(result.current.selectedModel).toBe("agnes-image");
    expect(result.current.taskId).toBe("task-history");
    expect(result.current.taskLogs).toEqual(run.taskLogs);
    expect(result.current.responseRows).toEqual([responseRow]);
    expect(result.current.requestRows).toHaveLength(2);
    expect(result.current.requestRows[1]).toEqual(UPSTREAM_ROW);
    expect(result.current.notice?.text).toContain("日志与请求/响应");
    expect(apiGenerateImageMock).not.toHaveBeenCalled();
  });

  it("工作流运行恢复提交行（workflowInputs），不被本地预览行替代", () => {
    workflowsData = [
      {
        category: "image",
        encapsulationReady: true,
        id: "wf-1",
        modelTags: ["workflow-image"],
        modes: ["T2I"],
        name: "工作流·生图A",
        source: "disk",
        taskType: "T2I",
      },
    ];
    const submissionRow: ApiCallDebugRow = {
      body: {
        kind: "image",
        workflow: "wf-1",
        workflowInputs: [{ name: "width", nodeId: "5", value: 832 }],
      },
      durationMs: null,
      endpoint: "generate.generate（本地 ComfyUI）",
      excerpt: null,
      ok: true,
      phase: "relay",
      status: null,
    };
    const run: ModelTestRun = {
      durationMs: 800,
      error: null,
      id: "run-wf",
      kind: "image",
      mode: "T2I",
      model: "wf::wf-1",
      previewRows: [],
      referenceImages: [],
      responseRows: [responseRow],
      result: { kind: "image", url: "https://img.example/history.png" },
      sessionKey: "image::T2I::wf::wf-1",
      startedAt: 1,
      status: "succeeded",
      submissionRow,
      taskId: "task-wf",
      taskLogs: [{ t: 20, level: "info", msg: "工作流执行日志" }],
      values: { prompt: "历史提示词" },
    };
    const { result } = renderModelTest();

    act(() => {
      result.current.viewRun(run);
    });

    expect(result.current.requestRows).toEqual([submissionRow]);
    expect(result.current.taskId).toBe("task-wf");
    expect(result.current.taskLogs).toEqual(run.taskLogs);
    expect(startLocalGenerateMock).not.toHaveBeenCalled();
  });

  it("旧记录没有日志 / 请求响应字段时按空恢复，不残留当前会话现场", () => {
    const { result } = renderModelTest();
    act(() => {
      result.current.viewRun({
        durationMs: 500,
        error: null,
        id: "run-new",
        kind: "image",
        mode: "T2I",
        model: "agnes-image",
        previewRows: [UPSTREAM_ROW],
        referenceImages: [],
        responseRows: [responseRow],
        result: { kind: "image", url: "https://img.example/history.png" },
        sessionKey: "image::T2I::agnes-image",
        startedAt: 10,
        status: "succeeded",
        taskId: "task-history",
        taskLogs: [{ t: 10, level: "info", msg: "历史执行日志" }],
        values: { prompt: "历史提示词" },
      });
    });
    expect(result.current.taskLogs).toHaveLength(1);
    expect(result.current.responseRows).toHaveLength(1);

    act(() => {
      result.current.viewRun({
        durationMs: 100,
        error: null,
        id: "run-old",
        kind: "image",
        mode: "T2I",
        model: "agnes-image",
        referenceImages: [],
        result: { kind: "image", url: "https://img.example/old.png" },
        sessionKey: "image::T2I::agnes-image",
        startedAt: 1,
        status: "succeeded",
        values: { prompt: "旧提示词" },
      });
    });
    expect(result.current.taskLogs).toEqual([]);
    expect(result.current.responseRows).toEqual([]);
    expect(result.current.taskId).toBeNull();
  });

  it("生成记录保存该次运行的实际请求预览行与响应读数", async () => {
    upstreamPreview = [UPSTREAM_ROW];
    apiPreviewRequestMock.mockResolvedValue(upstreamPreview);
    apiGenerateImageMock.mockImplementation((_req, opts) => {
      opts?.onDebug?.([responseRow]);
      return Promise.resolve("https://img.example/x.png");
    });
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });
    act(() => {
      result.current.patchValue("prompt", "测试提示词");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await act(async () => {
      await result.current.generate();
    });

    expect(result.current.runs[0]?.previewRows).toEqual([UPSTREAM_ROW]);
    expect(result.current.runs[0]?.responseRows).toEqual([responseRow]);
  });
});

describe("候选目录取数失败（#5709）", () => {
  it("configGet 失败：给出可读错误读数，候选为空不冒充「可用」", () => {
    configQueryFailed = true;
    const { result } = renderModelTest();

    expect(result.current.catalogErrors.config).toContain("模型配置读取失败");
    /* 工作流清单本身成功、只是没有候选：不该被记成部分失败。 */
    expect(result.current.catalogErrors.workflows).toBeNull();
    expect(result.current.candidates).toEqual([]);
  });

  it("工作流清单失败但配置候选可用：保留候选并标记部分失败", () => {
    workflowsQueryFailed = true;
    const { result } = renderModelTest();

    expect(result.current.catalogErrors.workflows).toContain("本地工作流清单未加载");
    /* 配置那份还在：远端候选照常可用，不被「工作流失败」一起清空。 */
    expect(result.current.candidates.map((c) => c.name)).toEqual(["agnes-image"]);
  });

  it("契约查询失败：错误读数进 catalogErrors，候选目录不受影响", () => {
    contractsQueryFailed = true;
    const { result } = renderModelTest();

    expect(result.current.catalogErrors.contracts).toContain("模式契约读取失败");
    expect(result.current.candidates.map((c) => c.name)).toEqual(["agnes-image"]);
  });

  it("retryCatalog 重取候选与适配器查询，且保留当前选中模型（不重置表单）", () => {
    workflowsQueryFailed = true;
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });

    act(() => {
      result.current.retryCatalog();
    });

    /* configGet / modeContractsGet / workflows / 全量适配器索引 / 选中模型适配器各拉一次。 */
    expect(refetchSpy).toHaveBeenCalledTimes(5);
    expect(result.current.selectedModel).toBe("agnes-image");
  });

  it("适配器索引读取失败：错误读数进 catalogErrors，未就绪时不放行远端候选", () => {
    adaptersAllQueryFailed = true;
    const { result } = renderModelTest();

    expect(result.current.catalogErrors.adapters).toContain("模型适配器索引读取失败");
    expect(result.current.catalogErrors.adapters).toContain("模式过滤可能不准确");
    expect(result.current.candidates).toEqual([]);
  });

  it("选中模型的适配器读取失败：同样进 catalogErrors 并纳入重试", () => {
    adapterByNameQueryFailed = true;
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });

    expect(result.current.catalogErrors.adapters).toContain("模型适配器索引读取失败");
    act(() => {
      result.current.retryCatalog();
    });
    expect(refetchSpy).toHaveBeenCalledTimes(5);
  });
});

/* 工作流原生 IO 输入：直接按 workflowIO 表单值组装 payload，
 * 不走模式契约 / 适配器映射。 */
describe("useModelTest：工作流原生 IO", () => {
  const WF_IMAGE: WorkshopWorkflowOption = {
    category: "image",
    encapsulationReady: true,
    id: "wf-1",
    modelTags: ["workflow-image"],
    modes: ["T2I"],
    name: "工作流·生图A",
    source: "disk",
    taskType: "T2I",
  };
  const WF_NATIVE_IO = {
    "3::widget::prompt": {
      defaultValue: "工作流默认提示词",
      direction: "input",
      kind: "widget",
      label: "提示词",
      name: "prompt",
      nodeId: "3",
      type: "STRING",
    },
    "3::widget::steps": {
      defaultValue: 20,
      direction: "input",
      kind: "widget",
      label: "步数",
      name: "steps",
      nodeId: "3",
      required: true,
      type: "INT",
    },
    "3::widget::seed": {
      defaultValue: 42,
      direction: "input",
      kind: "widget",
      label: "种子",
      name: "seed",
      nodeId: "3",
      seedMode: "fixed",
      type: "INT",
    },
    "9::output::image": {
      direction: "output",
      kind: "output",
      label: "图像",
      name: "image",
      nodeId: "9",
      type: "IMAGE",
    },
  };

  function seedNativeDetail() {
    detailFullState = { data: { paramMap: {}, workflowIO: WF_NATIVE_IO } };
  }

  it("选中工作流且详情到位：播种原生 IO 默认值与 seed 四态，输入方式可切 native", () => {
    workflowsData = [WF_IMAGE];
    seedNativeDetail();
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    expect(result.current.workflowIO).not.toBeNull();
    expect(result.current.nativeValues).toMatchObject({
      "3::widget::prompt": "工作流默认提示词",
      "3::widget::seed": 42,
      "3::widget::steps": 20,
    });
    expect(result.current.nativeSeedModes).toEqual({ "3::widget::seed": "fixed" });
    act(() => {
      result.current.setInputMode("native");
    });
    expect(result.current.inputMode).toBe("native");
  });

  it("原生 IO 点生成：直接按 workflowIO 组装 workflowInputs，不经封装映射", async () => {
    workflowsData = [WF_IMAGE];
    seedNativeDetail();
    startLocalGenerateMock.mockResolvedValue("task-native01");
    watchTaskMock.mockImplementation((_taskId: string, handlers: TaskWatchHandlers) => {
      handlers.onLog?.({ t: Date.now(), level: "info", msg: "[watchTask] 原生 IO" });
      handlers.onOutput?.({ kind: "image", url: "http://local/native.png" });
      handlers.onSettled({ ok: true });
      return () => undefined;
    });
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    act(() => {
      result.current.setInputMode("native");
      result.current.setNativeValues({
        "3::widget::prompt": "原生提示词",
        "3::widget::seed": 42,
        "3::widget::steps": 30,
      });
      result.current.setNativeSeedMode("3::widget::seed", "random");
    });
    await act(async () => {
      await result.current.generate();
    });

    expect(buildLibraryWorkflowInputMock).not.toHaveBeenCalled();
    expect(startLocalGenerateMock).toHaveBeenCalledTimes(1);
    expect(startLocalGenerateMock.mock.calls[0]?.[0]).toEqual({
      workflow: "wf-1",
      workflowInputs: [
        { name: "prompt", nodeId: "3", value: "原生提示词" },
        { name: "steps", nodeId: "3", value: 30 },
        { name: "seed", nodeId: "3", value: 42 },
        { name: "control_after_generate", nodeId: "3", value: "randomize" },
      ],
    });
    expect(result.current.result).toEqual({ kind: "image", url: "http://local/native.png" });
    expect(result.current.runs[0]?.inputMode).toBe("native");
    expect(result.current.runs[0]?.nativeValues).toMatchObject({ "3::widget::steps": 30 });
  });

  it("原生 IO 缺必填参数：本地拦下并点名，不发起任务", async () => {
    workflowsData = [WF_IMAGE];
    seedNativeDetail();
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    act(() => {
      result.current.setInputMode("native");
      result.current.setNativeValues({
        "3::widget::prompt": "p",
        "3::widget::steps": undefined,
      });
    });
    await act(async () => {
      await result.current.generate();
    });
    expect(startLocalGenerateMock).not.toHaveBeenCalled();
    expect(result.current.error).toContain("请填写必备输入：步数");
  });

  it("原生 IO 详情未到：点生成给出可读错误而非落回统一输入校验", async () => {
    workflowsData = [WF_IMAGE];
    detailFullState = { pending: true };
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("wf::wf-1");
    });
    act(() => {
      result.current.setInputMode("native");
    });
    await act(async () => {
      await result.current.generate();
    });
    expect(startLocalGenerateMock).not.toHaveBeenCalled();
    expect(result.current.error).toContain("工作流原生 IO 尚未加载完成");
  });
});

describe("useModelTest：多模型多格隔离与运行态一致性", () => {
  function seedTwoModels() {
    configData = {
      config: {
        extraModels: [
          { baseUrl: "https://a/v1", kind: "image", name: "agnes-a" },
          { baseUrl: "https://b/v1", kind: "image", name: "agnes-b" },
        ],
      },
    };
    adaptersAll = { "agnes-a": [{ mode: "T2I" }], "agnes-b": [{ mode: "T2I" }] };
  }

  it("并排对比按 sessionKey 指定的模型生成，不串用当前选中格", async () => {
    seedTwoModels();
    apiPreviewRequestMock.mockResolvedValue([]);
    apiGenerateImageMock.mockResolvedValue("https://b.example/out.png");
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-a");
    });
    act(() => {
      result.current.patchValue("prompt", "当前格提示词");
    });
    await act(async () => {
      await result.current.generate("image::T2I::agnes-b", { prompt: "对比格提示词" });
    });

    expect(apiGenerateImageMock).toHaveBeenCalledTimes(1);
    expect(apiGenerateImageMock.mock.calls[0]?.[0]).toMatchObject({
      model: "agnes-b",
      prompt: "对比格提示词",
    });
    expect(result.current.runs[0]?.model).toBe("agnes-b");
    expect(result.current.runs[0]?.sessionKey).toBe("image::T2I::agnes-b");
  });

  it("输入方式与 JSON 文本按会话格各自保存，切格互不覆盖", () => {
    seedTwoModels();
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-a");
    });
    act(() => {
      result.current.setInputMode("json");
      result.current.setJsonText('{"inputs":{"prompt":"A"}}');
    });
    expect(result.current.inputMode).toBe("json");
    expect(result.current.jsonText).toBe('{"inputs":{"prompt":"A"}}');

    act(() => {
      result.current.selectModel("agnes-b");
    });
    expect(result.current.sessionKey).toBe("image::T2I::agnes-b");
    expect(result.current.inputMode).toBe("unified");
    expect(result.current.jsonText).toBe("");
    act(() => {
      result.current.setJsonText('{"inputs":{"prompt":"B"}}');
    });

    act(() => {
      result.current.selectModel("agnes-a");
    });
    expect(result.current.inputMode).toBe("json");
    expect(result.current.jsonText).toBe('{"inputs":{"prompt":"A"}}');
  });

  it("图片用途下直送视频工作流：按目标声明切到视频用途与模式并预选候选", () => {
    workflowsData = [
      {
        category: "video",
        encapsulationReady: true,
        id: "wf-video",
        modelTags: ["H3"],
        modes: ["T2V"],
        name: "视频生成",
        source: "disk",
        taskType: "T2V",
      },
    ];
    const { result, rerender } = renderModelTest();
    act(() => {
      result.current.applyReprintPrefill({
        inputs: { prompt: "视频提示词" },
        mode: "T2V",
        workflowId: "wf-video",
      });
    });
    act(() => {
      rerender();
    });
    expect(result.current.kind).toBe("video");
    expect(result.current.mode).toBe("T2V");
    expect(result.current.selectedModel).toBe("wf::wf-video");
  });

  it("异步读图完成后合并最新表单值，不覆盖等待期间的用户修改", async () => {
    let resolveRead: (value: string) => void = () => undefined;
    fileIoMock.call.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRead = resolve;
        }),
    );
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });
    act(() => {
      result.current.patchValue("prompt", "读图前");
    });
    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current.setInputFromFile(
        "image",
        new File(["fake"], "ref.png", { type: "image/png" }),
      );
    });
    act(() => {
      result.current.patchValue("prompt", "读图期间的新值");
    });
    await act(async () => {
      resolveRead("data:image/png;base64,ref");
      await pending;
    });
    expect(result.current.values.prompt).toBe("读图期间的新值");
    expect(result.current.values.image).toBe("data:image/png;base64,ref");
  });

  it("viewRun 载入历史时不改写当前格的生成中状态", async () => {
    configData = { config: { extraModels: ["qwen3-8b"] } };
    let resolveChat: (value: unknown) => void = () => undefined;
    mutateAsyncSpy.mockReturnValue(
      new Promise((resolve) => {
        resolveChat = resolve;
      }),
    );
    const { result } = renderModelTest();
    act(() => {
      result.current.setKind("chat");
    });
    act(() => {
      result.current.selectModel("qwen3-8b");
    });
    act(() => {
      result.current.patchValue("prompt", "ping");
    });
    act(() => {
      void result.current.generate();
    });
    expect(result.current.generating).toBe(true);
    const since = result.current.generatingSince;
    expect(since).not.toBeNull();

    act(() => {
      result.current.viewRun({
        durationMs: 200,
        error: null,
        id: "run-history",
        kind: "chat",
        mode: "",
        model: "qwen3-8b",
        referenceImages: [],
        result: { kind: "chat", text: "历史回复" },
        sessionKey: "chat::::qwen3-8b",
        startedAt: 1,
        status: "succeeded",
        values: { prompt: "历史提示词" },
      });
    });
    expect(result.current.generating).toBe(true);
    expect(result.current.generatingSince).toBe(since);

    await act(async () => {
      resolveChat({ text: "新回复" });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.generating).toBe(false);
  });

  it("restoreRun 清理当前格旧结果与日志，只恢复目标参数", () => {
    const { result } = renderModelTest();
    act(() => {
      result.current.viewRun({
        durationMs: 500,
        error: "旧错误",
        id: "run-old",
        kind: "image",
        mode: "T2I",
        model: "agnes-image",
        previewRows: [UPSTREAM_ROW],
        referenceImages: [],
        responseRows: [UPSTREAM_ROW],
        result: { kind: "image", url: "https://img.example/old.png" },
        sessionKey: "image::T2I::agnes-image",
        startedAt: 10,
        status: "succeeded",
        taskId: "task-old",
        taskLogs: [{ t: 10, level: "info", msg: "旧日志" }],
        values: { prompt: "旧提示词" },
      });
    });
    expect(result.current.result).not.toBeNull();

    act(() => {
      result.current.restoreRun({
        durationMs: 100,
        error: null,
        id: "run-restore",
        kind: "image",
        mode: "T2I",
        model: "agnes-image",
        referenceImages: [],
        result: null,
        sessionKey: "image::T2I::agnes-image",
        startedAt: 20,
        status: "failed",
        values: { prompt: "恢复提示词", negative: "恢复负向" },
      });
    });
    expect(result.current.result).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.taskId).toBeNull();
    expect(result.current.taskLogs).toEqual([]);
    expect(result.current.responseRows).toEqual([]);
    expect(result.current.values.prompt).toBe("恢复提示词");
  });
});

describe("useModelTest：预览请求失败回写与竞态守卫", () => {
  function seedTwoModels() {
    configData = {
      config: {
        extraModels: [
          { baseUrl: "https://a/v1", kind: "image", name: "agnes-a" },
          { baseUrl: "https://b/v1", kind: "image", name: "agnes-b" },
        ],
      },
    };
    adaptersAll = { "agnes-a": [{ mode: "T2I" }], "agnes-b": [{ mode: "T2I" }] };
  }

  it("A 格预览请求失败只写回 A 格反馈位，不污染当前选中的 B 格", async () => {
    seedTwoModels();
    let rejectA: (reason?: unknown) => void = () => undefined;
    apiPreviewRequestMock.mockImplementationOnce(
      () =>
        new Promise<Array<ApiCallDebugRow>>((_resolve, reject) => {
          rejectA = reject;
        }),
    );
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-a");
    });
    act(() => {
      result.current.patchValue("prompt", "A 提示词");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(apiPreviewRequestMock).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.selectModel("agnes-b");
    });
    await act(async () => {
      rejectA(new Error("boom"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.sessionKey).toBe("image::T2I::agnes-b");
    expect(result.current.notice).toBeNull();
    const noticeA = result.current.sessions["image::T2I::agnes-a"]?.notice;
    expect(noticeA?.kind).toBe("err");
    expect(noticeA?.text.length).toBeGreaterThan(0);
  });

  it("旧一轮预览请求迟到的失败不覆盖新一轮读数", async () => {
    let rejectFirst: (reason?: unknown) => void = () => undefined;
    let resolveSecond: (value: Array<ApiCallDebugRow>) => void = () => undefined;
    apiPreviewRequestMock
      .mockImplementationOnce(
        () =>
          new Promise<Array<ApiCallDebugRow>>((_resolve, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<Array<ApiCallDebugRow>>((resolve) => {
            resolveSecond = resolve;
          }),
      );
    const { result } = renderModelTest();
    act(() => {
      result.current.selectModel("agnes-image");
    });
    act(() => {
      result.current.patchValue("prompt", "第一轮");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    act(() => {
      result.current.patchValue("prompt", "第二轮");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(apiPreviewRequestMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      rejectFirst(new Error("old failure"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.notice).toBeNull();

    await act(async () => {
      resolveSecond([UPSTREAM_ROW]);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.notice).toBeNull();
    expect(result.current.requestRows).toHaveLength(2);
    expect(result.current.requestRows[1]).toEqual(UPSTREAM_ROW);
  });
});
