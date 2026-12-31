// 网格视图与列表行同口径（行为测试）：批量选择、收藏 / 置顶、状态徽标、
// 本地化标签。此前网格只渲染原始码、无勾选与收藏置顶，批量管理在网格下不可用。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { TooltipProvider } from "~/components/ui/tooltip";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { WorkflowLibraryList } from "./WorkflowLibraryList";
import type { WorkflowBatchController } from "./hooks/use-workflow-batch";
import type { WorkflowRow } from "./workflow-library-config";

const modeContractsStub = vi.hoisted(() => ({ contracts: [] as Array<ModeContract> }));

vi.mock("~/components/workshop/mode-contract/hooks/use-mode-contracts", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory34(modeContractsStub),
);

const VIEW_MODE_KEY = "workflow-library-view-mode:v1";

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(VIEW_MODE_KEY, "grid");
  modeContractsStub.contracts = [];
});

afterEach(cleanup);

function row(over: Partial<WorkflowRow> = {}): WorkflowRow {
  return {
    id: "wf-grid-1",
    name: "演示工作流",
    taskType: "T2I",
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    ...over,
  };
}

function batchController(over: Partial<WorkflowBatchController> = {}): WorkflowBatchController {
  return {
    applyTags: vi.fn(),
    busy: false,
    clear: vi.fn(),
    deleteSelected: vi.fn(),
    downloadManifest: vi.fn(),
    selectMany: vi.fn(),
    selectedIds: new Set<string>(),
    selectedRows: [],
    setEnabled: vi.fn(),
    toggleSelected: vi.fn(),
    ...over,
  };
}

function renderGrid(props: Partial<Parameters<typeof WorkflowLibraryList>[0]>) {
  return render(
    <TooltipProvider delay={0}>
      <WorkflowLibraryList
        onSearchChange={() => undefined}
        onSelect={() => undefined}
        search=""
        workflows={[]}
        {...props}
      />
    </TooltipProvider>,
  );
}

function gridCards(): Array<HTMLElement> {
  return screen.getAllByRole("option");
}

function cardAt(cards: Array<HTMLElement>, index: number): HTMLElement {
  const card = cards[index];
  if (!card) {
    throw new Error(`找不到第 ${String(index)} 张网格卡片`);
  }
  return card;
}

/** 卡片主点击面：整卡（点卡片 = 选中 / 勾选，与列表行同口径）。 */
function cardMainButton(): HTMLElement {
  const card = gridCards()[0];
  if (!card) {
    throw new Error("找不到网格卡片");
  }
  return card;
}

