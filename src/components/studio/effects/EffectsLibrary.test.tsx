// 特效库页的配置契约（#5826）：分类、流程、补充词与入库分类必须同时在场。
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/components/studio/research/ResearchLibraryView", () => ({
  ResearchLibraryView: ({
    config,
  }: {
    config: {
      allowPromptNote?: boolean;
      category: string;
      itemLabel: string;
      processSteps?: ReadonlyArray<unknown>;
      view: string;
    };
  }) => (
    <div
      data-category={config.category}
      data-note={String(config.allowPromptNote)}
      data-steps={String(config.processSteps?.length ?? 0)}
      data-testid="research-view"
      data-view={config.view}
    >
      {config.itemLabel}
    </div>
  ),
}));

vi.mock("~/components/studio/research/hooks/use-research-library", () => ({
  useResearchLibrary: () => ({}),
}));

const { EffectsLibrary } = await import("./EffectsLibrary");

afterEach(cleanup);

describe("EffectsLibrary", () => {
  it("复用 research 视图，分类为 effect、带分类筛选 / 流程 / 补充词", () => {
    render(<EffectsLibrary />);
    const view = screen.getByTestId("research-view");
    expect(view.dataset["category"]).toBe("effect");
    expect(view.dataset["view"]).toBe("effects");
    expect(view.dataset["note"]).toBe("true");
    expect(view.dataset["steps"]).toBe("5");
    expect(view.textContent).toContain("特效");
  });
});
