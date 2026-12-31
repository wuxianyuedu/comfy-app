// 工作流库逻辑层单测：hook 走真实 tRPC React 客户端（MSW 转发到可控测试 router），
// 因此断言的是**真实管线下的 loading → data → 错误流转**，而不是 vi.mock 桩。
// 重点：① 三级筛选 + 搜索派生；② 服务端列表 → 本地 state 同步（快照比对）；
// ③ §17.5.4 动作失败的错误不会被后台刷新吞掉（只有 refresh 才清）。

import { createElement, type ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { httpBatchStreamLink } from "@trpc/client";
import { TRPCError } from "@trpc/server";
import SuperJSON from "superjson";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { createTestQueryClient } from "../../../../../tests/helpers/render-with-providers";
import { createTestTRPC, testTrpcEndpoint } from "../../../../../tests/helpers/test-trpc";
import { setupTrpcServer } from "../../../../../tests/helpers/trpc-msw";
import { TRPCProvider, createTrpcClient } from "~/trpc/react";

import type { PendingRow, WorkflowRow } from "../workflow-library-config";
import { LIST_STALL_MS, useWorkflowLibrary } from "./use-workflow-library";

const toast = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  toast: vi.fn(),
  loading: vi.fn(),
  update: vi.fn(),
  dismiss: vi.fn(),
};

vi.mock("../../panels/ToastProvider", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory55(() => toast),
);

/** 可控的「服务端」行为。 */
type Behavior = {
  /** 非空时 workflow.delete 抛错 —— 覆盖 §17.5.4 的动作错误通道 */
  deleteError?: string | undefined;
  /** workflow.list 延迟多少毫秒才 resolve，模拟后端扫描卡住。 */
  listDelayMs?: number | undefined;
  /** 非空时 workflow.list 抛错 —— 覆盖加载错误通道 */
  listError?: string | undefined;
  localPending: Array<Record<string, unknown>>;
  tags: Array<{ count: number; id: string; name: string }>;
  /** 非空时 workflow.update 抛错 —— 覆盖动作错误通道 */
  updateError?: string | undefined;
  workflows: Array<Record<string, unknown>>;
};

let behavior: Behavior = { workflows: [], localPending: [], tags: [] };
let listCalls = 0;

const t = createTestTRPC();
const mockRouter = t.router({
  workflow: t.router({
    list: t.procedure.query(async () => {
      listCalls += 1;
      if (behavior.listDelayMs !== undefined && behavior.listDelayMs > 0) {
        // sleep-ok: mock 内部延迟：tRPC mock 的 listDelayMs 是给用例制造「列表慢一拍」的现场（行为开关），不是等条件。
        await new Promise((resolve) => setTimeout(resolve, behavior.listDelayMs));
      }
      if (behavior.listError !== undefined && behavior.listError !== "") {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: behavior.listError,
        });
      }
      return {
        workflows: behavior.workflows,
        localPending: behavior.localPending,
      };
    }),
    create: t.procedure.mutation(() => ({ id: "new", warnings: [] })),
    update: t.procedure.mutation(() => {
      if (behavior.updateError !== undefined && behavior.updateError !== "") {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: behavior.updateError,
        });
      }
      return { ok: true };
    }),
    delete: t.procedure.mutation(() => {
      if (behavior.deleteError !== undefined && behavior.deleteError !== "") {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: behavior.deleteError,
        });
      }
      return { ok: true };
    }),
    resync: t.procedure.mutation(() => ({ ok: true, updated: true })),
  }),
  workflowModel: t.router({
    list: t.procedure.query(() => ({ tags: behavior.tags })),
  }),
});

const server = setupTrpcServer(mockRouter);

function row(overrides: Partial<WorkflowRow> = {}): Record<string, unknown> {
  return {
    id: "wf-1",
    name: "demo",
    taskType: "T2I",
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    ...overrides,
  };
}

function pending(overrides: Partial<PendingRow> = {}): Record<string, unknown> {
  return {
    id: "p-1",
    name: "pending.json",
    sourcePath: "D:/x/pending.json",
    ...overrides,
  };
}

