/**
 * 产出网格的**行级虚拟化**判据（audit §C.1 F4a / ISSUE #2190）：产出数只增不减、每卡挂缩略图，
 * 全量 `map` 成本线性上涨。钉三件事：未量测环境（jsdom 尺寸恒 0、无 ResizeObserver）⇒ **全量渲染
 * 兜底**（虚拟器无读数时 `getVirtualItems()` 为空，网格空白）；量测后只渲染视口附近的行；列数按容器宽度推。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ProjectOutputs } from "./ProjectOutputs";
import type { ProjectOutputItem } from "../hooks/use-project-outputs";

function makeOutputs(n: number): Array<ProjectOutputItem> {
  return Array.from<ProjectOutputItem, ProjectOutputItem>({ length: n }, (_, i) => ({
    id: `o${i}`,
    status: "SUCCEEDED",
    prompt: `p${i}`,
    workflowName: "wf",
    type: "IMAGE",
    seed: "1",
    createdAt: new Date(0).toISOString(),
    negativePrompt: null,
    size: null,
    sampler: null,
    steps: null,
    cfg: null,
    checkpoint: null,
    referenceImages: [],
    parentId: null,
    images: [],
  }));
}

const outputsMock = vi.fn<() => Array<ProjectOutputItem>>(() => []);
const loadMoreMock = vi.fn<() => void>();
const state = vi.hoisted(() => ({
  activeId: "proj-1" as string | null,
  loading: false,
  error: null as string | null,
  hasMore: false,
  requestedIds: [] as Array<string | null>,
  total: 0,
}));
vi.mock("../hooks/use-project-outputs", () => ({
  useProjectOutputs: (projectId?: string | null) => {
    state.requestedIds.push(projectId ?? null);
    return {
      outputs: outputsMock(),
      loading: state.loading,
      error: state.error,
      hasMore: state.hasMore,
      loadMore: () => {
        loadMoreMock();
      },
      refetch: () => undefined,
      total: state.total,
    };
  },
}));
/* 页面还读项目索引（项目下拉/封面名）。这里只测网格，索引给最小单项目。 */
vi.mock("~/lib/project-canvas/canvas-store", () => ({
  getActiveId: () => state.activeId,
  listProjects: () => [{ id: "proj-1", name: "P1" }],
}));

afterEach(() => {
  cleanup();
  outputsMock.mockReturnValue([]);
  state.activeId = "proj-1";
  state.loading = false;
  state.error = null;
  state.hasMore = false;
  state.requestedIds.length = 0;
  state.total = 0;
  loadMoreMock.mockReset();
});

function makeVideoOutput(): ProjectOutputItem {
  const base = makeOutputs(1)[0];
  if (!base) {
    throw new Error("测试夹具至少要有一条产出");
  }
  return {
    ...base,
    images: [
      {
        height: 720,
        id: "img-video",
        isCover: true,
        localPath: "/api/outputs/video.mp4",
        mediaType: "video",
        seed: null,
        width: 1280,
      },
    ],
  };
}

function captureNavigation(): {
  detail: Array<unknown>;
  stop: () => void;
} {
  const detail: Array<unknown> = [];
  const listener = (event: Event) => {
    if (event instanceof CustomEvent) {
      detail.push(event.detail);
    }
  };
  window.addEventListener("workspace:navigate", listener);
  return {
    detail,
    stop: () => {
      window.removeEventListener("workspace:navigate", listener);
    },
  };
}

