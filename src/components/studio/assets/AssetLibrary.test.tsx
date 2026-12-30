import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider } from "~/components/studio/panels/ToastProvider";

import type { AssetLibraryController } from "./hooks/use-asset-library";
import type { AssetFoldersController } from "./hooks/use-asset-folders";
import type { AssetRegeneratePlan } from "~/lib/workshop/asset-regenerate";

afterEach(cleanup);

const io = vi.hoisted(() => ({ downloadUrl: vi.fn() }));
vi.mock("~/lib/browser-io", () => ({ downloadUrl: io.downloadUrl }));

/* 取数层是 tRPC，本文件判的是「目录树版式」的形态与编排 —— 两个 controller
 * hook 都给最小快照（与 HistoryList.test.tsx 同一口径：不测数据流）。 */
let libraryController: AssetLibraryController;
vi.mock("./hooks/use-asset-library", () => ({
  useAssetLibrary: () => libraryController,
  assetGridStyle: () => ({}),
}));

let foldersController: AssetFoldersController;
vi.mock("./hooks/use-asset-folders", () => ({
  useAssetFolders: () => foldersController,
}));

const { AssetLibrary } = await import("./AssetLibrary");

const assetRow = {
  category: "character",
  createdAt: "2026-01-01T00:00:00.000Z",

  hasParams: true,
  /* 列表投影随行下发（ISSUE #6623）：夹具按服务端真实形状给值；无序列元数据 ⇒ null。 */
  spriteFrame: null,
  height: 1024,
  id: "asset-1",
  localPath: "/api/generated/assets/asset-1/out.png",
  mediaType: "image",
  name: "雨夜少女",
  projectId: null,
  prompt: "雨夜",
  scope: "public",
  subdir: "少女",
  width: 1024,
};

const secondAssetRow = {
  ...assetRow,
  id: "asset-2",
  localPath: "/api/generated/assets/asset-2/out.png",
  name: "晨光少年",
};

function baseLibraryController(): AssetLibraryController {
  return {
    cancelRemove: vi.fn(),
    category: "character",
    closeDetail: vi.fn(),
    confirmRemove: vi.fn(() => Promise.resolve(null)),
    confirmRemoveMany: vi.fn(() => Promise.resolve([])),
    debouncedQ: "",
    batchReport: null,
    removingMany: false,
    deleting: false,
    detail: null,
    detailError: null,
    detailId: null,
    detailLoading: false,
    empty: { title: "资产库还是空的", hint: "先去加入" },
    hasMore: false,
    items: [],
    listError: null,
    loadMore: vi.fn(),
    loading: false,
    loadingMore: false,
    openDetail: vi.fn(),
    openRemove: vi.fn(),
    projects: [],
    projectId: null,
    projectRequired: false,
    q: "",
    refresh: vi.fn(),
    regenerateError: null,
    regenerateLoading: false,
    regeneratePlan: null,
    removeTarget: null,
    retryDetail: vi.fn(),
    retryRegenerate: vi.fn(),
    retryList: vi.fn(),
    scope: "public",
    selectFolder: vi.fn(),
    setProjectId: vi.fn(),
    setQ: vi.fn(),
    setScope: vi.fn(),
    setSize: vi.fn(),
    size: "standard",
    subdirPath: null,
    switchCategory: vi.fn(),
    total: 0,
    uploadFiles: vi.fn(() => Promise.resolve({ failed: [], ok: 0 })),
    uploading: false,
  };
}

function baseFoldersController(): AssetFoldersController {
  return {
    categoryTotals: { character: 1 },
    createFolder: vi.fn(() => "新建目录"),
    deleteFolder: vi.fn(() => true),
    error: null,
    loading: false,
    moveAsset: vi.fn(() => Promise.resolve(true)),
    moveAssets: vi.fn(() => Promise.resolve({ failed: 0, moved: [] })),
    pending: false,
    renameFolder: vi.fn(() => Promise.resolve("少女2")),
    retry: vi.fn(),
    treesByCategory: {
      character: [{ children: [], count: 1, depth: 0, name: "少女", path: "少女" }],
    },
  };
}

function libraryView() {
  return (
    <ToastProvider>
      <AssetLibrary />
    </ToastProvider>
  );
}

