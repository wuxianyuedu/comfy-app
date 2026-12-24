import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ToastProvider } from "~/components/studio/panels/ToastProvider";
import { TooltipProvider } from "~/components/ui/tooltip";
import { subscribeAppEvent } from "~/lib/app-events";

type RunStartInput = {
  autoReview: boolean;
  goal: string;
  projectId: string;
  source: string;
};

const { getActiveId, listProjectsWithServer, mutate } = vi.hoisted(() => ({
  getActiveId: vi.fn(),
  listProjectsWithServer: vi.fn(),
  mutate: vi.fn<(input: RunStartInput) => Promise<unknown>>(),
}));

vi.mock("~/lib/project-canvas/canvas-store", () => ({
  getActiveId,
  listProjectsWithServer,
}));
vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: { run: { start: { mutate } } },
}));

import { ConsoleView } from "./ConsoleView";

beforeEach(() => {
  vi.clearAllMocks();
  getActiveId.mockReturnValue("proj_active");
  listProjectsWithServer.mockResolvedValue({
    ok: true,
    entries: [{ id: "proj_active", name: "月球修理工", origin: "server" }],
  });
  mutate.mockResolvedValue({ action: { kind: "idle" }, run: null });
});

afterEach(cleanup);

describe("ConsoleView · AI 成片动作型预设", () => {
  it("点动作型预设直接调 run.start 并跳到项目主页，不把任何东西填进命令输入框", async () => {
    const user = userEvent.setup();
    const onOpenProject = vi.fn<(projectId: string) => void>();
    render(
      <ToastProvider>
        <TooltipProvider delay={0}>
          <ConsoleView onOpenProject={onOpenProject} />
        </TooltipProvider>
      </ToastProvider>,
    );

    await screen.findByRole("option", { name: "月球修理工" });
    await user.type(screen.getByLabelText("一句话创意"), "月球修理工捡到旧飞船");
    await user.click(screen.getByTestId("console-preset-group-ai-film"));
    await user.click(screen.getByTestId("console-preset-ai-film-start"));

    await expect
      .poll(() => mutate.mock.calls[0]?.[0])
      .toEqual({
        autoReview: false,
        goal: "月球修理工捡到旧飞船",
        projectId: "proj_active",
        source: "ui",
      });
    await expect.poll(() => onOpenProject.mock.calls[0]?.[0]).toBe("proj_active");
    expect(screen.getByLabelText<HTMLInputElement>("要执行的命令").value).toBe("");
  });

  it("未注入回调时经 workspace:open-project 事件请求打开项目主页", async () => {
    const user = userEvent.setup();
    const opened: Array<string> = [];
    const unsubscribe = subscribeAppEvent("workspace:open-project", ({ projectId }) => {
      opened.push(projectId);
    });
    render(
      <ToastProvider>
        <TooltipProvider delay={0}>
          <ConsoleView />
        </TooltipProvider>
      </ToastProvider>,
    );

    try {
      await screen.findByRole("option", { name: "月球修理工" });
      await user.type(screen.getByLabelText("一句话创意"), "一个月球短片");
      await user.click(screen.getByTestId("console-agent-film-start"));
      await expect.poll(() => opened).toEqual(["proj_active"]);
    } finally {
      unsubscribe();
    }
  });

  it("最小表单提交也调同一个 run.start", async () => {
    const user = userEvent.setup();
    const onOpenProject = vi.fn<(projectId: string) => void>();
    render(
      <ToastProvider>
        <TooltipProvider delay={0}>
          <ConsoleView onOpenProject={onOpenProject} />
        </TooltipProvider>
      </ToastProvider>,
    );

    await screen.findByRole("option", { name: "月球修理工" });
    await user.type(screen.getByLabelText("一句话创意"), "一个关于月球的短片");
    await user.click(screen.getByTestId("console-agent-film-start"));

    await expect.poll(() => mutate.mock.calls.length).toBe(1);
    await expect.poll(() => onOpenProject.mock.calls[0]?.[0]).toBe("proj_active");
  });
});
