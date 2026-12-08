// 历史版本页签（ISSUE #6355）：空态 / 加载态 / 逐条渲染与两个动作的回调。
// 判定（能不能还原、还原后失效哪些缓存）在 `use-workflow-versions`，这里验视图。
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { WorkflowVersionsController } from "../hooks/use-workflow-versions";
import { WorkflowVersionsTab } from "./WorkflowVersionsTab";

function makeController(
  overrides: Partial<WorkflowVersionsController> = {},
): WorkflowVersionsController {
  const busyId = overrides.busyId ?? null;
  return {
    busyId,
    isBusy: (id: string) => id === busyId,
    loading: false,
    remove: vi.fn(() => Promise.resolve(true)),
    restore: vi.fn(() => Promise.resolve(true)),
    versions: [],
    ...overrides,
  };
}

describe("WorkflowVersionsTab", () => {
  it("没有历史版本时给空态说明，并说清什么动作会产生版本", () => {
    render(<WorkflowVersionsTab controller={makeController()} name="film_v2" />);
    expect(screen.getByText("还没有历史版本")).toBeTruthy();
    expect(screen.getByText(/点「同步」/)).toBeTruthy();
  });

  it("首屏加载中给加载态，而不是先说「还没有历史版本」", () => {
    render(<WorkflowVersionsTab controller={makeController({ loading: true })} name="film_v2" />);
    expect(
      screen
        .getAllByRole("status")
        .map((node) => node.textContent)
        .join(" "),
    ).toContain("读取历史版本中");
    expect(screen.queryByText("还没有历史版本")).toBeNull();
  });

  it("逐条渲染摘要，点「还原」/「删掉这一版」各自回调到对应 id", async () => {
    const controller = makeController({
      versions: [
        {
          createdAt: new Date().toISOString(),
          id: "v-new",
          nodeCount: 42,
          reason: "resync",
        },
        {
          createdAt: new Date().toISOString(),
          id: "v-old",
          nodeCount: null,
          reason: "update-json",
        },
      ],
    });
    render(<WorkflowVersionsTab controller={controller} name="film_v2" />);

    expect(screen.getByText(/同步前的版本 · 42 个节点/)).toBeTruthy();
    /* 节点数读不出来时省掉那一段，不写「0 个节点」。 */
    expect(screen.getByText(/更新前的版本 · 刚刚/)).toBeTruthy();

    await userEvent.click(screen.getAllByRole("button", { name: /还原到/ })[0]!);
    expect(controller.restore).toHaveBeenCalledWith("v-new");

    await userEvent.click(screen.getAllByRole("button", { name: /删掉 .* 这一版/ })[1]!);
    expect(controller.remove).toHaveBeenCalledWith("v-old");
  });

  it("有动作在飞时两颗按钮都禁用（避免并发还原出半态）", () => {
    const controller = makeController({
      busyId: "v1",
      versions: [{ createdAt: new Date().toISOString(), id: "v1", nodeCount: 3, reason: "resync" }],
    });
    render(<WorkflowVersionsTab controller={controller} name="film_v2" />);
    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveProperty("disabled", true);
    }
  });
});