/** hook 用到 api.*，必须挂在真实 tRPC Provider 下（同 use-model-library.test.ts）。 */
const makeWrapper = () => {
  const qc = createTestQueryClient();
  const client = createTrpcClient({
    links: [
      httpBatchStreamLink({
        transformer: SuperJSON,
        url: testTrpcEndpoint(),
      }),
    ],
  });
  const Wrapper = ({ children }: { children: ReactNode }) => {
    return createElement(
      QueryClientProvider,
      { client: qc },
      createElement(TRPCProvider, {
        trpcClient: client,
        queryClient: qc,
        // oxlint-disable-next-line react/no-children-prop -- createElement 的第三参即 children
        children,
      }),
    );
  };
  Wrapper.displayName = "Wrapper";
  return Wrapper;
};

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  cleanup();
  behavior = { workflows: [], localPending: [], tags: [] };
  listCalls = 0;
  vi.clearAllMocks();
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

describe("useWorkflowLibrary", () => {
  it("挂载后拿到列表与标签，并派生出来源 / 类型计数", async () => {
    behavior = {
      workflows: [
        row({ id: "1", name: "Alpha", sourcePath: "D:/a.json" }),
        row({ id: "2", name: "Beta", taskType: "I2V" }),
      ],
      localPending: [pending()],
      tags: [{ id: "t1", name: "flux", count: 2 }],
    };
    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });

    await expect.poll(() => result.current.workflows).toHaveLength(2);
    expect(result.current.pendingRows).toHaveLength(1);
    expect(result.current.sourceCounts).toEqual({
      all: 3,
      cloud: 1,
      disk: 2,
      official: 0,
    });
    expect(result.current.typeCounts).toEqual({
      all: 3,
      image: 1,
      video: 1,
      audio: 0,
    });
    expect(result.current.modelTags).toEqual([{ id: "t1", name: "flux", count: 2 }]);
  });

  it("筛选与搜索都是本地派生，不打新请求", async () => {
    behavior = {
      workflows: [
        row({ id: "1", name: "Alpha", taskType: "T2I", modelTags: ["flux"] }),
        row({ id: "2", name: "Beta", taskType: "I2V" }),
      ],
      localPending: [],
      tags: [],
    };
    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });
    await expect.poll(() => result.current.workflows).toHaveLength(2);

    const callsBefore = listCalls;
    act(() => {
      result.current.setTypeFilters(["video"]);
    });
    expect(result.current.workflows.map((workflow) => workflow.id)).toEqual(["2"]);

    act(() => {
      result.current.setTypeFilters(["image", "video", "audio"]);
    });
    act(() => {
      result.current.setModelFilter("flux");
    });
    expect(result.current.workflows.map((workflow) => workflow.id)).toEqual(["1"]);

    act(() => {
      result.current.setModelFilter("all");
    });
    act(() => {
      result.current.setSearch("beta");
    });
    expect(result.current.workflows.map((workflow) => workflow.id)).toEqual(["2"]);

    expect(listCalls).toBe(callsBefore);
  });

  it("选中项随列表联动；删除被选中项时清空选择", async () => {
    behavior = {
      workflows: [row({ id: "1", name: "Alpha" }), row({ id: "2", name: "Beta" })],
      localPending: [],
      tags: [],
    };
    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });
    await expect.poll(() => result.current.workflows).toHaveLength(2);

    act(() => {
      result.current.setSelectedId("2");
    });
    expect(result.current.selectedRow?.name).toBe("Beta");

    act(() => {
      result.current.handleDeleteClick("2", "Beta");
    });
    expect(result.current.selectedId).toBeNull();
    expect(result.current.pendingDelete).toEqual({ id: "2", name: "Beta" });

    // 删除未选中项不该动选择
    act(() => {
      result.current.setSelectedId("1");
    });
    act(() => {
      result.current.handleDeleteClick("2", "Beta");
    });
    expect(result.current.selectedId).toBe("1");
  });

  it("loadError：列表拉取失败有出口，重新拉取成功后自动消失", async () => {
    behavior = { ...behavior, listError: "数据库不可用" };
    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });

    await expect.poll(() => result.current.loadError).toContain("数据库不可用");

    behavior = { workflows: [row()], localPending: [], tags: [] };
    act(() => {
      void result.current.load();
    });
    await expect.poll(() => result.current.loadError).toBeNull();
  });

  it("§17.5.4：动作失败的错误不会被随后的列表刷新吞掉", async () => {
    behavior = {
      workflows: [row({ id: "1" })],
      localPending: [],
      tags: [],
      deleteError: "删除失败：文件被占用",
    };
    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });
    await expect.poll(() => result.current.workflows).toHaveLength(1);

    await act(async () => {
      await result.current.confirmDelete("1");
    });
    expect(result.current.actionError).toBe("删除失败：文件被占用");

    // 关键点：后台刷新成功，动作错误必须还在（否则提示条一闪就没，
    // 用户会以为删除成功了 —— §17.5.4 记录的就是这个坑）。
    behavior = { ...behavior };
    act(() => {
      void result.current.load();
    });
    await expect.poll(() => result.current.workflows).toHaveLength(1);
    expect(result.current.actionError).toBe("删除失败：文件被占用");

    // 只有用户点「重试」才清
    act(() => {
      result.current.refresh();
    });
    expect(result.current.actionError).toBeNull();
  });

  it("动作成功后不残留错误", async () => {
    behavior = { workflows: [row({ id: "1" })], localPending: [], tags: [] };
    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });
    await expect.poll(() => result.current.workflows).toHaveLength(1);

    await act(async () => {
      await result.current.confirmDelete("1");
    });
    expect(result.current.actionError).toBeNull();
    expect(result.current.pendingDelete).toBeNull();
  });

  it("首次拉取卡住超过 LIST_STALL_MS 后 loadStalled 变为 true", async () => {
    // 用 fake timers 模拟后端延迟，避免测试真实等待 8 秒。
    // 注意：useFakeTimers 会影响 React Query 内部计时器，因此在本用例内启用并在
    // 结束后还原。
    vi.useFakeTimers();
    behavior = {
      workflows: [],
      localPending: [],
      tags: [],
      listDelayMs: LIST_STALL_MS + 2000,
    };

    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });

    // 初始状态：正在加载，但还没触发 stalled 判定
    expect(result.current.loading).toBe(true);
    expect(result.current.loadStalled).toBe(false);

    // 推进到刚好触发 stalled 超时
    act(() => {
      vi.advanceTimersByTime(LIST_STALL_MS + 50);
    });

    // 关键点：超过 LIST_STALL_MS 后，必须给用户可操作的「加载较久」出口，
    // 而不是一直显示 spinner 假装还在正常加载。
    expect(result.current.loadStalled).toBe(true);
    expect(result.current.loading).toBe(true);

    /* 让那条「装死」的列表请求在用例结束前落地（ISSUE #2458）：留到拆除阶段的话，
     * happy-dom 会在拆窗时 abort 在飞的请求并打出一片 AbortError —— 而这条用例
     * 自己一条断言都没红。请求本身是在推进虚拟时钟时才发出去的，所以用
     * `advanceTimersByTimeAsync` 把 mock 的延迟一路推到返回；恢复真实时钟后再让出
     * 一个宏任务，确保响应已在拆除前处理完。 */
    await act(async () => {
      await vi.advanceTimersByTimeAsync(behavior.listDelayMs ?? 0);
    });
    vi.useRealTimers();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });
});

