import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useWorkflowActionsPatch } from "./use-workflow-actions-patch";

/** 测试桩只实现被测分支用到的字段，用类型守卫收窄而不动用不安全类型断言。 */
function isPatchArgs(value: unknown): value is Parameters<typeof useWorkflowActionsPatch>[0] {
  return (
    typeof value === "object" &&
    value !== null &&
    "queryClient" in value &&
    "trpc" in value &&
    "updateMut" in value
  );
}

/** 连线落库只失效 detail / list：detailFull 是富化 IO 视图，与 paramMap 无关，
 *  失效它会在每次连线后白跑一次 30s 缓存重建 + 富化重拉，并让整棵画布多一轮
 *  重渲染（用户实测接线后卡顿、掉帧的主因之一）。 */
describe("useWorkflowActionsPatch · 接线落库的精准缓存失效", () => {
  function setup() {
    const invalidated: Array<string> = [];
    const queryClient = {
      invalidateQueries: vi.fn((filter: unknown) => {
        invalidated.push(String(filter));
        return Promise.resolve();
      }),
    };
    const trpc = {
      workflow: {
        detail: { queryFilter: () => "detail" },
        detailFull: { queryFilter: () => "detailFull" },
        list: { queryFilter: () => "list" },
      },
    };
    const updateMut = { mutateAsync: vi.fn(() => Promise.resolve({ ok: true })) };
    const raw = {
      load: vi.fn(),
      queryClient,
      report: vi.fn(),
      setWorkflows: vi.fn(),
      trpc,
      updateMut,
    };
    if (!isPatchArgs(raw)) {
      throw new Error("invalid fixture");
    }
    return { args: raw, invalidated, updateMut };
  }

  it("patchParamMap 只失效 detail 与 list，不动 detailFull", async () => {
    const { args, invalidated, updateMut } = setup();
    const { result } = renderHook(() => useWorkflowActionsPatch(args));

    await act(async () => {
      await result.current.patchParamMap("wf-1", { "source.mode:T2I": { prompt: "p" } });
    });

    expect(updateMut.mutateAsync).toHaveBeenCalledWith({
      id: "wf-1",
      paramMap: { "source.mode:T2I": { prompt: "p" } },
    });
    expect(invalidated).toContain("detail");
    expect(invalidated).toContain("list");
    expect(invalidated).not.toContain("detailFull");
  });

  it("patchWorkflowIO 仍失效全部三份（IO 真变了，detailFull 必须重富化）", async () => {
    const { args, invalidated } = setup();
    const { result } = renderHook(() => useWorkflowActionsPatch(args));

    await act(async () => {
      await result.current.patchWorkflowIO("wf-1", { "p:prompt": { seedMode: "fixed" } });
    });

    expect(invalidated).toEqual(expect.arrayContaining(["detail", "detailFull", "list"]));
  });
});
