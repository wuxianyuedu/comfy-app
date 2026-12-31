// 「同步」落库之后的客户端缓存作废（ISSUE #6354）。
//
// 现场：磁盘工作流点「同步」，库里那一行已经换成磁盘此刻的内容 —— 而列表查询
// 有 30s staleTime、对比页签的 `workflow.diff` 也没有任何 mutation 去作废它，
// 于是「工作流库 → 对比」里显示的仍是同步**之前**算出来的差异（第一屏就说
// 「没有其他同名版本可对比」＋一串已经不存在的节点改动），用户看到的是
// 「点了同步，对比没刷新」。
//
// 这一组锁两件事：① 同步成功后 detail / detailFull / list 三份查询都被作废；
// ② 同步没落库（unchanged）时一件也不作废（没有新事实就没有要刷的东西）。

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const toast = {
  dismiss: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
  success: vi.fn(),
  toast: vi.fn(),
  update: vi.fn(),
};

vi.mock("../../panels/ToastProvider", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory08(() => toast),
);

type QueryFiltersSentinel = { input?: { id?: string }; sentinel: string };

/** `invalidateQueries` 的入参在本组里永远是我们自己造的哨兵对象 —— 签名上是
 *  tRPC 的 QueryFilters，断言只关心 `sentinel` / `input` 两个字段。 */
const mocks = vi.hoisted(() => ({
  invalidateQueries: vi.fn((_filters: QueryFiltersSentinel) => Promise.resolve()),
  resync: vi.fn(),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
}));

/** 三处 `queryFilter` 各自返回一枚可辨识的哨兵，断言直接比它 —— 只验「点了哪几
 *  份缓存」，不依赖 tRPC 内部 key 的形状（那形状不属于本 hook 的契约）。 */
vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    workflow: {
      detail: { queryFilter: (input: unknown) => ({ sentinel: "detail", input }) },
      detailFull: { queryFilter: (input: unknown) => ({ sentinel: "detailFull", input }) },
      list: { queryFilter: (input?: unknown) => ({ sentinel: "list", input }) },
    },
  }),
}));

import { useWorkflowActions } from "./use-workflow-actions";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.invalidateQueries.mockImplementation(() => Promise.resolve());
  mocks.resync.mockReset();
});

async function runDirect<T>(_id: string, action: () => Promise<T>): Promise<T | undefined> {
  return action();
}

function renderActions(load = vi.fn()) {
  const noopMut = { mutateAsync: vi.fn() };
  const resyncMut = { mutateAsync: mocks.resync };
  const hook = renderHook(() =>
    useWorkflowActions({
      setDeleting: vi.fn(),
      setPendingDelete: vi.fn(),
      setActionError: vi.fn(),
      runBundle: runDirect,
      runConvert: runDirect,
      runResync: runDirect,
      runPublish: runDirect,
      runExportLocal: runDirect,
      setPendingLoading: vi.fn(),
      setWorkflows: vi.fn(),
      load,
      updateMut: noopMut,
      deleteMut: noopMut,
      resyncMut,
      createMut: noopMut,
      convertMut: noopMut,
      convertOfficialMut: noopMut,
      publishMut: noopMut,
      exportMut: noopMut,
    }),
  );
  return { hook, load };
}

describe("同步成功后作废对比要读的那几份缓存（ISSUE #6354）", () => {
  it("三份查询（detail / detailFull / list）都被作废，并重拉列表", async () => {
    mocks.resync.mockResolvedValue({ updated: true, broken: [] });
    const { hook, load } = renderActions();

    await act(async () => {
      await hook.result.current.resyncWorkflow("wf-1", "demo");
    });

    const sentinels = mocks.invalidateQueries.mock.calls.map(([filters]) => filters.sentinel);
    /* detail / detailFull 是详情面板与富化 IO 的数据源（服务端那份 TTL 缓存在
     * mutation 里清，客户端这份只能在这里清）；list 是 `diskDirty` 的来源 ——
     * 它不重拉，对比页签就会一直挂着「磁盘当前内容（未同步）」。 */
    expect(sentinels).toEqual(expect.arrayContaining(["detail", "detailFull", "list"]));
    expect(load).toHaveBeenCalled();
  });

  it("作废的是**这一条**工作流的详情（不误伤别的工作流）", async () => {
    mocks.resync.mockResolvedValue({ updated: true, broken: [] });
    const { hook } = renderActions();

    await act(async () => {
      await hook.result.current.resyncWorkflow("wf-1", "demo");
    });

    const detailCall = mocks.invalidateQueries.mock.calls
      .map(([filters]) => filters)
      .find((filters) => filters.sentinel === "detail");
    expect(detailCall?.input).toEqual({ id: "wf-1" });
  });

  it("磁盘文件没变（unchanged）时一件也不作废：没有新事实就没有要刷的东西", async () => {
    mocks.resync.mockResolvedValue({ unchanged: true });
    const { hook } = renderActions();

    await act(async () => {
      await hook.result.current.resyncWorkflow("wf-1", "demo");
    });

    expect(mocks.invalidateQueries).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith("磁盘文件未变化", "demo");
  });
});