/* 手动刷新反馈：按钮在拉取落地前持续转圈；成功给一次提示，失败不补
 * 第二条 toast（错误由 loadError 横幅承担）。 */
describe("refresh 的转圈与成功提示", () => {
  it("刷新成功：期间 refreshing 为 true，落地后停止并提示一次", async () => {
    behavior = { workflows: [row()], localPending: [], tags: [] };
    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });
    await expect.poll(() => result.current.workflows).toHaveLength(1);
    expect(result.current.refreshing).toBe(false);

    act(() => {
      result.current.refresh();
    });
    /* 请求在飞：转圈不许提前停。 */
    expect(result.current.refreshing).toBe(true);

    await expect.poll(() => result.current.refreshing).toBe(false);
    expect(toast.success).toHaveBeenCalledWith("刷新成功", "工作流列表已更新");
  });

  it("刷新失败：停止转圈、不报成功，错误走 loadError 通道", async () => {
    behavior = { workflows: [row()], localPending: [], tags: [] };
    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });
    await expect.poll(() => result.current.workflows).toHaveLength(1);

    behavior = { ...behavior, listError: "磁盘扫描失败" };
    act(() => {
      result.current.refresh();
    });
    expect(result.current.refreshing).toBe(true);

    await expect.poll(() => result.current.refreshing).toBe(false);
    expect(toast.success).not.toHaveBeenCalled();
    await expect.poll(() => result.current.loadError).toContain("磁盘扫描失败");
  });
});

