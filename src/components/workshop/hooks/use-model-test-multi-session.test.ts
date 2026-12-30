// 「测试模型能力」逻辑层行为：多模型多格隔离、输入方式分格、跨用途直送、
// 异步读图合并与运行记录恢复。本文件只覆盖多格/运行态用例，基础预览/生图链路
// 在 use-model-test.test.ts 中锁。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as TanStackQuery from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as FileIoModule from "~/lib/file-io";
import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type { TaskWatchHandlers } from "~/lib/workshop/generation-client";
import { useModelTest } from "./use-model-test";

let configData: unknown;
let contractsData: unknown;
let adaptersByName: Record<string, unknown>;
let adaptersAll: unknown;
let workflowsData: Array<Record<string, unknown>>;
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
const fileIoMock = vi.hoisted(() => ({
  actual: null as ((file: File) => Promise<string>) | null,
  call: vi.fn<(file: File) => Promise<string>>(),
}));

vi.mock("~/lib/file-io", async (importOriginal) => {
  const actual = await importOriginal<typeof FileIoModule>();
  fileIoMock.actual = actual.readFileAsDataUrl;
  return { ...actual, readFileAsDataUrl: (file: File) => fileIoMock.call(file) };
});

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
  const done = (data: unknown) => ({
    data,
    error: null,
    isError: false,
    isFetching: false,
    isLoading: false,
    isSuccess: true,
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
        return done(typeof name === "string" ? adaptersByName[name] : undefined);
      }
      if (ns === "llm" && ep === "workshopAdaptersAll") {
        return done(adaptersAll);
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
        previewRows: [
          {
            body: { model: "agnes-image", prompt: "测试提示词" },
            durationMs: null,
            endpoint: "https://a/v1/images/generations",
            excerpt: null,
            ok: true,
            phase: "image",
            status: null,
          },
        ],
        referenceImages: [],
        responseRows: [
          {
            body: { model: "agnes-image", prompt: "测试提示词" },
            durationMs: null,
            endpoint: "https://a/v1/images/generations",
            excerpt: null,
            ok: true,
            phase: "image",
            status: null,
          },
        ],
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
