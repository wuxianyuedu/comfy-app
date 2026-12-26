/**
 * FR-AL-04 资产快照预填 → 测试模型生成参数：资产详情「用此参数生成 / 换种子再出一张」
 * 的预填载荷进统一输入后，点生成本地封装拿到的参数等于快照（换种子只替换 seed）。
 * 从 use-model-test.test.ts 分出，避免该文件超过行数棘轮。
 */
// 「测试模型能力」逻辑层行为：生成前（未点生成）请求详情面板
// 就要能同时看到「本地提交」与「实际请求」两部分 —— 此前预览请求缺 `kind`、
// 被中继路由按 400 拒掉，预览读数从未到达界面（`kind` 本身的补法已落地）。本文件锁：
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
import type { ModelTestRetryPayload } from "~/components/studio/history/model-test-retry-payload";
import type { TaskWatchHandlers, WorkshopWorkflowOption } from "~/lib/workshop/generation-client";

import { useModelTest } from "./use-model-test";

/* 测试态（声明在 vi.mock 之前：工厂闭包在调用时才读它们）。 */
let configData: unknown;
let contractsData: unknown;
let adaptersByName: Record<string, unknown>;
let adaptersAll: unknown;

const apiPreviewRequestMock =
  vi.fn<
    (body: Record<string, unknown>, kind: "image" | "video") => Promise<Array<ApiCallDebugRow>>
  >();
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
/** tRPC mutation 的统一替身：对话测试与外链打开都走它，按需给返回值。 */
const mutateAsyncSpy =
  vi.fn<(input: unknown, opts?: { signal?: AbortSignal }) => Promise<unknown>>();

/* 工作流候选的测试态：fetchWorkshopWorkflows 的读数走 useQuery
 * 替身的 workshop 分支；本地通道的四个执行者各自给替身。 */
let workflowsData: Array<Record<string, unknown>>;
/** 工作流清单查询是否在途。 */
let workflowsQueryPending: boolean;
/** 候选三份来源的失败开关：打开后对应查询回 isError + 人话错误。 */
let configQueryFailed: boolean;
let contractsQueryFailed: boolean;
let workflowsQueryFailed: boolean;
/** 重试入口的替身：三份查询各自 refetch 都记在这里。 */
const refetchSpy = vi.fn(() => Promise.resolve({ data: undefined }));
/** detailFull 替身读数：缺省 = 已成功且无数据（组件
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
/* 运行记录回读「实际使用的 seed」：默认无 seed（回落输入值），用例可按需置。 */
const fetchTaskSnapshotMock = vi.fn<(taskId: string) => Promise<{ seed?: string } | null>>();

vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    llm: {
      configGet: { queryOptions: () => ({ queryKey: ["llm", "configGet"] }) },
      /* 对话候选读供应商名做二级分组；替身返回空清单，候选不分组。 */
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
          ? { data: undefined, isError: false, isLoading: true, isSuccess: false }
          : { data: workflowsData, isError: false, isLoading: false, isSuccess: true };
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
          isLoading: false,
        };
      }
      if (ns === "llm" && ep === "workshopAdaptersAll") {
        return { data: adaptersAll, isLoading: false };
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

beforeEach(() => {
  /* 运行记录现在 localStorage 写穿：逐例清干净，避免上一例落盘的记录被下一例 hydrate 进来。 */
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
  refetchSpy.mockReset();
  detailFullState = {};
  /* 适配器索引给上该模型的 T2I 条目：索引已加载且模型支持默认模式，
   * 候选不会被「按模式收窄」滤空。 */
  adaptersAll = { "agnes-image": [{ mode: "T2I" }] };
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
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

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

describe("useModelTest：资产快照预填（FR-AL-04）", () => {
  it("资产快照预填 → 点生成时交给封装的新任务参数等于快照（换种子只改 seed）", async () => {
    workflowsData = [WF_IMAGE];
    buildLibraryWorkflowInputMock.mockResolvedValue({
      input: { workflow: "wf-1" },
      unmatched: [],
      mode: "T2I",
      modes: ["T2I"],
      usesFirstFrame: false,
      usesLastFrame: false,
    });
    startLocalGenerateMock.mockResolvedValue("task-asset-1");
    watchTaskMock.mockImplementation((_taskId: string, handlers: TaskWatchHandlers) => {
      handlers.onOutput?.({ kind: "image", url: "http://local/asset.png" });
      handlers.onSettled({ ok: true });
      return () => undefined;
    });
    const assetPayload: ModelTestRetryPayload = {
      inputs: {
        "aspect-ratio": "16:9",
        negative: "模糊",
        prompt: "赛博朋克城市夜景",
        seed: "731030653625918",
      },
      mode: "T2I",
      sourceAssetId: "asset-1",
      sourceAssetName: "雨夜街景.png",
      warnings: ["以下设置本次未生效：种子"],
      workflowId: "wf-1",
    };
    const { result } = renderModelTest();
    act(() => {
      result.current.applyReprintPrefill(assetPayload);
    });
    expect(result.current.selectedModel).toBe("wf::wf-1");
    expect(result.current.values).toMatchObject({
      "aspect-ratio": "16:9",
      negative: "模糊",
      prompt: "赛博朋克城市夜景",
      seed: "731030653625918",
    });
    await act(async () => {
      await result.current.generate();
    });
    expect(buildLibraryWorkflowInputMock).toHaveBeenCalledWith(
      "wf-1",
      expect.objectContaining({
        negativePrompt: "模糊",
        prompt: "赛博朋克城市夜景",
        seed: 731_030_653_625_918,
        size: { clarity: "1k", multiple: 64, ratio: "16:9 横屏" },
      }),
      "T2I",
      undefined,
    );
    expect(startLocalGenerateMock).toHaveBeenCalledTimes(1);

    const nextSeedPayload: ModelTestRetryPayload = {
      ...assetPayload,
      inputs: { ...assetPayload.inputs, seed: "731030653625919" },
    };
    act(() => {
      result.current.applyReprintPrefill(nextSeedPayload);
    });
    await act(async () => {
      await result.current.generate();
    });
    expect(buildLibraryWorkflowInputMock).toHaveBeenLastCalledWith(
      "wf-1",
      expect.objectContaining({
        negativePrompt: "模糊",
        prompt: "赛博朋克城市夜景",
        seed: 731_030_653_625_919,
        size: { clarity: "1k", multiple: 64, ratio: "16:9 横屏" },
      }),
      "T2I",
      undefined,
    );
  });
});
