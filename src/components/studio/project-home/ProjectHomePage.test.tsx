// 项目主页视图（#5947）：取数失败要有错误条与重试出口；四个入口降为紧凑链接。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { DEFAULT_PRODUCTION_PROGRESS } from "~/lib/production/progress";
import { deriveProjectOverview, type ProjectOverview } from "~/lib/production/project-home";
import { normalizeProductionRun, toRunView } from "~/lib/production/run-types";
import { ProjectHomePage } from "./ProjectHomePage";
import type { ProjectHomeController } from "./hooks/use-project-home";
import type { AgentRunController } from "~/components/agent-run/use-agent-run";

type HomeValue = {
  error: string;
  headline: string;
  loading: boolean;
  overview: ProjectOverview;
  projectId: string;
  refresh: Mock<() => Promise<void>>;
  run: unknown;
};

const events = vi.hoisted(() => ({ emit: vi.fn() }));
const packageProps = vi.hoisted(() => ({
  calls: [] as Array<{ onOpenProject?: ((projectId: string) => void) | undefined }>,
}));
vi.mock("~/lib/app-events", () => ({ emitAppEvent: events.emit }));

const home = vi.hoisted(
  (): {
    calls: number;
    refresh: Mock<() => Promise<void>>;
    value: HomeValue;
  } => ({
    calls: 0,
    refresh: vi.fn(() => Promise.resolve()),
    value: {
      error: "",
      headline: "下一步：剧本",
      loading: false,
      overview: {
        characterCount: 0,
        clipDoneCount: 0,
        doneCount: 0,
        filmRendered: false,
        hasScript: false,
        imageDoneCount: 0,
        nextStage: "script",
        progressPct: 0,
        shotCount: 0,
        stages: [{ current: true, detail: "", done: false, id: "script", label: "剧本" }],
        totalCount: 6,
      },
      projectId: "proj-1",
      refresh: vi.fn(() => Promise.resolve()),
      run: {},
    },
  }),
);

vi.mock("./hooks/use-project-home", () => ({
  useProjectHome: () => {
    home.calls += 1;
    return home.value;
  },
}));
vi.mock("./SeriesOrganizer", () => ({ SeriesOrganizer: () => null }));
vi.mock("./ProjectPackageSection", () => ({
  ProjectPackageSection: (props: { onOpenProject?: ((projectId: string) => void) | undefined }) => {
    packageProps.calls.push(props);
    return null;
  },
}));
vi.mock("./ProjectActivityPanel", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory36(),
);
vi.mock("~/components/agent-run/RunControlBar", () => ({ RunControlBar: () => null }));

function makeRunController(): AgentRunController {
  return {
    action: { kind: "idle" },
    approvalMode: "stage",
    approve: () => Promise.resolve(),
    autoReview: false,
    budgetCap: "",
    busy: false,
    cancel: () => Promise.resolve(),
    error: "",
    goal: "",
    pause: () => Promise.resolve(),
    projectId: "proj-1",
    resume: () => Promise.resolve(),
    run: normalizeProductionRun(null),
    setApprovalMode: () => undefined,
    setAutoReview: () => undefined,
    setBudgetCap: () => undefined,
    setGoal: () => undefined,
    setSkillSlug: () => undefined,
    skills: [],
    skillSlug: "",
    start: () => Promise.resolve(),
  };
}

function renderPage() {
  return render(<ProjectHomePage onNavigate={vi.fn()} projectId="proj-1" projectName="测试项目" />);
}

beforeEach(() => {
  home.calls = 0;
  home.value.refresh = home.refresh;
  home.refresh.mockClear();
  events.emit.mockClear();
  packageProps.calls.length = 0;
});

afterEach(() => {
  cleanup();
  home.value.error = "";
  home.value.loading = false;
  home.value.refresh = home.refresh;
  home.refresh.mockClear();
});

describe("ProjectHomePage 的错误出口（#5947）", () => {
  it("取数失败 → 错误条说清原因，重试按钮调用 refresh", () => {
    home.value.error = "项目状态没读到（网络或服务暂不可用），点「重试」重新读取。";
    home.value.overview = deriveProjectOverview(toRunView(null), DEFAULT_PRODUCTION_PROGRESS);

    renderPage();

    expect(screen.getByRole("alert").textContent).toContain("项目状态没读到");
    expect(screen.getByText("项目状态暂时没读到")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(home.refresh).toHaveBeenCalledTimes(1);
  });

  it("错误时状态卡回到占位符，不给基于空项目的继续动作", () => {
    home.value.error = "项目状态没读到（网络或服务暂不可用），点「重试」重新读取。";
    home.value.overview = deriveProjectOverview(toRunView(null), DEFAULT_PRODUCTION_PROGRESS);

    renderPage();

    expect(screen.queryByRole("button", { name: /继续 →/ })).toBeNull();
  });
});

describe("ProjectHomePage 的入口层级（#5947）", () => {
  it("四个目的地是紧凑次级链接（h-6），不再是 p-4 大卡", () => {
    home.value.overview = deriveProjectOverview(toRunView(null), DEFAULT_PRODUCTION_PROGRESS);

    renderPage();

    const canvas = screen.getByRole("button", { name: "画布" });
    expect(canvas.className).toContain("h-6");
    expect(canvas.className).not.toContain("p-4");
    expect(screen.getByText("其他入口")).toBeTruthy();
  });
});

describe("ProjectHomePage 的单一 controller 注入", () => {
  it("外部传入 controller 时不再重复调用 useProjectHome", () => {
    const controller: ProjectHomeController = { ...home.value, run: makeRunController() };
    render(
      <ProjectHomePage
        controller={controller}
        onNavigate={vi.fn()}
        projectId="proj-1"
        projectName="测试项目"
      />,
    );
    expect(home.calls).toBe(0);
    expect(screen.getByRole("heading", { level: 1, name: "测试项目" })).toBeTruthy();
  });

  it("独立使用时自行创建 controller", () => {
    renderPage();
    expect(home.calls).toBe(1);
  });
});

describe("ProjectHomePage 的导入后打开项目", () => {
  it("未显式传入回调时通过 workspace:open-project 事件打开项目", () => {
    renderPage();
    const open = packageProps.calls[0]?.onOpenProject;
    if (open === undefined) {
      throw new Error("应传入打开项目回调");
    }
    open("proj_new123");
    expect(events.emit).toHaveBeenCalledWith("workspace:open-project", {
      projectId: "proj_new123",
    });
  });

  it("显式传入 onOpenProject 时优先使用外部回调", () => {
    const onOpenProject = vi.fn();
    render(
      <ProjectHomePage
        onNavigate={vi.fn()}
        onOpenProject={onOpenProject}
        projectId="proj-1"
        projectName="测试项目"
      />,
    );
    const open = packageProps.calls[0]?.onOpenProject;
    if (open === undefined) {
      throw new Error("应传入打开项目回调");
    }
    open("proj_new123");
    expect(onOpenProject).toHaveBeenCalledWith("proj_new123");
    expect(events.emit).not.toHaveBeenCalled();
  });
});
