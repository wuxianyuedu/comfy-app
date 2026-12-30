// @vitest-environment jsdom
/**
 * 历史列表的刷新策略（#5700）：不设定时轮询；手动 / 聚焦刷新只重置当前筛选的
 * infinite 查询到第一页（1 个请求），不重取已加载的 N 页。
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as TanStackQuery from "@tanstack/react-query";

import { isRecord } from "~/lib/is-record";

import { useHistoryList } from "./use-history-list";

type InfiniteOptions = {
  enabled?: boolean;
  refetchInterval?: number | false;
  refetchOnMount?: boolean;
  refetchOnReconnect?: boolean;
  refetchOnWindowFocus?: boolean;
  staleTime?: number;
};

const optionsMock = vi.hoisted(() => vi.fn<(options: InfiniteOptions) => void>());
const resetQueries = vi.fn();
const refetchQueries = vi.fn();
const invalidateQueries = vi.fn();
const setQueryData = vi.fn();
const fetchQuery = vi.fn();

let listData: { pageParams: Array<unknown>; pages: Array<Record<string, unknown>> } = {
  pages: [{ hasMore: false, nextScanCursor: 0, statusCounts: {}, tasks: [], total: 0 }],
  pageParams: [undefined],
};

vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    task: {
      list: {
        infiniteQueryOptions: (input: unknown, options: InfiniteOptions) => {
          optionsMock(options);
          return { queryKey: ["task", "list", "infinite", input], ...options };
        },
        infiniteQueryKey: (input: unknown) => ["task", "list", "infinite", input],
        queryKey: () => [["task", "list"]],
        queryOptions: () => ({ queryKey: ["task", "list", "one"] }),
      },
      detail: { queryOptions: () => ({ queryKey: ["task", "detail"] }) },
      delete: { mutationOptions: () => ({ mutationKey: ["task", "delete"] }) },
    },
    llm: { modeContractsGet: { queryOptions: () => ({ queryKey: ["llm", "contracts"] }) } },
    project: { list: { queryOptions: () => ({ queryKey: ["project", "list"] }) } },
    workflow: { detailFull: { queryOptions: () => ({ queryKey: ["workflow", "detailFull"] }) } },
  }),
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof TanStackQuery>();
  return {
    ...actual,
    useInfiniteQuery: (options: InfiniteOptions) => {
      optionsMock(options);
      return {
        data: listData,
        fetchNextPage: vi.fn(),
        isFetchingNextPage: false,
        isLoading: false,
      };
    },
    useMutation: () => ({ mutateAsync: vi.fn(() => Promise.resolve(undefined)) }),
    useQuery: () => ({ data: undefined, isPending: false, isSuccess: false }),
    useQueryClient: () => ({
      fetchQuery,
      invalidateQueries,
      refetchQueries,
      resetQueries,
      setQueryData,
    }),
  };
});

vi.mock("~/components/ui/view-tab-active", () => ({ useViewTabActive: () => true }));
vi.mock("../../panels/ToastProvider", () => ({
  useToast: () => ({ error: vi.fn(), info: vi.fn() }),
}));
vi.mock("~/components/ui/use-copy-feedback", () => ({ useCopyResult: () => vi.fn() }));
vi.mock("~/components/ui/use-item-action", () => ({
  useItemAction: () => ({
    busyId: null,
    isBusy: () => false,
    run: async (_id: string, fn: () => Promise<unknown>) => fn(),
  }),
}));

afterEach(cleanup);

beforeEach(() => {
  optionsMock.mockClear();
  resetQueries.mockClear();
  invalidateQueries.mockClear();
  listData = {
    pages: [{ hasMore: false, nextScanCursor: 0, statusCounts: {}, tasks: [], total: 0 }],
    pageParams: [undefined],
  };
});

function renderHistory() {
  return renderHook(() => useHistoryList({ onReprintToModelTest: vi.fn() }));
}

describe("useHistoryList 刷新策略（#5700）", () => {
  it("不注册固定 4s 轮询，也不在聚焦 / 重连时自动重取全部页", () => {
    renderHistory();
    const options = optionsMock.mock.calls[0]?.[0];
    expect(options?.refetchInterval).toBeUndefined();
    expect(options?.refetchOnWindowFocus).toBe(false);
    expect(options?.refetchOnReconnect).toBe(false);
    expect(options?.refetchOnMount).toBe(false);
    expect(options?.staleTime).toBe(Number.POSITIVE_INFINITY);
    expect(options?.enabled).toBe(true);
  });

  it("refresh 后台重取当前筛选的激活查询（保留已加载页），不 reset 全部页", () => {
    const { result } = renderHistory();
    act(() => {
      result.current.refresh();
    });
    expect(invalidateQueries).toHaveBeenCalledTimes(1);
    const arg: unknown = invalidateQueries.mock.calls[0]?.[0];
    expect(isRecord(arg)).toBe(true);
    if (!isRecord(arg)) {
      throw new Error("invalidateQueries 的入参不是对象");
    }
    expect(arg["queryKey"]).toBeDefined();
    expect(arg["refetchType"]).toBe("active");
    expect(resetQueries).not.toHaveBeenCalled();
  });

  it("窗口聚焦后台补拉；深翻页也只刷新激活查询不收回已加载页", () => {
    const { rerender } = renderHistory();
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(invalidateQueries).toHaveBeenCalledTimes(1);

    /* 已加载两页：聚焦仍补拉，但不 reset 收回已加载页。 */
    listData = {
      pages: [
        { hasMore: true, nextScanCursor: 100, statusCounts: {}, tasks: [], total: 0 },
        { hasMore: false, nextScanCursor: 200, statusCounts: {}, tasks: [], total: 0 },
      ],
      pageParams: [undefined, 100],
    };
    rerender();
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(invalidateQueries).toHaveBeenCalledTimes(2);
    const arg: unknown = invalidateQueries.mock.calls[1]?.[0];
    expect(isRecord(arg)).toBe(true);
    expect(isRecord(arg) ? arg["refetchType"] : undefined).toBe("active");
    expect(resetQueries).not.toHaveBeenCalled();
  });

  it("remove + confirmRemove 会调用删除并刷新列表（触发 onDeleted 回调）", async () => {
    const { result } = renderHistory();
    act(() => {
      result.current.remove("t-1");
    });
    expect(result.current.removeTarget).toBe("t-1");
    await act(async () => {
      await result.current.confirmRemove();
    });
    expect(invalidateQueries).toHaveBeenCalled();
    expect(result.current.removeTarget).toBeNull();
  });
});
