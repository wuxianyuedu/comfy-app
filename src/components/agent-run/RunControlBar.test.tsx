// RunControlBarView 各状态渲染（Phase 6 · P6-3）：纯展示，喂假 controller 断按钮/文案。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { normalizeProductionRun, type ProductionRun } from "~/lib/production/run-types";
import type { AgentRunController } from "./use-agent-run";
import { RunControlBarView } from "./RunControlBar";

function controller(over: Partial<AgentRunController> = {}): AgentRunController {
  const run = normalizeProductionRun(null);
  return {
    projectId: "proj_1",
    run,
    action: { kind: "idle" },
    busy: false,
    error: "",
    goal: "",
    setGoal: vi.fn(),
    approvalMode: "stage",
    setApprovalMode: vi.fn(),
    autoReview: false,
    setAutoReview: vi.fn(),
    budgetCap: "",
    setBudgetCap: vi.fn(),
    skills: [],
    skillSlug: "",
    setSkillSlug: vi.fn(),
    start: vi.fn(() => Promise.resolve()),
    pause: vi.fn(() => Promise.resolve()),
    resume: vi.fn(() => Promise.resolve()),
    approve: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(() => Promise.resolve()),
    ...over,
  };
}

function withStatus(status: ProductionRun["status"]): AgentRunController {
  return controller({ run: { ...normalizeProductionRun(null), status } });
}

afterEach(cleanup);

