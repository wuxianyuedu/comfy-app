import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProjectWorkspace } from "./ProjectWorkspace";

const mocks = vi.hoisted(() => ({
  childProps: [] as Array<{ name: string; projectId?: string | undefined }>,
  home: {
    error: "",
    headline: "",
    loading: false,
    overview: { progressPct: 0, stages: [] },
    projectId: "p1",
    refresh: vi.fn(),
    run: {},
  },
  homeProps: [] as Array<{
    onNavigate?: (view: string) => void;
    projectId?: string;
  }>,
  railProps: [] as Array<{
    onSelect?: (next: string) => void;
    overview?: unknown;
    unavailable?: boolean;
  }>,
  useProjectHome: vi.fn(),
}));

vi.mock("~/lib/app-events", () => ({ subscribeAppEvent: () => () => undefined }));
vi.mock("~/components/studio/panels/ToastProvider", () => ({
  useToast: () => ({ error: vi.fn(), info: vi.fn(), success: vi.fn() }),
}));
vi.mock("~/components/ui/confirm-dialog", () => ({ ConfirmDialog: () => null }));
vi.mock("~/components/studio/shell/LazyViews", () => {
  const capture = (name: string) => (props: { projectId?: string | undefined }) => {
    mocks.childProps.push({ name, projectId: props.projectId });
    return null;
  };
  return {
    FilmStudio: capture("film"),
    ProjectCanvas: capture("canvas"),
    ProjectOutputs: capture("outputs"),
    ResourceLibrary: capture("library"),
    WorkshopPipeline: capture("workshop"),
  };
});
vi.mock("~/components/studio/project-home", () => ({
  ProjectHomePage: (props: { onNavigate?: (view: string) => void; projectId?: string }) => {
    mocks.homeProps.push(props);
    return null;
  },
}));
vi.mock("./ProjectSectionRail", () => ({
  ProjectSectionRail: (props: {
    onSelect?: (next: string) => void;
    overview?: unknown;
    unavailable?: boolean;
  }) => {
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
  mocks.childProps.length = 0;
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

  it("把页签自己的 projectId 传给画布 / 成片 / 资源库 / 产出 / 工坊，主页跳转也携带同一 id", () => {
    const onNavigate = vi.fn();
    render(
      <ProjectWorkspace
        onDeleteProject={vi.fn()}
        onNavigate={onNavigate}
        projectId="p1"
        projectName="项目一"
      />,
    );

    const rail = mocks.railProps[0];
    const onSelect = rail?.onSelect;
    expect(typeof onSelect).toBe("function");
    if (typeof onSelect !== "function") {
      throw new Error("ProjectSectionRail 应收到 onSelect");
    }
    for (const section of ["canvas", "film", "library", "outputs", "workshop"]) {
      act(() => {
        onSelect(section);
      });
    }
    const byName = new Map(mocks.childProps.map((entry) => [entry.name, entry.projectId]));
    expect(Object.fromEntries(byName)).toEqual({
      canvas: "p1",
      film: "p1",
      library: "p1",
      outputs: "p1",
      workshop: "p1",
    });

    const home = mocks.homeProps.at(-1);
    const navigate = home?.onNavigate;
    expect(typeof navigate).toBe("function");
    if (typeof navigate !== "function") {
      throw new Error("ProjectHomePage 应收到 onNavigate");
    }
    act(() => {
      navigate("workshop");
    });
    expect(onNavigate).toHaveBeenCalledWith("workshop", "p1");
  });

  it("两个项目页签同时挂载时，各自子视图绑定自己的 projectId", () => {
    render(
      <>
        <ProjectWorkspace
          onDeleteProject={vi.fn()}
          onNavigate={vi.fn()}
          projectId="p1"
          projectName="项目一"
        />
        <ProjectWorkspace
          onDeleteProject={vi.fn()}
          onNavigate={vi.fn()}
          projectId="p2"
          projectName="项目二"
        />
      </>,
    );
    expect(mocks.homeProps.map((props) => props["projectId"])).toEqual(["p1", "p2"]);
  });
});
