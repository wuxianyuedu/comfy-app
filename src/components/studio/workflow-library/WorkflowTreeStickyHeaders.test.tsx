import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, within } from "@testing-library/react";

import { TooltipProvider } from "~/components/ui/tooltip";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { WorkflowLibraryList } from "./WorkflowLibraryList";
import type { WorkflowRow } from "./workflow-library-config";
import { buildFlatRows } from "./WorkflowLibraryListParts";
import { buildWorkflowTree } from "./workflow-tree";
import { buildTreeStickyAncestors, firstVisibleFlatRowIndex } from "./workflow-tree-sticky";

const modeContractsStub = vi.hoisted(() => ({ contracts: [] as Array<ModeContract> }));

vi.mock("~/components/workshop/mode-contract/hooks/use-mode-contracts", () => ({
  useModeContracts: () => modeContractsStub,
}));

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
});

describe("工作流树吸顶浮层", () => {
  it("滚进分组内部后顶部同时显示所属的一级与二级分组，回到顶部不覆盖", () => {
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

    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(mockRect(0));
    vi.spyOn(tree, "getBoundingClientRect").mockReturnValue(mockRect(-300));
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      value: 300,
      writable: true,
    });
    fireEvent.scroll(scroller);

    const overlay = document.querySelector<HTMLElement>('[data-slot="tree-pinned-headers"]');
    expect(overlay).not.toBeNull();
    if (overlay === null) {
      return;
    }
    expect(within(overlay).getByText("磁盘")).toBeInTheDocument();
    expect(within(overlay).getByText("t2i")).toBeInTheDocument();
    expect(overlay.querySelector('[data-tree-pinned="true"]')).not.toBeNull();
  });
});
