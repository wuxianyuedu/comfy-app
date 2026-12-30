// 「测试模型能力」逻辑层行为：预览请求失败回写与竞态守卫，以及适配器目录查询失败
// 的错误读数与重试口径。基础链路在 use-model-test.test.ts 中锁。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as TanStackQuery from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type { TaskWatchHandlers } from "~/lib/workshop/generation-client";
import { useModelTest } from "./use-model-test";

let configData: unknown;
let contractsData: unknown;
let adaptersByName: Record<string, unknown>;
let adaptersAll: unknown;
let workflowsData: Array<Record<string, unknown>>;
let adaptersAllQueryFailed: boolean;
let adapterByNameQueryFailed: boolean;
const refetchSpy = vi.fn(() => Promise.resolve({ data: undefined }));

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
const mutateAsyncSpy =
  vi.fn<(input: unknown, opts?: { signal?: AbortSignal }) => Promise<unknown>>();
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
const fetchTaskSnapshotMock = vi.fn<(taskId: string) => Promise<{ seed?: string } | null>>();

vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    llm: {
      configGet: { queryOptions: () => ({ queryKey: ["llm", "configGet"] }) },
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
  LOCAL_TASK_TIMEOUT_MS: 30 * 60 * 1000,
  WORKSHOP_BATCH_CONCURRENCY: 2,
}));

vi.mock("~/components/ui/use-busy-action", () => ({
  useBusyAction: () => ({ busy: false, run: (fn: () => Promise<unknown>) => fn() }),
}));

vi.mock("~/components/ui/use-external-action", () => ({
  useExternalAction: () => ({
    busy: false,
    runWithTarget: async (target: string, run: (t: string) => Promise<unknown>) => run(target),
  }),
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof TanStackQuery>();
  const done = (data: unknown, failed = false) => ({
    data: failed ? undefined : data,
    error: failed ? new Error("Failed to fetch") : null,
    isError: failed,
    isFetching: false,
    isLoading: false,
    isSuccess: !failed,
    refetch: refetchSpy,
  });
  return {
    ...actual,
    useQuery: (options: { queryKey: ReadonlyArray<unknown> }) => {
      const [ns, ep, name] = options.queryKey;
      if (ns === "llm" && ep === "configGet") {
        return done(configData);
      }
      if (ns === "llm" && ep === "modeContractsGet") {
        return done(contractsData);
      }
      if (ns === "llm" && ep === "workshopAdaptersGet") {
        return {
          ...done(
            typeof name === "string" ? adaptersByName[name] : undefined,
            adapterByNameQueryFailed,
          ),
          isEnabled: typeof name === "string" && name !== "",
        };
      }
      if (ns === "llm" && ep === "workshopAdaptersAll") {
        return done(adaptersAll, adaptersAllQueryFailed);
      }
      if (ns === "workshop" && ep === "workflows") {
        return done(workflowsData);
      }
      if (ns === "workflow" && ep === "detailFull") {
        return { data: undefined, isError: false, isLoading: false, isSuccess: true };
      }
      return done(undefined);
    },
    useMutation: () => ({ mutateAsync: mutateAsyncSpy }),
  };
});

function renderModelTest() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
  localStorage.clear();
  vi.useFakeTimers();
  configData = {
    config: {
      extraModels: [{ baseUrl: "https://a/v1", kind: "image", name: "agnes-image" }],
    },
  };
  contractsData = { contracts: [] };
  adaptersByName = {};
  adaptersAll = { "agnes-image": [{ mode: "T2I" }] };
  workflowsData = [];
  adaptersAllQueryFailed = false;
  adapterByNameQueryFailed = false;
  refetchSpy.mockReset();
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

describe("useModelTest：适配器查询失败读数", () => {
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
