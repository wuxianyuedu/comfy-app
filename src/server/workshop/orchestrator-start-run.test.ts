import { beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeProductionRun } from "~/lib/production/run-types";

const repo = vi.hoisted(() => ({
  bindEpisodeToProject: vi.fn(() => Promise.resolve()),
  getSession: vi.fn(),
}));

const bridge = vi.hoisted(() => ({
  findUsableWorkflowIds: vi.fn<(userId: string, ids: Array<string>) => Promise<Array<string>>>(() =>
    Promise.resolve([]),
  ),
  mutateProductionRun: vi.fn(),
  readProductionRunRow: vi.fn(),
  resolveOwnerUserId: vi.fn(() => Promise.resolve("u1")),
  writeProductionRun: vi.fn(() => Promise.resolve(true)),
}));

vi.mock("./repository", () => repo);
vi.mock("./production-bridge", () => bridge);

import { startRun } from "./orchestrator";

describe("orchestrator.startRun", () => {
  beforeEach(() => {
    repo.getSession.mockReset();
    repo.bindEpisodeToProject.mockReset();
    bridge.mutateProductionRun.mockReset();
    bridge.findUsableWorkflowIds.mockReset();
    bridge.findUsableWorkflowIds.mockResolvedValue([]);
    bridge.readProductionRunRow.mockReset();
  });

  it("写入同一份 production.run（running + 清停点）并返回状态动作", async () => {
    repo.getSession.mockResolvedValue({ projectId: "proj_1" });
    const current = normalizeProductionRun({
      approvalMode: "stage",
      awaitingStage: "storyboard",
      error: "旧错误",
      status: "failed",
    });
    bridge.readProductionRunRow.mockResolvedValue({
      run: current,
      workflowDefaults: { imageWorkflowId: "wf-i", videoWorkflowId: "wf-v" },
      characters: [],
      progress: null,
      scriptMarkdown: "",
      scriptReview: null,
      shots: [],
    });
    bridge.findUsableWorkflowIds.mockResolvedValue(["wf-i", "wf-v"]);
    bridge.mutateProductionRun.mockImplementation(
      (_projectId: string, mutate: (run: typeof current) => { next: typeof current } | null) => {
        const decision = mutate(current);
        if (decision === null) {
          return Promise.resolve(null);
        }
        bridge.readProductionRunRow.mockResolvedValue({
          run: decision.next,
          characters: [],
          progress: null,
          scriptMarkdown: "",
          scriptReview: null,
          shots: [],
        });
        return Promise.resolve({ current, next: decision.next, wrote: true });
      },
    );
    const result = await startRun("sess_1", { approvalMode: "auto", goal: "新目标" });
    expect(bridge.mutateProductionRun).toHaveBeenCalledWith("proj_1", expect.any(Function));
    expect(result.projectId).toBe("proj_1");
    expect(result.run.status).toBe("running");
    expect(result.run.approvalMode).toBe("auto");
    expect(result.run.goal).toBe("新目标");
    expect(result.run.awaitingStage).toBe(null);
    expect(result.run.error).toBe(null);
    expect(result.run.source).toBe("mcp");
    expect(result.run.imageWorkflowId).toBe("wf-i");
    expect(result.run.videoWorkflowId).toBe("wf-v");
    expect(result.wrote).toBe(true);
    expect(result.action).toBeTruthy();
  });

  it("传 episodeId 时先把项目挂到该集再写 run", async () => {
    repo.getSession.mockResolvedValue({ projectId: "proj_1" });
    bridge.mutateProductionRun.mockResolvedValue(null);
    await expect(startRun("sess_1", { episodeId: "ep_1" })).rejects.toThrow("生产数据");
    expect(repo.bindEpisodeToProject).toHaveBeenCalledWith({
      episodeId: "ep_1",
      projectId: "proj_1",
    });
  });

  it("缺图类 / 视频类工作流时启动前就报错且不写 run", async () => {
    repo.getSession.mockResolvedValue({ projectId: "proj_1" });
    bridge.readProductionRunRow.mockResolvedValue({
      run: normalizeProductionRun({}),
      workflowDefaults: {},
      characters: [],
      progress: null,
      scriptMarkdown: "",
      scriptReview: null,
      shots: [],
    });
    await expect(startRun("sess_1", {})).rejects.toThrow("缺少图类工作流");
    expect(bridge.mutateProductionRun).not.toHaveBeenCalled();
  });

  it("会话不存在 / 未绑定项目时直接报错", async () => {
    repo.getSession.mockResolvedValueOnce(null);
    await expect(startRun("missing", {})).rejects.toThrow("工坊会话不存在");
    repo.getSession.mockResolvedValueOnce({ projectId: null });
    await expect(startRun("loose", {})).rejects.toThrow("会话未绑定项目");
  });
});
