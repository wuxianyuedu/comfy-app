import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProjectWorkspace } from "./ProjectWorkspace";

const mocks = vi.hoisted(() => ({
  home: {
    error: "",
    headline: "",
    loading: false,
    overview: { progressPct: 0, stages: [] },
    projectId: "p1",
    refresh: vi.fn(),
    run: {},
  },
  homeProps: [] as Array<Record<string, unknown>>,
  railProps: [] as Array<Record<string, unknown>>,
  useProjectHome: vi.fn(),
}));

vi.mock("~/lib/app-events", () => ({ subscribeAppEvent: () => () => undefined }));
vi.mock("~/components/studio/panels/ToastProvider", () => ({
  useToast: () => ({ error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));
vi.mock("~/components/ui/confirm-dialog", () => ({ ConfirmDialog: () => null }));
vi.mock("~/components/studio/shell/LazyViews", () => ({
  FilmStudio: () => null,
  ProjectCanvas: () => null,
  ProjectOutputs: () => null,
  ResourceLibrary: () => null,
  WorkshopPipeline: () => null,
}));
vi.mock("~/components/studio/project-home", () => ({
  ProjectHomePage: (props: Record<string, unknown>) => {
    mocks.homeProps.push(props);
    return null;
  },
}));
vi.mock("./ProjectSectionRail", () => ({
  ProjectSectionRail: (props: Record<string, unknown>) => {
    mocks.railProps.push(props);
    return null;
  },
}));
vi.mock("../project-home/hooks/use-project-home", () => ({
  useProjectHome: (projectId?: string) => {
    mocks.useProjectHome(projectId);
    return mocks.home;
  },
}));

afterEach(() => {
  cleanup();
  mocks.homeProps.length = 0;
  mocks.railProps.length = 0;
  mocks.useProjectHome.mockClear();
});

describe("ProjectWorkspace 的单一项目主页 controller", () => {
  it("只调用一次 useProjectHome(projectId)，并把同一 controller 传给主页", () => {
    render(
      <ProjectWorkspace
        onDeleteProject={vi.fn()}
        onNavigate={vi.fn()}
        projectId="p1"
        projectName="项目一"
      />,
    );

    expect(mocks.useProjectHome).toHaveBeenCalledTimes(1);
    expect(mocks.useProjectHome).toHaveBeenCalledWith("p1");
    expect(mocks.homeProps[0]).toMatchObject({
      controller: mocks.home,
      projectId: "p1",
      projectName: "项目一",
    });
    expect(mocks.railProps[0]).toMatchObject({
      overview: mocks.home.overview,
      unavailable: false,
    });
  });
});
