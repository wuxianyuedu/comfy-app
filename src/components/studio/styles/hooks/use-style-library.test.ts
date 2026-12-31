// @vitest-environment happy-dom
/**
 * 风格库逻辑层的行为契约（规范 11 §11.2）：本地工作流通道把 taskId 挂到结果上、
 * 单条取消真打到 cancelTask 并退订 SSE；远端通道没有 task 行，取消不动。
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cancelTask } from "~/lib/task-cancel-client";

import { useStyleLibrary } from "./use-style-library";

type ObserverOptions = {
  onIdleTimeout: (snapshot: unknown) => void;
  onOutput: (out: unknown) => void;
  onSettled: (result: { message?: string; ok: boolean }) => void;
  taskId: string;
  timeoutMs: number;
};

const mocks = vi.hoisted(() => ({
  apiGenerateImage: vi.fn(),
  buildLibraryWorkflowInput: vi.fn(),
  cancelTask: vi.fn(),
  createMutate: vi.fn(),
  downloadText: vi.fn(),
  exportQuery: vi.fn(),
  installMutate: vi.fn(),
  observeTaskUntilSettled: vi.fn(),
  readFileAsText: vi.fn(),
  skillList: vi.fn(),
  startLocalGenerate: vi.fn(),
}));

vi.mock("~/lib/task-cancel-client", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory60(mocks),
);
vi.mock("~/lib/browser-io", () => ({ downloadText: mocks.downloadText }));
vi.mock("~/lib/file-io", () => ({ readFileAsText: mocks.readFileAsText }));
vi.mock("~/lib/workshop/generation-client", () => ({
  buildLibraryWorkflowInput: mocks.buildLibraryWorkflowInput,
  startLocalGenerate: mocks.startLocalGenerate,
  observeTaskUntilSettled: mocks.observeTaskUntilSettled,
  LOCAL_TASK_TIMEOUT_MS: 1000,
  WORKSHOP_BATCH_CONCURRENCY: 2,
}));
vi.mock("~/lib/workshop/generation-api-client", () => ({
  apiGenerateImage: mocks.apiGenerateImage,
}));
vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: {
    skill: {
      create: { mutate: mocks.createMutate },
      exportPackage: { query: mocks.exportQuery },
      installPackage: { mutate: mocks.installMutate },
      list: { query: mocks.skillList },
    },
  },
}));
vi.mock("~/components/workshop/hooks/use-model-catalog", () => ({
  useModelCatalog: () => ({
    allCandidates: [],
    candidates: [],
    defaultMode: "T2I",
    loading: false,
    modeTabs: [],
    resolveCandidate: (value: string) => (value === "" ? null : { name: "local-model" }),
  }),
}));

const mockedCancel = vi.mocked(cancelTask);
const observers: Array<ObserverOptions> = [];
const disposers: Array<ReturnType<typeof vi.fn>> = [];

beforeEach(() => {
  vi.clearAllMocks();
  observers.length = 0;
  disposers.length = 0;
  mocks.skillList.mockResolvedValue({
    skills: [
      {
        description: "日系插画",
        name: "日系插画",
        promptTemplate: "anime style",
        slug: "anime-illustration",
        tags: ["动漫"],
      },
    ],
  });
  mocks.buildLibraryWorkflowInput.mockResolvedValue({ input: { prompt: "x" } });
  mocks.startLocalGenerate.mockResolvedValue("task-1");
  mocks.observeTaskUntilSettled.mockImplementation((options: ObserverOptions) => {
    observers.push(options);
    const dispose = vi.fn();
    disposers.push(dispose);
    return dispose;
  });
  mocks.apiGenerateImage.mockResolvedValue("https://example.test/remote.png");
  mocks.cancelTask.mockResolvedValue(undefined);
});

afterEach(cleanup);

async function setup(model: string) {
  const hook = renderHook(() => useStyleLibrary());
  await expect.poll(() => hook.result.current.styles.length).toBe(1);
  act(() => {
    hook.result.current.setUserPrompt("a girl");
    hook.result.current.setModelSelection({ mode: "T2I", model });
    hook.result.current.toggleStyle("anime-illustration");
  });
  return hook;
}

describe("useStyleLibrary 单条取消（ISSUE #5098）", () => {
  it("本地通道把 taskId 挂到结果上，取消时打 cancelTask、退订并落到已取消", async () => {
    const { result } = await setup("wf::wf-1");
    act(() => {
      void result.current.generate();
    });
    await expect.poll(() => result.current.results["anime-illustration"]?.taskId).toBe("task-1");
    expect(result.current.results["anime-illustration"]?.status).toBe("pending");

    await act(async () => {
      await result.current.cancelOne("anime-illustration");
    });
    expect(mockedCancel).toHaveBeenCalledWith("task-1");
    expect(disposers).toHaveLength(1);
    expect(disposers[0]).toHaveBeenCalledTimes(1);
    expect(result.current.results["anime-illustration"]?.status).toBe("cancelled");
    expect(result.current.results["anime-illustration"]?.taskId).toBe("task-1");
  });

  it("远端通道没有任务行：结果无 taskId，取消不产生任何请求", async () => {
    const { result } = await setup("remote-model");
    await act(async () => {
      await result.current.generate();
    });
    expect(mocks.apiGenerateImage).toHaveBeenCalledTimes(1);
    expect(result.current.results["anime-illustration"]?.status).toBe("done");
    expect(result.current.results["anime-illustration"]?.taskId).toBeUndefined();
    /* 远端结果要留住入库所需元数据（#5114）。 */
    const done = result.current.results["anime-illustration"];
    expect(typeof done?.modelName).toBe("string");
    expect(typeof done?.prompt).toBe("string");
    expect(done?.status).toBe("done");
    expect(typeof done?.url).toBe("string");

    await act(async () => {
      await result.current.cancelOne("anime-illustration");
    });
    expect(mockedCancel).not.toHaveBeenCalled();
    expect(disposers).toHaveLength(0);
  });
});

