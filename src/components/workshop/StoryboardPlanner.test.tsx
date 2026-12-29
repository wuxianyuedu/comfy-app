// 分镜阶段主次与空态（#5951）：全局润色删除、AI 拆镜是唯一实心主操作、
// 两处空态合并成一条并带开始动作、错误条可重试。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { shotSchema, type Scene } from "~/lib/workshop/types";
import type { Props } from "./use-storyboard-planner";
import { StoryboardPlanner } from "./StoryboardPlanner";

const planner = vi.hoisted(() => ({
  value: {
    aiBusy: false,
    aiProgress: "",
    aiError: "",
    config: {},
    extractChannelValue: "",
    extractBusy: false,
    extractError: "",
    extractProgress: "",
    extractStatus: "",
    extractionLog: [],
    handleAISplit: vi.fn(),
    handleExtract: vi.fn(),
    handleImportFile: vi.fn(),
    hasScript: true,
    importFromScript: vi.fn(),
    clearConfirmOpen: false,
    clearShots: vi.fn(),
    confirmClearShots: vi.fn(),
    cancelClearShots: vi.fn(),
    polishErrors: new Map<string, string>(),
    polishIsBusy: () => false,
    polishOne: vi.fn(),
    setExtractChannelValue: vi.fn(),
    setShotApproved: vi.fn(),
  },
}));

vi.mock("./use-storyboard-planner", () => ({
  useStoryboardPlanner: () => planner.value,
}));
vi.mock("./StoryboardPlanner.parts", () => ({
  ShotListRow: () => null,
  ShotRow: () => null,
}));
vi.mock("./ShotReviewPanel", () => ({ ShotReviewPanel: () => null }));
vi.mock("./ContentVersionPanel", () => ({ ContentVersionPanel: () => null }));
vi.mock("./hooks/use-shot-review", () => ({ useShotReview: () => ({}) }));
vi.mock("./hooks/use-content-versions", () => ({ useContentVersions: () => ({}) }));
vi.mock("~/components/workshop/ExtractToolbar", () => ({
  ExtractToolbar: ({ description, emphasize }: { description?: string; emphasize?: boolean }) => (
    <div data-emphasize={String(emphasize)} data-testid="extract-toolbar">
      {description}
    </div>
  ),
}));

const SCENE: Scene = {
  action: "两人对峙",
  dialogue: "",
  heading: "场景1 · 清晨",
  id: "scene-1",
  location: "天台",
  shotCount: 2,
  time: "清晨",
};

function baseProps(over: Partial<Props> = {}): Props {
  return {
    characters: [],
    generating: false,
    onGenerate: vi.fn(() => Promise.resolve()),
    onShotsChange: vi.fn(),
    scenes: [],
    shots: [],
    styles: [],
    ...over,
  };
}

beforeEach(() => {
  planner.value.aiError = "";
  planner.value.hasScript = true;
  planner.value.handleAISplit.mockClear();
});

afterEach(cleanup);

describe("StoryboardPlanner 的主次与空态（#5951）", () => {
  it("无镜头时只出现一条空态；全局润色不再出现；提取工具条降为次级", () => {
    render(<StoryboardPlanner {...baseProps()} />);

    expect(screen.getByText("还没有分镜")).toBeTruthy();
    expect(screen.queryByText(/暂无分镜/)).toBeNull();
    expect(screen.queryByRole("button", { name: /AI 润色提示词/ })).toBeNull();
    expect(screen.getByTestId("extract-toolbar").dataset["emphasize"]).toBe("false");
    expect(screen.getByText(/把剧本拆成可逐镜审批的镜头序列/)).toBeTruthy();
  });

  it("有场景时空态挂「从剧本导入 / AI 智能拆镜」开始动作", () => {
    render(<StoryboardPlanner {...baseProps({ scenes: [SCENE] })} />);

    expect(screen.getByText(/剧本已有场景/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "从剧本导入" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /AI 智能拆镜/ }).length).toBeGreaterThan(0);
  });

  it("已有镜头 → 引导语切到「下一步：逐镜审批」，空态消失", () => {
    render(
      <StoryboardPlanner
        {...baseProps({ scenes: [SCENE], shots: [shotSchema.parse({ id: "s1", index: 1 })] })}
      />,
    );

    expect(screen.getByText(/下一步：逐镜审批/)).toBeTruthy();
    expect(screen.queryByText("还没有分镜")).toBeNull();
    expect(screen.queryByRole("button", { name: /AI 润色提示词/ })).toBeNull();
  });

  it("拆镜失败 → role=alert，给出「修改剧本后重试」并可直接重试", () => {
    planner.value.aiError = "模型返回为空";
    render(<StoryboardPlanner {...baseProps({ scenes: [SCENE] })} />);

    expect(screen.getByRole("alert").textContent).toContain("修改剧本后重试");
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(planner.value.handleAISplit).toHaveBeenCalledTimes(1);
  });
});
