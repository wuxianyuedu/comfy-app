// 项目主页取数（#5947）：失败要有 error 且 loading 能复位，重试成功后回到可展示状态。
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProductionData, ProductionReadOutcome } from "~/lib/production/production-client";
import { useProjectHome } from "./use-project-home";

function production(over: Partial<ProductionData> = {}): ProductionData {
  return {
    characters: [],
    logline: "",
    progress: { stage: "script", rendered: false },
    scenes: [],
    scriptMarkdown: "",
    shots: [],
    title: "测试项目",
    tone: "",
    type: "short_video",
    ...over,
  };
}

const client = vi.hoisted(() => ({
  outcome: vi.fn<(projectId: string) => Promise<ProductionReadOutcome>>(),
}));
const agentRun = vi.hoisted(() => ({ projectIds: [] as Array<string | undefined> }));

vi.mock("~/lib/production/production-client", () => ({
  fetchProductionOutcome: (projectId: string) => client.outcome(projectId),
}));

vi.mock("~/lib/project-canvas/canvas-store", () => ({
  getActiveId: () => "proj-1",
}));

/* 主页只读 `run.run.status`；这里喂最小的空闲态，避免把 agent-run 的轮询一起拉起。 */
vi.mock("~/components/agent-run/use-agent-run", () => ({
  useAgentRun: (projectId?: string) => {
    agentRun.projectIds.push(projectId);
    return { run: { status: "idle" } };
  },
}));

beforeEach(() => {
  client.outcome.mockReset();
  agentRun.projectIds.length = 0;
});

afterEach(cleanup);

describe("useProjectHome 的取数结论（#5947）", () => {
  it("取数成功 → loading 复位、error 为空、总览采用新数据", async () => {
    client.outcome.mockResolvedValue({
      ok: true,
      production: production({
        scriptMarkdown: "# 剧本",
        shots: [{ id: "s1", imageUrl: "a.png" }],
      }),
    });
    const { result } = renderHook(() => useProjectHome());

    await expect.poll(() => result.current.loading).toBe(false);
    expect(result.current.error).toBe("");
    expect(result.current.overview.hasScript).toBe(true);
    expect(result.current.overview.shotCount).toBe(1);
  });

  it("取数失败 → 报出可行动的 error，且 loading 不永久停在 true", async () => {
    client.outcome.mockResolvedValue({ ok: false });
    const { result } = renderHook(() => useProjectHome());

    await expect.poll(() => result.current.loading).toBe(false);
    expect(result.current.error).toContain("项目状态没读到");
    expect(result.current.error).toContain("重试");
  });

  it("重试成功 → 清掉 error 并采用新数据", async () => {
    client.outcome.mockResolvedValueOnce({ ok: false });
    const { result } = renderHook(() => useProjectHome());

    await expect.poll(() => result.current.error).not.toBe("");

    client.outcome.mockResolvedValueOnce({
      ok: true,
      production: production({ scriptMarkdown: "# 修好了", shots: [] }),
    });
    await act(async () => {
      await result.current.refresh();
    });

    expect(result.current.error).toBe("");
    expect(result.current.loading).toBe(false);
    expect(result.current.overview.hasScript).toBe(true);
  });

  it("请求抛错（非 outcome 形态的意外）→ 同样落 error 并复位 loading", async () => {
    client.outcome.mockRejectedValue(new Error("unexpected"));
    const { result } = renderHook(() => useProjectHome());

    await expect.poll(() => result.current.loading).toBe(false);
    expect(result.current.error).toContain("项目状态没读到");
  });
});

describe("useProjectHome 的显式 projectId", () => {
  it("传入 projectId 时按它取数，不再读全局活跃项目", async () => {
    client.outcome.mockResolvedValue({ ok: true, production: production({ title: "显式项目" }) });
    const { result } = renderHook(() => useProjectHome("proj-explicit"));

    await expect.poll(() => result.current.loading).toBe(false);
    expect(result.current.projectId).toBe("proj-explicit");
    expect(client.outcome).toHaveBeenCalledWith("proj-explicit");
    expect(client.outcome).not.toHaveBeenCalledWith("proj-1");
    expect(agentRun.projectIds.at(-1)).toBe("proj-explicit");
  });
});