describe("RunControlBarView", () => {
  it("无活跃项目 → 不渲染", () => {
    const { container } = render(<RunControlBarView c={controller({ projectId: "" })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("idle → 展示启动面板（目标 + 确认粒度 + 启动按钮）", () => {
    render(<RunControlBarView c={withStatus("idle")} />);
    const start = screen.getByRole("button", { name: "启动" });
    expect(start).toBeTruthy();
    /* 非嵌档仍是实心主按钮（工坊里它就是这个横条的主行动）。 */
    expect(start.className).toContain("text-primary-foreground");
    expect(screen.getByText("AI 自主成片")).toBeTruthy();
  });

  it("embedded → 去掉自带的边框与内标题（宿主已有卡片和 h2）", () => {
    const { container } = render(<RunControlBarView c={withStatus("idle")} embedded />);
    expect(screen.queryByText("AI 自主成片")).toBeNull();
    const root = container.firstElementChild;
    expect(root?.className).not.toContain("border-b");
    /* 操作本身仍在，但降为软底档：这一屏唯一的实心主按钮归「继续 → 当前阶段」。 */
    expect(screen.getByText("未启动")).toBeTruthy();
    const start = screen.getByRole("button", { name: "启动" });
    expect(start.className).toContain("bg-primary-500/15");
  });

  it("idle → 「生图后自动评审」复选框，点选回抛 setAutoReview(true)", () => {
    const setAutoReview = vi.fn();
    render(<RunControlBarView c={controller({ autoReview: false, setAutoReview })} />);
    expect(screen.getByText("生图后自动评审")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(setAutoReview).toHaveBeenCalledWith(true);
  });

  it("idle → Skill 策略下拉列出可选 skill 并回抛 setSkillSlug", async () => {
    const user = userEvent.setup();
    const setSkillSlug = vi.fn();
    render(
      <RunControlBarView
        c={controller({
          skillSlug: "anime-cel-tv",
          setSkillSlug,
          skills: [
            { name: "赛璐璐 TV 动画", slug: "anime-cel-tv" },
            { name: "三渲二", slug: "anime-3d-cel-stage" },
          ],
        })}
      />,
    );
    expect(screen.getByText("Skill 策略")).toBeTruthy();
    expect(screen.getByText("赛璐璐 TV 动画")).toBeTruthy();
    await user.click(screen.getByRole("combobox", { name: "Skill 策略" }));
    await user.click(await screen.findByRole("option", { name: "三渲二" }));
    expect(setSkillSlug).toHaveBeenCalledWith("anime-3d-cel-stage");
  });

  it("running → 暂停 / 取消，并显示下一步", () => {
    render(
      <RunControlBarView c={{ ...withStatus("running"), action: { kind: "generate_script" } }} />,
    );
    expect(screen.getByRole("button", { name: "暂停" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "取消" })).toBeTruthy();
    expect(screen.getByText(/下一步：生成剧本/)).toBeTruthy();
  });

  it("awaiting_approval → 「确认，继续」", () => {
    render(<RunControlBarView c={withStatus("awaiting_approval")} />);
    expect(screen.getByRole("button", { name: "确认，继续" })).toBeTruthy();
  });

  it("paused → 继续 / 取消", () => {
    render(<RunControlBarView c={withStatus("paused")} />);
    expect(screen.getByRole("button", { name: "继续" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "取消" })).toBeTruthy();
  });

  it("failed → 展示原因 + 重新开始", () => {
    render(
      <RunControlBarView
        c={{
          ...withStatus("failed"),
          run: {
            ...normalizeProductionRun(null),
            status: "failed",
            error: "启动失败：配额不足",
          },
        }}
      />,
    );
    expect(screen.getByText("重新开始")).toBeTruthy();
    expect(screen.getByText(/配额不足/)).toBeTruthy();
  });

  it("有执行日志 → 渲染每步（含失败标记）", () => {
    render(
      <RunControlBarView
        c={{
          ...withStatus("running"),
          run: {
            ...normalizeProductionRun(null),
            status: "running",
            log: [
              {
                ts: "2026-01-01T08:00:00.000Z",
                kind: "generate_script",
                ok: true,
                detail: "已生成剧本（1240 字）",
              },
              {
                ts: "2026-01-01T08:00:05.000Z",
                kind: "render_images",
                ok: false,
                detail: "逐镜生图：0 成功 / 1 失败",
              },
            ],
          },
        }}
      />,
    );
    expect(screen.getByText("已生成剧本（1240 字）")).toBeTruthy();
    expect(screen.getByText("逐镜生图：0 成功 / 1 失败")).toBeTruthy();
    expect(screen.getByLabelText("执行日志")).toBeTruthy();
  });

  it("running + currentStep/source → 显示正在执行与来源", () => {
    render(
      <RunControlBarView
        c={controller({
          action: { kind: "render_images", shotIds: ["s1"] },
          run: {
            ...normalizeProductionRun(null),
            status: "running",
            source: "cli",
            currentStep: {
              kind: "render_images",
              label: "逐镜生图",
              startedAt: "2026-01-01T00:00:00.000Z",
              progress: { done: 1, total: 3, unit: "镜" },
              detail: "第 1/3 镜",
            },
          },
        })}
      />,
    );
    expect(screen.getByText("由 CLI 驱动")).toBeTruthy();
    expect(screen.getByText(/正在执行：逐镜生图（1\/3镜）/)).toBeTruthy();
  });

  it("显示花费条（已用 / 上限）；预算停点给追加预算继续与停止", () => {
    const approve = vi.fn(() => Promise.resolve());
    render(
      <RunControlBarView
        c={controller({
          approve,
          run: {
            ...normalizeProductionRun(null),
            status: "awaiting_approval",
            awaitingReason: "预计超出花费上限：已用 90 GPU 秒",
            spend: {
              ...normalizeProductionRun(null).spend,
              actualCost: 90,
              cap: 100,
              unit: "gpuSeconds",
            },
          },
        })}
      />,
    );
    expect(screen.getByText(/已用 90 GPU 秒 \/ 上限 100 GPU 秒/)).toBeTruthy();
    expect(screen.getByText(/预计超出花费上限/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "确认，继续" })).toBeNull();
    fireEvent.change(screen.getByLabelText("追加预算"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "追加预算继续" }));
    expect(approve).toHaveBeenCalledWith(30);
    expect(screen.getByRole("button", { name: "停止" })).toBeTruthy();
  });
});
