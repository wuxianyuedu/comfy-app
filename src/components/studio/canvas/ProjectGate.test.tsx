/**
 * 项目闸门的统一链路判据：
 * - 列表来自本地 ∪ 服务端项目（useRecentProjects），含加载 / 失败重试态；
 * - 新建走统一的项目命名对话框，创建后刷新活跃项目并进入项目页；
 * - 选择已有项目走统一打开链路（先水合再进入项目页）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { subscribeAppEvent } from "~/lib/app-events";
import { ProjectGate } from "./ProjectGate";

const recentState = vi.hoisted(() => ({
  error: null as string | null,
  loading: false,
  projects: [] as Array<{ id: string; name: string; subtitle?: string }>,
  retry: vi.fn(),
}));
const openProject = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock("../hooks/use-recent-projects", () => ({
  useRecentProjects: () => recentState,
}));
vi.mock("../project-canvas/hooks/use-open-server-project", () => ({
  useOpenServerProject: () => openProject,
}));
vi.mock("../panels/CreateProjectDialog", () => ({
  CreateProjectDialog: ({
    onClose,
    onCreated,
  }: {
    onClose: () => void;
    onCreated: (project: unknown) => void;
  }) => (
    <div aria-label="新建项目" role="dialog">
      <button onClick={onClose} type="button">
        关闭对话框
      </button>
      <button
        onClick={() => {
          onCreated({ id: "proj_new", name: "新项目" });
        }}
        type="button"
      >
        确认创建
      </button>
    </div>
  ),
}));

beforeEach(() => {
  recentState.error = null;
  recentState.loading = false;
  recentState.projects = [
    { id: "proj_server", name: "只在服务端的项目", subtitle: "3 节点 · 2 连线" },
    { id: "proj_local", name: "本地项目", subtitle: "空画布" },
  ];
  recentState.retry.mockReset();
  openProject.mockClear();
});

afterEach(cleanup);

describe("ProjectGate 统一项目链路", () => {
  it("列出传入的服务端 / 本地项目，点击走统一打开入口", () => {
    render(<ProjectGate onEnter={vi.fn()} onExit={vi.fn()} />);
    expect(screen.getByText("只在服务端的项目")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /只在服务端的项目/ }));
    expect(openProject).toHaveBeenCalledWith("proj_server");
  });

  it("新建项目走统一命名对话框，创建后进入项目页并刷新活跃项目", () => {
    const onEnter = vi.fn();
    const events: Array<unknown> = [];
    const stop = subscribeAppEvent("workspace:navigate", (payload) => {
      events.push(payload);
    });
    try {
      render(<ProjectGate onEnter={onEnter} onExit={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: "新建项目…" }));
      expect(screen.getByRole("dialog", { name: "新建项目" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "确认创建" }));
      expect(onEnter).toHaveBeenCalledTimes(1);
      expect(events).toContainEqual({ view: "project" });
    } finally {
      stop();
    }
  });

  it("加载中给出状态提示", () => {
    recentState.loading = true;
    render(<ProjectGate onEnter={vi.fn()} onExit={vi.fn()} />);
    expect(screen.getByText("正在加载项目列表…")).toBeTruthy();
  });

  it("读取失败给出原因与重试", () => {
    recentState.projects = [];
    recentState.error = "网络不可用";
    render(<ProjectGate onEnter={vi.fn()} onExit={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toContain("网络不可用");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(recentState.retry).toHaveBeenCalledTimes(1);
  });

  it("没有项目时提示先新建", () => {
    recentState.projects = [];
    render(<ProjectGate onEnter={vi.fn()} onExit={vi.fn()} />);
    expect(screen.getByText("还没有项目，先新建一个。")).toBeTruthy();
  });

  it("返回首页走 onExit", () => {
    const onExit = vi.fn();
    render(<ProjectGate onEnter={vi.fn()} onExit={onExit} />);
    fireEvent.click(screen.getByRole("button", { name: "返回首页" }));
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});