/* ISSUE #4974：画布接线落库（patchParamMap / patchWorkflowIO）后，列表角标的
 * 封装状态由行的 paramMap / workflowIO 派生 —— 落库必须失效 workflow.list 重拉，
 * 否则列表（30s staleTime + 关闭窗口聚焦刷新）拿到的还是旧行，角标停在 ⚠️，
 * 要切走再切回才刷新。
 *
 * ⚠️ 环境形态记录（happy-dom）：mutation 的请求体在 happy-dom 的 fetch 里丢失，
 * mock 服务端收到的 input 是 undefined —— 所以这里**只**断言「失效重拉发生」，
 * 断不了「重拉带回新值」（那要在真浏览器 / 真服务端里验，见 e2e 与人工核对）。 */
describe("画布接线落库后的列表同步（ISSUE #4974）", () => {
  it("patchParamMap 落库后失效重拉 workflow.list（角标随新行数据刷新）", async () => {
    behavior = {
      workflows: [row({ id: "wf-1", name: "demo", paramMap: { old: true } })],
      localPending: [],
      tags: [],
    };
    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });
    await expect.poll(() => result.current.workflows).toHaveLength(1);

    const callsBefore = listCalls;
    const nextMap = { "source.mode:T2I": { prompt: "p-1" } };
    await act(async () => {
      await result.current.patchParamMap("wf-1", nextMap);
    });

    /* workflow.list 被失效重拉过：列表拿到的不再是旧行，角标据此即时翻 ✓
     * —— 不靠 30s staleTime 到期，也不用切视图。 */
    expect(listCalls).toBeGreaterThan(callsBefore);
  });

  it("patchWorkflowIO 落库后同样重拉 workflow.list", async () => {
    behavior = {
      workflows: [row({ id: "wf-1", name: "demo" })],
      localPending: [],
      tags: [],
    };
    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });
    await expect.poll(() => result.current.workflows).toHaveLength(1);

    const callsBefore = listCalls;
    const nextIO = { "p:prompt": { seedMode: "fixed" } };
    await act(async () => {
      await result.current.patchWorkflowIO("wf-1", nextIO);
    });

    expect(listCalls).toBeGreaterThan(callsBefore);
  });

  it("落库失败不失效列表：行保持旧值（未落库就没有新状态可刷）", async () => {
    behavior = {
      workflows: [row({ id: "wf-1", name: "demo", paramMap: { old: true } })],
      localPending: [],
      tags: [],
      updateError: "更新失败",
    };
    const { result } = renderHook(() => useWorkflowLibrary(), {
      wrapper: makeWrapper(),
    });
    await expect.poll(() => result.current.workflows).toHaveLength(1);

    const callsBefore = listCalls;
    await act(async () => {
      await result.current.patchParamMap("wf-1", { new: true });
    });

    expect(result.current.workflows[0]?.paramMap).toEqual({ old: true });
    expect(listCalls).toBe(callsBefore);
  });
});