describe("ProjectOutputs 的产出网格（虚拟化 + 未量测兜底）", () => {
  it("未量测环境（jsdom）⇒ 全量渲染兜底：200 张卡都在，网格不至于一片空白", async () => {
    outputsMock.mockReturnValue(makeOutputs(200));
    render(<ProjectOutputs />);
    // 兜底路径的网格容器带上 role=list（与虚拟路径同一个可寻址形状）。
    const list = await screen.findByRole("list", { name: "项目产出" });
    // 200 张卡（jsdom 量不出宽高，虚拟器不接管 —— 这是刻意的兜底）。
    expect(list.querySelectorAll("button").length).toBe(200);
  });

  it("空产出仍是空态（虚拟化不吞空分支）", async () => {
    outputsMock.mockReturnValue([]);
    render(<ProjectOutputs />);
    expect(await screen.findByText("还没有产出")).toBeVisible();
  });

  it("加载骨架与真实网格同列同卡形：aspect-square，载完不跳版（#5956）", async () => {
    state.loading = true;
    outputsMock.mockReturnValue([]);
    const { rerender } = render(<ProjectOutputs />);

    const status = await screen.findByRole("status", { name: "加载中" });
    expect(status.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
    expect(status.querySelectorAll('[data-slot="skeleton"].aspect-square')).toHaveLength(4);
    expect(status.querySelector(".aspect-video")).toBeNull();

    state.loading = false;
    outputsMock.mockReturnValue(makeOutputs(4));
    rerender(<ProjectOutputs />);

    const list = await screen.findByRole("list", { name: "项目产出" });
    expect(list.style.gridTemplateColumns).toBe(status.style.gridTemplateColumns);
  });

  it("无产出空态给「去画布跑一次生成」，点击切到画布", async () => {
    outputsMock.mockReturnValue([]);
    const nav = captureNavigation();
    try {
      render(<ProjectOutputs />);
      fireEvent.click(await screen.findByRole("button", { name: "去画布跑一次生成" }));
      expect(nav.detail).toContainEqual({ view: "canvas" });
    } finally {
      nav.stop();
    }
  });

  it("无活跃项目空态走 EmptyState，并可切到画布新建/打开项目", async () => {
    state.activeId = null;
    outputsMock.mockReturnValue([]);
    const nav = captureNavigation();
    try {
      render(<ProjectOutputs />);
      expect(await screen.findByText("还没有打开任何画布项目")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "去画布新建或打开项目" }));
      expect(nav.detail).toContainEqual({ view: "canvas" });
    } finally {
      nav.stop();
    }
  });

  it("视频角标与刷新按钮走 lucide，图标不再手写（#5956）", async () => {
    outputsMock.mockReturnValue([makeVideoOutput()]);
    render(<ProjectOutputs />);

    expect(await screen.findByRole("button", { name: "刷新" })).toBeTruthy();
    expect(document.querySelector("svg.lucide-refresh-cw")).not.toBeNull();
    expect(document.querySelector("svg.lucide-play")).not.toBeNull();
    expect(document.querySelector('path[d="M6 4 L16 10 L6 16 Z"]')).toBeNull();
    expect(screen.queryByText("↻ 刷新")).toBeNull();
  });

  it("列表查询失败进 error 档，不显示「还没有产出」空态（#6096）", async () => {
    outputsMock.mockReturnValue([]);
    state.error = "产出读取失败：服务返回了非预期内容";
    render(<ProjectOutputs />);

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("还没有产出")).toBeNull();
    expect(screen.getByText("产出读取失败")).toBeTruthy();
    expect(screen.getByRole("button", { name: /重试/ })).toBeTruthy();
    expect(screen.getByText(/服务返回了非预期内容/)).toBeTruthy();
  });

  it("显式 projectId 优先于全局活跃项目读取产出", async () => {
    state.activeId = "proj-1";
    render(<ProjectOutputs projectId="proj-2" />);
    expect(await screen.findByText("还没有产出")).toBeVisible();
    expect(state.requestedIds.at(-1)).toBe("proj-2");
    expect(state.requestedIds).not.toContain("proj-1");
  });

  it("服务端还有更多产出：徽标说明截断并给出「加载更多」入口", async () => {
    outputsMock.mockReturnValue(makeOutputs(3));
    state.hasMore = true;
    state.total = 12;
    render(<ProjectOutputs />);

    expect(await screen.findByText("仅显示最近 3 条，共 12 条")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "加载更多（共 12 条）" }));
    expect(loadMoreMock).toHaveBeenCalledTimes(1);
  });
});