describe("AssetLibrary —— 目录树版式（ISSUE #4943）", () => {
  it("归属筛选只剩公共 / 项目两档，不再出现「全部」", () => {
    libraryController = baseLibraryController();
    foldersController = baseFoldersController();
    render(libraryView());
    const group = screen.getByRole("radiogroup", { name: "按归属筛选" });
    const radios = group.querySelectorAll("[role='radio'], [aria-checked]");
    expect(radios.length).toBe(2);
    expect(group.textContent).toContain("公共资产");
    expect(group.textContent).toContain("项目资产");
    expect(group.textContent).not.toContain("全部");
  });

  it("左栏是目录树（分类根 + 子目录），右栏是搜索与资产网格", () => {
    libraryController = { ...baseLibraryController(), items: [assetRow] };
    foldersController = baseFoldersController();
    render(libraryView());
    /* 分类根在左栏（aria-label 的 nav 里） */
    expect(screen.getByRole("navigation", { name: "资产目录树" })).toBeTruthy();
    expect(document.querySelector('[data-folder-path="少女"]')).not.toBeNull();
    /* 右栏搜索框与资产卡 */
    expect(screen.getByRole("textbox", { name: "搜索资产" })).toBeTruthy();
    expect(document.querySelector("[data-asset-id='asset-1']")).not.toBeNull();
  });

  it("资产卡挂了移动入口（onMove 打开选择弹窗）", () => {
    libraryController = { ...baseLibraryController(), items: [assetRow] };
    foldersController = baseFoldersController();
    render(libraryView());
    expect(screen.getByRole("button", { name: "移动 雨夜少女 到其他目录" })).toBeTruthy();
  });

  it("大小滑块在工具栏内，不再浮在右下角与执行总控抢位置（#5914）", () => {
    libraryController = baseLibraryController();
    foldersController = baseFoldersController();
    render(libraryView());
    const group = screen.getByRole("group", { name: "调整资产卡片大小" });
    expect(group.closest('[data-asset-toolbar="true"]')).not.toBeNull();
    expect(group.className).not.toContain("absolute");
  });

  it("空态区分「还没加过资产」与「当前筛选下没有」", () => {
    libraryController = baseLibraryController();
    foldersController = baseFoldersController();
    render(libraryView());
    expect(screen.getByText("资产库还是空的")).toBeTruthy();
  });

  it("空态给上传与去历史入口；项目档同样可上传（FR-AL-04）", () => {
    const onOpenHistory = vi.fn();
    libraryController = baseLibraryController();
    foldersController = baseFoldersController();
    const { rerender } = render(
      <ToastProvider>
        <AssetLibrary onOpenHistory={onOpenHistory} />
      </ToastProvider>,
    );
    expect(screen.getAllByRole("button", { name: "上传文件" }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "去历史页挑结果" }));
    expect(onOpenHistory).toHaveBeenCalledTimes(1);

    libraryController = { ...baseLibraryController(), scope: "project" };
    rerender(
      <ToastProvider>
        <AssetLibrary onOpenHistory={onOpenHistory} />
      </ToastProvider>,
    );
    expect(screen.getAllByRole("button", { name: "上传文件" }).length).toBeGreaterThan(0);
    expect(screen.getByText("拖入后可选归属与所属项目")).toBeTruthy();
    expect(screen.queryByText("项目资产请从历史页加入")).toBeNull();
  });

  it("详情点「用此参数生成」→ 关闭详情并交给工作区预填通道（FR-AL-04）", () => {
    const onRegenerateToModelTest = vi.fn();
    const closeDetail = vi.fn();
    const plan: AssetRegeneratePlan = {
      assetId: "asset-1",
      canRegenerate: true,
      fields: [
        {
          id: "prompt",
          label: "正向提示词",
          nextValue: "雨夜",
          snapshotValue: "雨夜",
          status: "same",
        },
      ],
      kind: "image",
      mode: "T2I",
      newSeed: 43,
      newSeedPrefill: {
        inputs: { prompt: "雨夜", seed: "43" },
        mode: "T2I",
        sourceAssetId: "asset-1",
        sourceAssetName: "雨夜少女",
        warnings: [],
      },
      prefill: {
        inputs: { prompt: "雨夜", seed: "42" },
        mode: "T2I",
        sourceAssetId: "asset-1",
        sourceAssetName: "雨夜少女",
        warnings: [],
      },
      unmatched: [],
      unmatchedMessage: null,
      warnings: [],
      workflowFound: true,
      workflowId: "wf-1",
      workflowMessage: null,
      workflowName: "flux-dev",
    };
    libraryController = {
      ...baseLibraryController(),
      closeDetail,
      detail: {
        category: "character",
        createdAt: new Date(0),
        height: 1024,
        id: "asset-1",
        localPath: assetRow.localPath,
        mediaType: "image",
        name: assetRow.name,
        negativePrompt: null,
        params: { prompt: "雨夜", seed: 42 },
        projectId: null,
        prompt: "雨夜",
        scope: "public",
        sourceTaskId: null,
        subdir: "少女",
        userId: "user-a",
        width: 1024,
        workflowName: "flux-dev",
      },
      detailId: "asset-1",
      items: [assetRow],
      regeneratePlan: plan,
    };
    foldersController = baseFoldersController();
    render(
      <ToastProvider>
        <AssetLibrary onRegenerateToModelTest={onRegenerateToModelTest} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "用此参数生成" }));
    expect(closeDetail).toHaveBeenCalledTimes(1);
    expect(onRegenerateToModelTest).toHaveBeenCalledWith(plan.prefill);
  });
});

