import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";

import { TooltipProvider } from "~/components/ui/tooltip";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { WorkflowLibraryList } from "./WorkflowLibraryList";
import type { WorkflowRow } from "./workflow-library-config";
import { buildFlatRows } from "./WorkflowLibraryListParts";
import { buildWorkflowTree } from "./workflow-tree";
import {
  buildTreeStickyAncestors,
  firstVisibleFlatRowIndex,
  pinnedHeadersInset,
} from "./workflow-tree-sticky";

const modeContractsStub = vi.hoisted(() => ({ contracts: [] as Array<ModeContract> }));

vi.mock("~/components/workshop/mode-contract/hooks/use-mode-contracts", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory34(modeContractsStub),
);

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: () => ({
    getTotalSize: () => 0,
    getVirtualItems: () => [],
    measureElement: () => undefined,
    measurementsCache: Array.from({ length: 100 }, (_, index) => ({
      end: (index + 1) * 34,
      index,
      start: index * 34,
    })),
  }),
}));

beforeEach(() => {
  localStorage.clear();
  modeContractsStub.contracts = [];
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mockRect(top: number): DOMRect {
  return {
    bottom: top + 100,
    height: 100,
    left: 0,
    right: 0,
    toJSON: () => ({}),
    top,
    width: 0,
    x: 0,
    y: top,
  };
}

function row(over: Partial<WorkflowRow> = {}): WorkflowRow {
  return {
    id: "wf-sticky",
    name: "工作流",
    taskType: "t2i",
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    ...over,
  };
}

describe("工作流树吸顶头的纯计算", () => {
  it("叶子携带最近的一级 / 二级分组，一级分组自身不携带任何祖先", () => {
    const tree = buildWorkflowTree("source", [
      row({ id: "disk-1", source: "disk", taskType: "t2i" }),
      row({ id: "official-1", source: "official", taskType: "t2v" }),
    ]);
    const rows = buildFlatRows(tree, {});
    const ancestors = buildTreeStickyAncestors(rows);

    expect(rows[0]?.kind).toBe("branch");
    expect(ancestors[0]).toEqual({ second: undefined, top: undefined });
    expect(rows[1]?.kind).toBe("branch");
    expect(ancestors[1]).toEqual({ second: undefined, top: 0 });
    expect(rows[2]?.kind).toBe("leaf");
    expect(ancestors[2]).toEqual({ second: 1, top: 0 });
    const nextTop = rows.findIndex(
      (item, index) => index > 2 && item.kind === "branch" && item.depth === 0,
    );
    expect(ancestors[nextTop]).toEqual({ second: undefined, top: undefined });
  });

  it("二分找第一个底边越过可视顶部的行，越界返回 -1", () => {
    const measurements = [{ end: 34 }, { end: 66 }, { end: 100 }];
    expect(firstVisibleFlatRowIndex(measurements, 0)).toBe(0);
    expect(firstVisibleFlatRowIndex(measurements, -10)).toBe(0);
    expect(firstVisibleFlatRowIndex(measurements, 34)).toBe(1);
    expect(firstVisibleFlatRowIndex(measurements, 50)).toBe(1);
    expect(firstVisibleFlatRowIndex(measurements, 66)).toBe(2);
    expect(firstVisibleFlatRowIndex(measurements, 100)).toBe(-1);
    expect(firstVisibleFlatRowIndex([], 0)).toBe(-1);
  });

  it("吸顶占位高度按标题行数计：无标题 0、一级 34、两级 68", () => {
    expect(pinnedHeadersInset(0)).toBe(0);
    expect(pinnedHeadersInset(1)).toBe(34);
    expect(pinnedHeadersInset(2)).toBe(68);
  });
});

describe("工作流树吸顶浮层", () => {
  it("滚进分组内部后顶部同时显示所属的一级与二级分组，原始行不再自带 sticky 且列表为浮层让位", async () => {
    const workflows = Array.from({ length: 20 }, (_, index) =>
      row({
        id: `disk-${index}`,
        name: `磁盘工作流 ${index}`,
        source: "disk",
        taskType: "t2i",
      }),
    );
    render(
      <TooltipProvider delay={0}>
        <WorkflowLibraryList
          onSearchChange={() => undefined}
          onSelect={() => undefined}
          search=""
          workflows={workflows}
        />
      </TooltipProvider>,
    );

    const tree = document.querySelector<HTMLElement>('[role="tree"]');
    const scroller = tree?.closest<HTMLElement>(".overflow-y-auto") ?? null;
    expect(tree).not.toBeNull();
    expect(scroller).not.toBeNull();
    if (tree === null || scroller === null) {
      return;
    }
    expect(document.querySelector('[data-slot="tree-pinned-headers"]')).toBeNull();
    const rawTriggers = [
      ...document.querySelectorAll<HTMLElement>('[data-slot="disclosure-trigger"]'),
    ];
    expect(rawTriggers.length).toBeGreaterThan(0);
    for (const trigger of rawTriggers) {
      expect(trigger.className).not.toContain("sticky");
    }

    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(mockRect(0));
    const treeRect = vi.spyOn(tree, "getBoundingClientRect").mockReturnValue(mockRect(-300));
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      value: 300,
      writable: true,
    });
    fireEvent.scroll(scroller);

    await expect
      .poll(() => document.querySelector('[data-slot="tree-pinned-headers"]'))
      .not.toBeNull();
    const overlay = document.querySelector<HTMLElement>('[data-slot="tree-pinned-headers"]');
    expect(overlay).not.toBeNull();
    if (overlay === null) {
      return;
    }
    expect(overlay.className).toContain("sticky");
    expect(overlay.className).toContain("top-0");
    expect(overlay.className).toContain("z-canvas-max");
    expect(within(overlay).getByText("磁盘")).toBeInTheDocument();
    expect(within(overlay).getByText("t2i")).toBeInTheDocument();
    const pinnedTrigger = overlay.querySelector<HTMLElement>('[data-tree-pinned="true"]');
    expect(pinnedTrigger).not.toBeNull();
    expect(pinnedTrigger?.getAttribute("aria-hidden")).toBeNull();
    const rowsWrapper = document.querySelector<HTMLElement>('[data-slot="tree-rows"]');
    expect(rowsWrapper?.style.paddingTop).toBe("68px");

    treeRect.mockReturnValue(mockRect(0));
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    await expect.poll(() => document.querySelector('[data-slot="tree-pinned-headers"]')).toBeNull();
  });

  it("快速连续滚动按最后一次位置更新，flatRows 变化后主动重算不残留旧分组", async () => {
    const workflows = [
      ...Array.from({ length: 20 }, (_, index) =>
        row({
          id: `disk-${index}`,
          name: `磁盘工作流 ${index}`,
          source: "disk",
          taskType: "t2i",
        }),
      ),
      ...Array.from({ length: 20 }, (_, index) =>
        row({
          id: `official-${index}`,
          name: `官方工作流 ${index}`,
          source: "official",
          taskType: "t2v",
        }),
      ),
    ];
    const view = render(
      <TooltipProvider delay={0}>
        <WorkflowLibraryList
          onSearchChange={() => undefined}
          onSelect={() => undefined}
          search=""
          workflows={workflows}
        />
      </TooltipProvider>,
    );
    const tree = document.querySelector<HTMLElement>('[role="tree"]');
    const scroller = tree?.closest<HTMLElement>(".overflow-y-auto") ?? null;
    if (tree === null || scroller === null) {
      throw new Error("未找到工作流树滚动容器");
    }
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(mockRect(0));
    vi.spyOn(tree, "getBoundingClientRect").mockReturnValue(mockRect(-900));
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      value: 900,
      writable: true,
    });

    fireEvent.scroll(scroller);
    expect(document.querySelector('[data-slot="tree-pinned-headers"]')).toBeNull();
    await waitFor(() => {
      const overlay = document.querySelector<HTMLElement>('[data-slot="tree-pinned-headers"]');
      if (overlay === null) {
        throw new Error("吸顶浮层尚未渲染");
      }
      expect(within(overlay).getByText("官方")).toBeInTheDocument();
      expect(within(overlay).getByText("t2v")).toBeInTheDocument();
    });

    view.rerender(
      <TooltipProvider delay={0}>
        <WorkflowLibraryList
          onSearchChange={() => undefined}
          onSelect={() => undefined}
          search=""
          workflows={[row({ id: "disk-only", source: "disk", taskType: "t2i" })]}
        />
      </TooltipProvider>,
    );
    await expect.poll(() => document.querySelector('[data-slot="tree-pinned-headers"]')).toBeNull();
  });
});
