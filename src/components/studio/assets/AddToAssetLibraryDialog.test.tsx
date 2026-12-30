/**
 * AddToAssetLibraryDialog 的三条视图契约（#5983）：
 *   P1-a 入库对象在确认前可见（工作流名 + 预计张数 / 批量前 3 条 + 共 N 条）；
 *   P1-b 项目档在「没有可用项目」时不再是一条 disabled 死路，给原因 + 改选公共资产；
 *   P2-b 主按钮的 FolderPlus 图标回到 size-4（16px），与 Check 同档。
 *
 * 弹窗的 hooks（项目列表 / 入库动作）全部替身化，只断言用户可见结果。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { TaskItem } from "../history/history-types";

/* 可控的项目列表：默认空，P1-b 用例即按「无项目」渲染。 */
let projects: Array<{ id: string; name: string }> = [];
vi.mock("~/components/studio/hooks/use-sidebar-projects", () => ({
  useSidebarProjects: () => projects,
}));

let pending = false;
vi.mock("./hooks/use-asset-library", () => ({
  useAddToAssetLibrary: () => ({
    addManyToLibrary: vi.fn(() => Promise.resolve({ failed: [], ok: 0 })),
    addFromCandidate: vi.fn(() => Promise.resolve(true)),
    addToLibrary: vi.fn(() => Promise.resolve(true)),
    get pending() {
      return pending;
    },
  }),
}));

vi.mock("./hooks/use-add-many-candidates", () => ({
  useAddManyCandidates: () => ({
    addManyCandidates: vi.fn(() => Promise.resolve({ failed: [], ok: 0 })),
  }),
}));

import { AddToAssetLibraryDialog } from "./AddToAssetLibraryDialog";

afterEach(() => {
  cleanup();
  projects = [];
  pending = false;
});

function task(over: Partial<TaskItem> = {}): TaskItem {
  /* TaskItem 必填列齐，直接构造，不做 `as TaskItem` 窄化断言。 */
  const base: TaskItem = {
    cover: null,
    createdAt: "1970-01-01T00:00:00.000Z",
    id: "t1",
    outputCount: 4,
    prompt: "",
    status: "SUCCEEDED",
    type: "image",
    workflowName: "文生图 · 街景",
  };
  return { ...base, ...over };
}

describe("AddToAssetLibraryDialog — 入库对象确认前可见（#5983 P1-a）", () => {
  it("单任务：摘要给工作流名 + 预计入库张数", () => {
    render(<AddToAssetLibraryDialog onClose={vi.fn()} task={task()} />);
    const summary = screen.getByTestId("asset-target-summary");
    expect(summary.textContent).toContain("文生图 · 街景");
    expect(summary.textContent).toContain("预计入库 4 张");
  });

  it("批量：前 3 条工作流名 + 共 N 条 + 预计张数，不只写在按钮里", () => {
    const tasks = [
      task({ id: "t1", workflowName: "A", outputCount: 2 }),
      task({ id: "t2", workflowName: "B", outputCount: 2 }),
      task({ id: "t3", workflowName: "C", outputCount: 2 }),
      task({ id: "t4", workflowName: "D", outputCount: 2 }),
    ];
    render(<AddToAssetLibraryDialog onClose={vi.fn()} tasks={tasks} />);
    const summary = screen.getByTestId("asset-target-summary");
    /* 前 3 条具名，第 4 条折进「等 · 共 4 条」。 */
    expect(summary.textContent).toContain("A");
    expect(summary.textContent).toContain("B");
    expect(summary.textContent).toContain("C");
    expect(summary.textContent).toContain("等");
    expect(summary.textContent).toContain("共 4 条");
    expect(summary.textContent).toContain("预计入库 8 张");
  });
});

describe("AddToAssetLibraryDialog — 无可用项目不再是死路（#5983 P1-b）", () => {
  it("切到项目档且无项目：给原因与「改选公共资产」出口，点击后回到公共档", () => {
    projects = [];
    render(<AddToAssetLibraryDialog onClose={vi.fn()} task={task()} />);
    /* 默认公共档；点到「项目资产」触发空项目分支。 */
    fireEvent.click(screen.getByText("项目资产"));
    expect(screen.getByText(/当前没有可选项目/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "改选公共资产" }));
    expect(screen.queryByText(/当前没有可选项目/)).toBeNull();
  });
});

describe("AddToAssetLibraryDialog — 图标档位（#5983 P2-b）", () => {
  it("主按钮的 FolderPlus 用 size-4（16px），与 Check 同档", () => {
    render(<AddToAssetLibraryDialog onClose={vi.fn()} task={task()} />);
    const svg = screen.getByRole("button", { name: /加入资产库/ }).querySelector("svg");
    expect(svg?.getAttribute("class") ?? "").toContain("size-4");
  });
});

describe("AddToAssetLibraryDialog — 批量模式 / 项目校验 / 子目录校验", () => {
  it("只有 taskIds 的批量也能打开弹窗并按条数汇总", () => {
    render(<AddToAssetLibraryDialog onClose={vi.fn()} taskIds={["t1", "t2"]} />);
    expect(screen.getByTestId("asset-target-summary").textContent).toContain("共 2 条");
    expect(screen.getByRole("button", { name: "加入资产库（2 条）" })).toBeTruthy();
  });

  it("只有 candidates 的批量也能打开弹窗，预计张数按候选条数计", () => {
    render(
      <AddToAssetLibraryDialog
        candidates={[
          {
            category: "character",
            prompt: "甲",
            sourceUrl: "https://example.com/a.png",
            workflowName: "脸库 A",
          },
          {
            category: "character",
            prompt: "乙",
            sourceUrl: "https://example.com/b.png",
            workflowName: "脸库 B",
          },
        ]}
        onClose={vi.fn()}
      />,
    );
    const summary = screen.getByTestId("asset-target-summary");
    expect(summary.textContent).toContain("脸库 A");
    expect(summary.textContent).toContain("共 2 条");
    expect(summary.textContent).toContain("预计入库 2 张");
  });

  it("批量模式下项目档同样要求选定项目，未选时主按钮禁用", () => {
    projects = [{ id: "proj-a", name: "项目 A" }];
    render(
      <AddToAssetLibraryDialog
        onClose={vi.fn()}
        tasks={[task({ id: "t1" }), task({ id: "t2" })]}
      />,
    );
    const submit = screen.getByRole("button", { name: "加入资产库（2 条）" });
    expect(submit).not.toBeDisabled();
    fireEvent.click(screen.getByText("项目资产"));
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("选择所属项目"), { target: { value: "proj-a" } });
    expect(submit).not.toBeDisabled();
  });

  it("子目录非法时提交前拦截并显示错误", () => {
    render(<AddToAssetLibraryDialog onClose={vi.fn()} task={task()} />);
    fireEvent.change(screen.getByLabelText("子目录（可选）"), { target: { value: "../逃逸" } });
    expect(screen.getByRole("alert").textContent).toContain("子目录路径不合法");
    expect(screen.getByRole("button", { name: /加入资产库/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("子目录（可选）"), { target: { value: "角色 / 主角" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: /加入资产库/ })).not.toBeDisabled();
  });
});