describe("资产库页面宽度契约（ISSUE #5002）", () => {
  it("内容区用 full 档，目录树贴齐左边距，不再被居中窄栏推到中间", () => {
    const code = readFileSync(
      path.join(process.cwd(), "src/components/studio/assets/AssetLibrary.tsx"),
      "utf8",
    );
    expect(code).toMatch(/<DocumentFrame[\s\S]*?width="full"/);
    expect(code).not.toMatch(/width="wide"/);
  });
});

describe("资产库多选与批量动作（#5811）", () => {
  it("选择已加载 → 批量条列出数量；取消选择即清空", () => {
    libraryController = { ...baseLibraryController(), items: [assetRow, secondAssetRow] };
    foldersController = baseFoldersController();
    render(libraryView());

    fireEvent.click(screen.getByRole("button", { name: /^选择已加载的/ }));
    expect(screen.getByText("已选 2 份资产")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "取消选择" }));
    expect(screen.queryByText(/已选 \d+ 份资产/)).toBeNull();
  });

  it("批量下载对选中的本地文件逐个调用 downloadUrl", () => {
    libraryController = { ...baseLibraryController(), items: [assetRow, secondAssetRow] };
    foldersController = baseFoldersController();
    io.downloadUrl.mockClear();
    render(libraryView());

    fireEvent.click(screen.getByRole("button", { name: /^选择已加载的/ }));
    fireEvent.click(screen.getByRole("button", { name: "批量下载" }));
    expect(io.downloadUrl).toHaveBeenCalledTimes(2);
    expect(io.downloadUrl).toHaveBeenCalledWith(assetRow.localPath, assetRow.name);
  });

  it("批量移动弹窗写清数量，批量删除确认列出数量", () => {
    libraryController = { ...baseLibraryController(), items: [assetRow, secondAssetRow] };
    foldersController = baseFoldersController();
    render(libraryView());

    fireEvent.click(screen.getByRole("button", { name: /^选择已加载的/ }));
    fireEvent.click(screen.getByRole("button", { name: "批量移动" }));
    expect(screen.getByText("移动 2 份资产")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    fireEvent.click(screen.getByRole("button", { name: "批量删除" }));
    expect(screen.getByText(/即将删除选中的 2 份资产/)).toBeTruthy();
  });
});

describe("资产库项目档 / 分页 / 刷新失败", () => {
  it("项目档未选项目时显示「请先选择所属项目」，不渲染资产卡", () => {
    libraryController = {
      ...baseLibraryController(),
      items: [],
      projectRequired: true,
      scope: "project",
    };
    foldersController = baseFoldersController();
    render(libraryView());
    expect(screen.getByText("请先选择所属项目")).toBeTruthy();
    expect(document.querySelector("[data-asset-id='asset-1']")).toBeNull();
  });

  it("项目档工具栏给项目下拉，选定项目回调 setProjectId", () => {
    const setProjectId = vi.fn();
    libraryController = {
      ...baseLibraryController(),
      projectId: null,
      projects: [
        { id: "proj-1", name: "项目一" },
        { id: "proj-2", name: "项目二" },
      ],
      scope: "project",
      setProjectId,
    };
    foldersController = baseFoldersController();
    render(libraryView());
    const select = screen.getByLabelText("选择项目");
    expect(select.textContent).toContain("项目二");
    fireEvent.change(select, { target: { value: "proj-2" } });
    expect(setProjectId).toHaveBeenCalledWith("proj-2");
  });

  it("已加载计数 + 「加载更多」调用 loadMore；loadingMore 时按钮禁用", () => {
    const loadMore = vi.fn();
    libraryController = {
      ...baseLibraryController(),
      hasMore: true,
      items: [assetRow],
      loadMore,
      total: 200,
    };
    foldersController = baseFoldersController();
    render(libraryView());
    expect(screen.getByTestId("asset-pagination-status").textContent).toContain(
      "已加载 1 / 共 200 份",
    );
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    expect(loadMore).toHaveBeenCalledTimes(1);
    cleanup();

    libraryController = { ...libraryController, loadingMore: true };
    render(libraryView());
    expect(screen.getByRole("button", { name: "加载中…" })).toBeDisabled();
  });

  it("刷新失败但旧数据仍在：显示非阻塞错误条，点重试调用 retryList", () => {
    const retryList = vi.fn();
    libraryController = {
      ...baseLibraryController(),
      items: [assetRow],
      listError: "连接被拒绝",
      retryList,
      total: 1,
    };
    foldersController = baseFoldersController();
    render(libraryView());
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("刷新资产列表失败");
    expect(alert.textContent).toContain("连接被拒绝");
    /* 旧数据保留在屏幕上 */
    expect(document.querySelector("[data-asset-id='asset-1']")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(retryList).toHaveBeenCalledTimes(1);
  });
});