describe("工作流库网格视图", () => {
  it("批量模式下点卡片 = 勾选，不走打开详情", () => {
    const toggleSelected = vi.fn();
    const onSelect = vi.fn();
    renderGrid({
      batch: batchController({ toggleSelected }),
      onSelect,
      selectionMode: true,
      workflows: [row()],
    });

    fireEvent.click(cardMainButton());
    expect(toggleSelected).toHaveBeenCalledWith("wf-grid-1");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("普通模式点卡片仍走 onSelect", () => {
    const onSelect = vi.fn();
    renderGrid({ onSelect, workflows: [row()] });

    fireEvent.click(cardMainButton());
    expect(onSelect).toHaveBeenCalledWith("wf-grid-1");
  });

  it("批量模式渲染勾选框，点它切换本卡选中态（不触发卡片点击）", () => {
    const toggleSelected = vi.fn();
    const onSelect = vi.fn();
    renderGrid({
      batch: batchController({ toggleSelected }),
      onSelect,
      selectionMode: true,
      workflows: [row()],
    });

    const checkbox = screen.getByRole("checkbox", { name: "选择工作流 演示工作流" });
    fireEvent.click(checkbox);
    expect(toggleSelected).toHaveBeenCalledWith("wf-grid-1");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("卡片显示本地化标签，不输出原始码", () => {
    renderGrid({
      workflows: [row({ name: "文生图示例", taskType: "T2I", source: "disk" })],
    });

    const card = gridCards()[0];
    expect(card?.textContent).toContain("文生图");
    expect(card?.textContent).toContain("磁盘");
    expect(card?.textContent).not.toContain("T2I");
    expect(card?.textContent).not.toContain("disk");
  });

  it("卡片渲染状态徽标：不可执行给「无可执行内容」", () => {
    renderGrid({ workflows: [row({ hasRaw: false, name: "坏掉的" })] });

    expect(screen.getByText("无可执行内容")).toBeInTheDocument();
  });

  it("卡片渲染状态徽标：可执行但没配对外参数给「！」，悬停说明缺口", async () => {
    renderGrid({ workflows: [row({ name: "image_SenseNova-U1.5_edit" })] });

    const mark = screen.getByText("！");
    const user = userEvent.setup();
    await user.hover(mark);
    expect(await screen.findByText(/对外参数未配置/)).toBeInTheDocument();
  });

  it("卡片的就绪徽标与列表行同口径：对外参数已配置但没挂模型标签仍是「！」", async () => {
    renderGrid({
      workflows: [
        row({
          defaultMode: "T2I",
          modelTags: [],
          name: "image_z_image_int8_t2i",
          paramMap: {
            source: {
              "mode:T2I": {
                "size-height": "3::height",
                "size-width": "3::width",
                negative: "2::text",
                prompt: "1::text",
              },
            },
          },
          workflowIO: {
            "1::text": {
              direction: "input",
              kind: "widget",
              name: "text",
              nodeId: "1",
              type: "STRING",
            },
            "2::text": {
              direction: "input",
              kind: "widget",
              name: "negative",
              nodeId: "2",
              type: "STRING",
            },
            "3::height": {
              direction: "input",
              kind: "widget",
              name: "height",
              nodeId: "3",
              type: "INT",
            },
            "3::width": {
              direction: "input",
              kind: "widget",
              name: "width",
              nodeId: "3",
              type: "INT",
            },
          },
        }),
      ],
    });

    expect(screen.queryByText("✓")).toBeNull();
    const mark = screen.getByText("！");
    const user = userEvent.setup();
    await user.hover(mark);
    expect(await screen.findByText(/模型未配置/)).toBeInTheDocument();
  });

  it("卡片有收藏 / 置顶按钮：点它们改状态但不打开详情", () => {
    const onSelect = vi.fn();
    renderGrid({ onSelect, workflows: [row()] });

    fireEvent.click(screen.getByRole("button", { name: "收藏 演示工作流" }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "取消收藏 演示工作流" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "置顶 演示工作流" }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "取消置顶 演示工作流" })).toBeInTheDocument();
  });

  it("置顶态与收藏态从本地记忆读回（按钮变成取消口径）", async () => {
    localStorage.setItem("workflow-library-favorites:v1", JSON.stringify(["wf-grid-1"]));
    localStorage.setItem("workflow-library-pinned:v1", JSON.stringify(["wf-grid-1"]));
    renderGrid({ workflows: [row()] });

    expect(await screen.findByRole("button", { name: "取消收藏 演示工作流" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "取消置顶 演示工作流" })).toBeInTheDocument();
  });

  it("网格是单一 Tab 停靠点：默认第一张卡为 0，其余为 -1；有选中项时停靠在选中卡", () => {
    const workflows = [
      row({ id: "wf-1", name: "工作流一" }),
      row({ id: "wf-2", name: "工作流二" }),
      row({ id: "wf-3", name: "工作流三" }),
    ];
    const { unmount } = renderGrid({ workflows });
    expect(gridCards().map((card) => card.tabIndex)).toEqual([0, -1, -1]);
    unmount();

    renderGrid({ selectedId: "wf-2", workflows });
    expect(gridCards().map((card) => card.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("方向键在卡片间漫游：↑↓ 移动焦点并同步 roving tabIndex，Home/End 到首尾", () => {
    const workflows = [
      row({ id: "wf-1", name: "工作流一" }),
      row({ id: "wf-2", name: "工作流二" }),
      row({ id: "wf-3", name: "工作流三" }),
    ];
    renderGrid({ workflows });
    const cards = gridCards();
    const first = cardAt(cards, 0);
    const second = cardAt(cards, 1);
    const third = cardAt(cards, 2);

    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    expect(cards.map((card) => card.tabIndex)).toEqual([-1, 0, -1]);

    fireEvent.keyDown(second, { key: "ArrowDown" });
    expect(document.activeElement).toBe(third);
    expect(cards.map((card) => card.tabIndex)).toEqual([-1, -1, 0]);

    fireEvent.keyDown(third, { key: "ArrowUp" });
    expect(document.activeElement).toBe(second);
    expect(cards.map((card) => card.tabIndex)).toEqual([-1, 0, -1]);

    fireEvent.keyDown(second, { key: "End" });
    expect(document.activeElement).toBe(third);
    expect(cards.map((card) => card.tabIndex)).toEqual([-1, -1, 0]);

    fireEvent.keyDown(third, { key: "Home" });
    expect(document.activeElement).toBe(first);
    expect(cards.map((card) => card.tabIndex)).toEqual([0, -1, -1]);

    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(first);
  });

  it("方向键漫游后 Enter 仍激活当前焦点卡片", () => {
    const onSelect = vi.fn();
    renderGrid({
      onSelect,
      workflows: [row({ id: "wf-1", name: "工作流一" }), row({ id: "wf-2", name: "工作流二" })],
    });
    const cards = gridCards();
    const first = cardAt(cards, 0);
    const second = cardAt(cards, 1);
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    fireEvent.keyDown(second, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("wf-2");
  });
});
