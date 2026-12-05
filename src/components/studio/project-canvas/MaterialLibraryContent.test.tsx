// 素材库内容区：条目动作可达性、搜索空态出口（#5955）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { MaterialItem } from "~/lib/media/materials-client";
import type { MaterialLibraryController } from "./hooks/use-material-library";

import { MaterialLibraryContent } from "./MaterialLibraryContent";

afterEach(cleanup);

const ITEM: MaterialItem = {
  folder: "",
  folderName: "未分类",
  id: "material-1",
  kind: "image",
  name: "参考图.png",
  scope: "project",
  size: 1024,
  updatedAt: "2026-12-05T00:00:00.000Z",
  url: "/api/materials/material-1",
};

function makeController(
  overrides: Partial<MaterialLibraryController> = {},
): MaterialLibraryController {
  return {
    breadcrumbSegments: [],
    enterFolder: vi.fn(),
    error: null,
    folder: null,
    folders: [],
    items: [],
    loading: false,
    refresh: vi.fn(),
    remove: vi.fn(() => Promise.resolve()),
    scope: "project",
    search: "",
    searching: false,
    setScope: vi.fn(),
    setSearch: vi.fn(),
    showItems: true,
    upload: vi.fn(() => Promise.resolve()),
    uploading: false,
    ...overrides,
  };
}

describe("MaterialLibraryContent", () => {
  it("搜索无结果时说明原因，并给「清空搜索」出口", () => {
    const setSearch = vi.fn();
    render(
      <MaterialLibraryContent
        c={makeController({ items: [], searching: true, setSearch })}
        display="grid"
        onOpenUploadPicker={vi.fn()}
      />,
    );

    expect(screen.getByText("没有匹配的素材")).toBeTruthy();
    expect(screen.getByText(/试试更短的关键词/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清空搜索" }));
    expect(setSearch).toHaveBeenCalledWith("");
  });

  it("网格条目动作在键盘聚焦与触屏下都显形（不再 hidden）", () => {
    const { container } = render(
      <MaterialLibraryContent
        c={makeController({ items: [ITEM] })}
        display="grid"
        onOpenUploadPicker={vi.fn()}
        onUse={vi.fn()}
      />,
    );

    const actions = container.querySelector('[data-material-actions="true"]');
    expect(actions).not.toBeNull();
    expect(actions?.className).toContain("group-focus-within:opacity-100");
    expect(actions?.className).toContain("[@media(hover:none)]:opacity-100");
    expect(actions?.className).not.toContain("hidden");
    expect(screen.getByRole("button", { name: "删除" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "加入画布" })).toBeTruthy();
  });

  it("加载态骨架与真实内容同形：display 分网格/列表，不固定 5 行列表骨架", () => {
    const { rerender } = render(
      <MaterialLibraryContent
        c={makeController({ loading: true })}
        display="grid"
        gridColsClass="grid-cols-3"
        onOpenUploadPicker={vi.fn()}
      />,
    );
    expect(screen.getByRole("status", { name: "加载素材" }).className).toContain("grid-cols-3");
    expect(screen.queryByText("暂无内容")).toBeNull();

    rerender(
      <MaterialLibraryContent
        c={makeController({ loading: true })}
        display="list"
        onOpenUploadPicker={vi.fn()}
      />,
    );
    expect(screen.getByRole("status", { name: "加载素材" })).toBeTruthy();
  });

  it("列表条目动作同样可聚焦、可触屏，且下载仍在动作组内", () => {
    const { container } = render(
      <MaterialLibraryContent
        c={makeController({ items: [ITEM] })}
        display="list"
        onOpenUploadPicker={vi.fn()}
        onUse={vi.fn()}
      />,
    );

    const actions = container.querySelector('[data-material-actions="true"]');
    expect(actions).not.toBeNull();
    expect(actions?.className).toContain("group-focus-within:opacity-100");
    expect(actions?.className).toContain("[@media(hover:none)]:pointer-events-auto");
    expect(screen.getByRole("button", { name: "删除" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "下载" })).toBeTruthy();
  });
});
