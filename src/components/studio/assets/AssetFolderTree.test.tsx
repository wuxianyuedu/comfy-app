import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { FolderNode } from "~/lib/media/asset-folders";

import { ASSET_DRAG_MIME } from "./asset-drag";
import { AssetFolderTree } from "./AssetFolderTree";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const callbacks = {
  onCreateFolder: vi.fn(),
  onDeleteFolder: vi.fn(),
  onRenameFolder: vi.fn(),
  onSelectCategory: vi.fn(),
  onSelectFolder: vi.fn(),
};

/** 两级目录 + 一个空叶子目录：判删除按钮的开放条件、计数与选中态。 */
const tree: Array<FolderNode> = [
  {
    children: [{ children: [], count: 1, depth: 1, name: "活泼", path: "少女/活泼" }],
    count: 2,
    depth: 0,
    name: "少女",
    path: "少女",
  },
  { children: [], count: 0, depth: 0, name: "御姐", path: "御姐" },
];

function renderTree(overrides: Partial<Parameters<typeof AssetFolderTree>[0]> = {}) {
  return render(
    <AssetFolderTree
      category="character"
      categoryTotals={{ character: 2, reference: 0 }}
      loading={false}
      subdirPath={null}
      treesByCategory={{ character: tree, reference: [] }}
      {...callbacks}
      {...overrides}
    />,
  );
}

describe("AssetFolderTree —— 目录树视图", () => {
  it("八个固定分类作根节点，带资产总数角标", () => {
    renderTree();
    for (const label of ["参考素材", "场景", "分镜", "风格", "角色", "特效", "文档", "音乐"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    const characterRoot = document.querySelector('[data-category="character"]');
    expect(characterRoot?.textContent).toContain("2");
  });

  it("选中的分类根带 aria-current；点击分类根回调 onSelectCategory", () => {
    renderTree();
    const characterRoot = document.querySelector('[data-category="character"]');
    expect(characterRoot?.getAttribute("aria-current")).toBe("true");
    const referenceRoot = document.querySelector('[data-category="reference"]');
    expect(referenceRoot?.getAttribute("aria-current")).toBeNull();
    fireEvent.click(referenceRoot!);
    expect(callbacks.onSelectCategory).toHaveBeenCalledWith("reference");
  });

  it("目录行渲染名称与子树计数；点击目录回调 onSelectFolder（路径）", () => {
    renderTree();
    const shaoNv = document.querySelector('[data-folder-path="少女"]');
    expect(shaoNv?.textContent).toContain("少女");
    expect(shaoNv?.textContent).toContain("2"); // 子树和（含 活泼 的 1）
    fireEvent.click(shaoNv!);
    expect(callbacks.onSelectFolder).toHaveBeenCalledWith("少女");
    const huoPo = document.querySelector('[data-folder-path="少女/活泼"]');
    expect(huoPo?.textContent).toContain("1");
  });

  it("删除按钮只对「空且无下级」的目录开放；重命名每级都有", () => {
    renderTree();
    expect(screen.getByRole("button", { name: "删除空目录 御姐" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "删除空目录 少女" })).toBeNull();
    expect(screen.getByRole("button", { name: "重命名目录 少女" })).toBeTruthy();
  });

  it("拖入多选资产到目录 → onDropAssets(ids, path)（#5811）", () => {
    const onDropAssets = vi.fn();
    renderTree({ onDropAssets });
    const dataTransfer = new DataTransfer();
    dataTransfer.setData(ASSET_DRAG_MIME, JSON.stringify(["a", "b"]));
    const target = document.querySelector('[data-drop-path="少女"]');
    if (!(target instanceof Element)) {
      throw new TypeError("目录行没有渲染出来");
    }
    fireEvent.drop(target, { dataTransfer });
    expect(onDropAssets).toHaveBeenCalledWith(["a", "b"], "少女");
  });

  it("只有选中的节点底部常驻一条「新建子目录」行（#5915）", () => {
    renderTree();
    expect(screen.getAllByText("新建子目录")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "在 角色 下新建子目录" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "在 角色 下新建子目录" }));
    expect(callbacks.onCreateFolder).toHaveBeenCalledWith(null);
  });

  it("每个未选中的分类都有带分类名的 hover 新建入口（#5915）", () => {
    renderTree();
    for (const label of ["参考素材", "场景", "分镜", "风格", "特效", "文档", "音乐"]) {
      expect(screen.getByRole("button", { name: `在 ${label} 分类下新建目录` })).toBeTruthy();
    }
    /* 选中的分类由底部那条有形入口承担，不再重复一颗图标按钮。 */
    expect(screen.queryByRole("button", { name: "在 角色 分类下新建目录" })).toBeNull();
  });

  it("目录行的 hover 新建入口携带父路径（每级都有）", () => {
    renderTree();
    fireEvent.click(screen.getByRole("button", { name: "在 少女 下新建子目录" }));
    expect(callbacks.onCreateFolder).toHaveBeenCalledWith("少女");
    fireEvent.click(screen.getByRole("button", { name: "在 活泼 下新建子目录" }));
    expect(callbacks.onCreateFolder).toHaveBeenCalledWith("少女/活泼");
  });

  it("选中目录后常驻行移到该目录下，重命名 / 删除入口仍在（#5915）", () => {
    renderTree({ subdirPath: "少女" });
    expect(screen.getAllByText("新建子目录")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "在 少女 下新建子目录" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "在 角色 下新建子目录" })).toBeNull();
    expect(screen.getByRole("button", { name: "重命名目录 少女" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "删除空目录 御姐" })).toBeTruthy();
  });

  it("选中目录带高亮（u-selection）；选中分类根时目录不高亮", () => {
    const { unmount } = renderTree({ subdirPath: "少女" });
    const shaoNv = document.querySelector('[data-folder-path="少女"]');
    expect(shaoNv?.parentElement?.className).toContain("u-selection");
    unmount();
    renderTree({ subdirPath: null });
    const characterRoot = document.querySelector('[data-category="character"]');
    expect(characterRoot?.className).toContain("u-selection");
  });

  it("加载中给骨架（role=status），不出目录行", () => {
    renderTree({ loading: true });
    expect(screen.getByRole("status")).toBeTruthy();
    expect(document.querySelector('[data-folder-path="少女"]')).toBeNull();
  });

  it("目录名 / 分类名走可看全文的载体，行内图标统一 16px（#5929）", () => {
    renderTree();
    for (const label of ["角色", "少女"]) {
      const name = screen.getByText(label);
      expect(name.tagName).toBe("SPAN");
      expect(name.className).toContain("truncate");
    }
    /* 只数本树自己的行内图标；Disclosure 的 chevron 走基元尺寸，不在本单手改范围。 */
    const icons = [...document.querySelectorAll('nav[aria-label="资产目录树"] svg[data-icon]')];
    expect(icons.length).toBeGreaterThan(0);
    expect(icons.every((icon) => icon.getAttribute("class")?.includes("size-4"))).toBe(true);
  });
});