describe("useStyleLibrary 新建画风（#6107）", () => {
  it("画风标识由用途与名字派生，用户不再手填", async () => {
    const { result } = renderHook(() => useStyleLibrary());
    await expect.poll(() => result.current.styles.length).toBe(1);
    mocks.createMutate.mockResolvedValue({ id: "s1" });
    act(() => {
      result.current.setDraft({
        ...result.current.draft,
        name: "Watercolor Storybook",
        promptTemplate: "watercolor, {subject}",
        purpose: "scene",
      });
    });
    await act(async () => {
      await result.current.createStyle();
    });
    expect(mocks.createMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "style",
        name: "Watercolor Storybook",
        slug: "scene-watercolor-storybook",
      }),
    );
    expect(result.current.createError).toBe("");
  });

  it("名字为空时短路：不发请求、给可读的错误", async () => {
    const { result } = renderHook(() => useStyleLibrary());
    await expect.poll(() => result.current.styles.length).toBe(1);
    await act(async () => {
      await result.current.createStyle();
    });
    expect(mocks.createMutate).not.toHaveBeenCalled();
    expect(result.current.createError).toContain("名字");
  });
});

describe("useStyleLibrary 技能包导入导出", () => {
  it("导入 SKILL.md 安装技能包，成功后选中新画风并刷新列表", async () => {
    const { result } = renderHook(() => useStyleLibrary());
    await expect.poll(() => result.current.styles.length).toBe(1);
    mocks.readFileAsText.mockResolvedValue("name: 水墨动画 ink wash");
    mocks.installMutate.mockResolvedValue({ skill: { name: "水墨动画" }, skillSlug: "ink" });
    let ok = false;
    await act(async () => {
      ok = await result.current.installPackageFile(new File(["x"], "SKILL.md"));
    });
    expect(ok).toBe(true);
    expect(mocks.readFileAsText).toHaveBeenCalledTimes(1);
    expect(mocks.installMutate).toHaveBeenCalledWith({
      markdown: "name: 水墨动画 ink wash",
    });
    expect(result.current.selectedSlugs).toContain("ink");
    expect(result.current.packageNotice).toContain("水墨动画");
  });

  it("导出 SKILL.md 走 downloadText；导出或导入失败给可读提示", async () => {
    const { result } = renderHook(() => useStyleLibrary());
    await expect.poll(() => result.current.styles.length).toBe(1);
    mocks.exportQuery.mockResolvedValue({ filename: "ink-SKILL.md", markdown: "mock-markdown" });
    mocks.downloadText.mockReturnValue(true);
    await act(async () => {
      await result.current.exportPackage("ink");
    });
    expect(mocks.exportQuery).toHaveBeenCalledWith({ slug: "ink" });
    expect(mocks.downloadText).toHaveBeenCalledWith(
      "mock-markdown",
      "ink-SKILL.md",
      "text/markdown;charset=utf-8",
    );
    expect(result.current.packageNotice).toBe("已导出 ink-SKILL.md");

    mocks.readFileAsText.mockRejectedValue(new Error("读取文件失败"));
    await act(async () => {
      await result.current.installPackageFile(new File(["x"], "SKILL.md"));
    });
    expect(result.current.packageNotice).toBe("导入失败：读取文件失败");
  });
});

describe("useStyleLibrary 搜索防抖（ISSUE #5249）", () => {
  it("逐字输入在窗口内只保留最后一次，喂给 skill.list 的 q 是最后的词", async () => {
    const { result } = renderHook(() => useStyleLibrary());
    await expect.poll(() => result.current.styles.length).toBe(1);
    const before = mocks.skillList.mock.calls.length;

    act(() => {
      result.current.setSearch("赛");
    });
    act(() => {
      result.current.setSearch("赛博");
    });
    act(() => {
      result.current.setSearch("赛博朋克");
    });
    /* 真时钟：120ms 窗口内不改请求次数（窗口后才会发最后一次）。 */
    expect(mocks.skillList.mock.calls.length).toBe(before);

    await expect.poll(() => mocks.skillList.mock.calls.length).toBeGreaterThan(before);
    expect(mocks.skillList).toHaveBeenLastCalledWith(
      expect.objectContaining({ category: "style", q: "赛博朋克" }),
    );
  });

  it("retryOne 只重跑一条画风（#6113）", async () => {
    const { result } = await setup("remote-model");
    await act(async () => {
      await result.current.generate();
    });
    mocks.apiGenerateImage.mockClear();

    await act(async () => {
      await result.current.retryOne("anime-illustration");
    });
    expect(mocks.apiGenerateImage).toHaveBeenCalledTimes(1);
    expect(result.current.results["anime-illustration"]?.status).toBe("done");
  });
});
