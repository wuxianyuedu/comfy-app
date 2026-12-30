// 装饰库配置接线（#5935）：108 条预设按佩戴位置接上共用视图的分类 chip 与「全选本类」。
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AccessoryLibrary } from "./AccessoryLibrary";

vi.mock("~/components/studio/research/hooks/use-research-library", () => ({
  useResearchLibrary: () => ({}),
}));
vi.mock("~/components/studio/research/ResearchLibraryView", () => ({
  ResearchLibraryView: ({
    config,
  }: {
    config: {
      groupOf?: (preset: { tags: Array<string> }) => string;
      groups?: Array<{ key: string }>;
    };
  }) => (
    <div
      data-first={config.groupOf?.({ tags: ["发饰", "发簪"] })}
      data-groups={config.groups?.map((group) => group.key).join(",")}
      data-testid="research-view"
    />
  ),
}));

describe("AccessoryLibrary 的分类接线（#5935）", () => {
  it("分类键从数据派生，每类都有 chip，groupOf 取预设首个 tag", () => {
    render(<AccessoryLibrary />);
    const view = screen.getByTestId("research-view");
    expect(view.dataset["groups"]).toBe("all,发饰,头饰,耳饰,面饰,颈饰,胸饰,手饰,臂饰,腰饰,道具");
    expect(view.dataset["first"]).toBe("发饰");
  });
});
