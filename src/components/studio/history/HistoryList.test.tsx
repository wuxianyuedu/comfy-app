import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToastProvider } from "~/components/studio/panels/ToastProvider";

import { FILTERS, HISTORY_TASK_STATUSES } from "./history-types";

afterEach(cleanup);

/* 筛选控件的回调给可断言的稳定句柄（mock 工厂会被提升，用 vi.hoisted 带出来）。 */
const historyFilterSetters = vi.hoisted(() => ({
  clearFilters: vi.fn(),
  setDateRange: vi.fn(),
  setKeyword: vi.fn(),
  setMediaFilter: vi.fn(),
  setProjectFilter: vi.fn(),
}));

/* 取数层是 tRPC + 轮询，本文件判的是**筛选那一排的形态**，
 * 不是数据流 —— 所以 controller hook 直接给一份最小快照。
 * 失败档（#5697）要能按用例改档，故快照做成**可变**的（每个用例自己摆）。 */
/** 一条最小任务行（列表组里用；卡片要读它的 id / 状态 / 提示词）。 */
const oneTask = {
  id: "t-1",
  type: "T2I",
  workflowName: "wf",
  status: "SUCCEEDED",
  prompt: "一只猫",
  createdAt: "2026-01-01T00:00:00Z",
  cover: null,
};

const controllerStub = {
  filter: "ALL" as string,
  counts: { ALL: 3, SUCCEEDED: 1 },
  sort: "newest" as string,
  loading: false,
  filteredCount: 0,
  visibleTotal: 0,
  visibleGroups: [] as Array<{ items: Array<unknown>; key: string }>,
  progressMap: {} as Record<string, number>,
  canLoadMore: false,
  empty: { title: "暂无任务", hint: "" },
  /* 筛选控件（#5706）：hasActiveFilters=true 让空态也给「清除筛选」出口。 */
  ...historyFilterSetters,
  dateRange: "all" as string,
  hasActiveFilters: true,
  keyword: "",
  mediaFilter: "all" as string,
  projectFilter: "",
  projects: [{ id: "proj-1", name: "项目一" }],
  /* 失败档（#5697） */
  listError: null as string | null,
  listUnreachable: false,
  hasLoadedTasks: false,
  detailError: null as string | null,
  detailMissing: false,
  isRetrying: () => false,
  isRowBusy: () => false,
  /* 批量选择与操作（#5704） */
  batch: {
    busy: false,
    cancelDelete: vi.fn(),
    confirmDelete: vi.fn(),
    copySelected: vi.fn(),
    noteResult: vi.fn(),
    openFolders: vi.fn(),
    pendingDelete: false,
    removeSelected: vi.fn(),
    report: null as { action: string; failed: Array<unknown>; ok: number } | null,
  },
  selection: {
    clear: vi.fn(),
    count: 0,
    ids: new Set<string>(),
    isSelected: () => false,
    keepOnly: vi.fn(),
    selectFiltered: vi.fn(),
    selectLoaded: vi.fn(),
    toggle: vi.fn(),
  },
  switchFilter: vi.fn(),
  setSort: vi.fn(),
  refresh: vi.fn(),
  retryList: vi.fn(),
  retryDetail: vi.fn(),
  loadMore: vi.fn(),
  openDetail: vi.fn(),
  closeDetail: vi.fn(),
  cancel: vi.fn(),
  retry: vi.fn(),
  remove: vi.fn(),
  removeTarget: null as string | null,
  confirmRemove: vi.fn(),
  cancelRemove: vi.fn(),
  detailId: null as string | null,
  detail: null,
  detailLoading: false,
  workflowIO: null,
  modeContracts: [],
};

beforeEach(() => {
  controllerStub.filter = "ALL";
  controllerStub.loading = false;
  controllerStub.filteredCount = 0;
  controllerStub.visibleTotal = 0;
  controllerStub.visibleGroups = [];
  controllerStub.listError = null;
  controllerStub.listUnreachable = false;
  controllerStub.hasLoadedTasks = false;
  controllerStub.detailError = null;
  controllerStub.detailMissing = false;
  controllerStub.removeTarget = null;
  controllerStub.batch.pendingDelete = false;
  controllerStub.selection.count = 0;
});

vi.mock("./hooks/use-history-list", () => ({
  useHistoryList: () => controllerStub,
}));

const { HistoryList } = await import("./HistoryList");

/* 入库弹窗自带 tRPC 取数（ISSUE #4868），本文件判的是筛选形态 —— 按同一条
 * 「不测数据流」的边界 mock 成空壳（弹窗自身的行为在 asset 侧的用例里）。 */
vi.mock("~/components/studio/assets/AddToAssetLibraryDialog", () => ({
  AddToAssetLibraryDialog: () => null,
}));

/* 用**真** `ToastProvider` 包一层（与 `FilmStudio.test.tsx` /
 * `WorksGallery.test.tsx` 同口径）：本屏常挂 `HistoryDetailModal`，
 * 它的详情动作走提示通道 —— mock 掉 provider 就等于不测这条链路了。 */
function renderList() {
  const noop = vi.fn();
  return (
    <ToastProvider>
      {/* 「重试」的落点回调（#4841）由父级注入 —— 本文件判的是筛选形态，给空实现。 */}
      <HistoryList onReprintToModelTest={noop} />
    </ToastProvider>
  );
}

/** 历史页状态筛选那排的回归判据（ISSUE #1925）。用户截图里五枚筛选在深浅两套主题下都读不出选中态：
 * 选中档写的 `bg-primary-solid` 是 Button 的 variant 轴取值、不是 className 类，样式表无此规则，
 * 于是无底色、白字压页面底色；计数徽标 `bg-subtle5` 同源不存在。
 * 钉三件事：① 不再出现这两个幽灵类名；② 筛选项走 ui/select-chip 的 aria-checked 选中态；
 * ③ 状态圆点颜色来自语义 tone，不是 FilterDef 里写死的类名字面量。 */
describe("HistoryList 文档列几何（#5604 / #5606）", () => {
  it("加载骨架高来自 `estimateHistoryRowHeight(hoverReveal)`，不再写死 `h-24`", () => {
    controllerStub.loading = true;
    const { container } = render(renderList());
    const status = screen.getByRole("status", { name: "加载中" });
    const skeletons = status.querySelectorAll('[data-slot="skeleton"]');
    expect(skeletons.length).toBe(4);
    expect(skeletons[0]).toHaveStyle({ height: "242px" });
    expect(container.innerHTML).not.toContain("h-24 rounded-xl");
  });

  it("用不封顶宽度档，网格吃满可用宽度（#5604）", () => {
    render(renderList());
    const column = document.querySelector<HTMLElement>(
      '[data-view-container="document"] [data-document-scroll] > div',
    );
    expect(column?.className).toContain("max-w-none");
  });

  it("底部留出执行总控的停靠安全区（#5914）", () => {
    render(renderList());
    const column = document.querySelector<HTMLElement>(
      '[data-view-container="document"] [data-document-scroll] > div',
    );
    expect(column?.className).toContain("pb-24");
  });

  it("筛选 / 显示偏好这一行独立吸顶，背景铺满左右内边距（#5606）", () => {
    render(renderList());
    /* 用 data 属性找吸顶容器：筛选行内后来加了「关键词 / 项目 / 媒体 / 日期」
     * 那一排（#5706），DOM 层级不再是「radiogroup 的直接父级」—— 判「是不是
     * 同一个吸顶容器」比数 parentElement 稳。 */
    const sticky = screen
      .getByLabelText("按状态筛选任务")
      .closest<HTMLElement>('[data-sticky-filters="true"]');
    expect(sticky?.dataset["stickyFilters"]).toBe("true");
    expect(sticky?.className).toContain("sticky");
    expect(sticky?.className).toContain("top-0");
    expect(sticky?.className).toContain("-mx-4");
  });
});

describe("HistoryList 状态筛选（ISSUE #1925）", () => {
  it("不再使用那两个不存在的类名", () => {
    render(renderList());
    const html = document.body.innerHTML;
    expect(html).not.toContain("bg-primary-solid");
    expect(html).not.toContain("bg-subtle5");
  });

  it("筛选项是单选语义的 radiogroup，选中项经 aria-checked 表达", () => {
    render(renderList());
    const group = screen.getByRole("radiogroup", { name: "按状态筛选任务" });
    expect(group).toBeTruthy();

    /* 本文件只判状态筛选那一排：显示偏好（每行列数）也是 radiogroup，
     * 所以按容器收窄，别把两组单选混在一起数。 */
    const radios = within(group).getAllByRole("radio");
    expect(radios).toHaveLength(FILTERS.length);
    // 当前筛选是 ALL —— 恰好一枚被勾选。
    const checked = radios.filter((el) => el.getAttribute("aria-checked") === "true");
    expect(checked).toHaveLength(1);
    expect(checked[0]?.textContent).toContain("全部");
  });

  it("选中档自带四层（底色 / 字色 / 描边 / 字重），不靠单一底色", () => {
    render(renderList());
    const group = screen.getByRole("radiogroup", { name: "按状态筛选任务" });
    const checked = within(group)
      .getAllByRole("radio")
      .find((el) => el.getAttribute("aria-checked") === "true")!;
    for (const layer of [
      "aria-checked:bg-ink/10",
      "aria-checked:text-ink",
      "aria-checked:border-selection-edge",
      "aria-checked:font-semibold",
    ]) {
      expect(checked.className).toContain(layer);
    }
    /* 悬停值必须钉回常态 —— 否则 Button 的默认悬停档会在划过时
     * 把「已选中」改写成别的东西（select-chip 存在的理由）。 */
    expect(checked.className).toContain("aria-checked:hover:bg-ink/10");
  });
});

describe("HistoryList 读取失败 ≠ 没有记录（#5697）", () => {
  it("首屏读取失败：给错误态与重试，不出现「暂无任务记录」", () => {
    controllerStub.listError = "网络请求失败，请检查应用服务是否正在运行";
    render(renderList());

    expect(screen.getByText("读取任务记录失败")).toBeInTheDocument();
    expect(screen.queryByText("暂无任务记录")).toBeNull();
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
  });

  it("服务不可达：错误态额外给「去 ComfyUI 页」出口", () => {
    controllerStub.listError = "连接被拒绝或中断，应用服务可能尚未就绪";
    controllerStub.listUnreachable = true;
    render(renderList());

    expect(screen.getByText("本地服务未响应，读不到任务记录")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "去 ComfyUI 页" })).toBeInTheDocument();
  });

  it("刷新失败但已读到数据：保留旧内容，只给一条轻提示（不整页替换）", () => {
    controllerStub.listError = "读取任务记录失败";
    controllerStub.hasLoadedTasks = true;
    controllerStub.filteredCount = 1;
    controllerStub.visibleTotal = 1;
    controllerStub.visibleGroups = [{ items: [oneTask], key: "今天" }];
    render(renderList());

    const notice = document.querySelector('[data-history-notice="refresh-error"]');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain("刷新失败");
    /* 旧内容仍在下面 —— 用户上下文不丢。 */
    expect(screen.getByText("今天")).toBeInTheDocument();
    expect(screen.queryByText("读取任务记录失败")).toBeNull();
  });

  it("失败态仍保留筛选条件（筛选那一排照常在）", () => {
    controllerStub.listError = "读取任务记录失败";
    render(renderList());

    const group = screen.getByRole("radiogroup", { name: "按状态筛选任务" });
    expect(group).toBeTruthy();
  });
});

describe("FILTERS 的配色只给语义键", () => {
  it("不给 Tailwind 类名字面量（配色归 ui/status-dot）", () => {
    for (const f of FILTERS) {
      expect(f).not.toHaveProperty("dotCls");
      // 语义键只能是 status-dot 认识的那几档；可缺省分支收进合取式（断言无条件跑）。
      expect(f.tone === undefined || ["up", "busy", "probing", "down"].includes(f.tone)).toBe(true);
    }
  });

  it("ALL 不给圆点（没有「全部」这个状态），其余三枚各给一枚", () => {
    expect(FILTERS.find((f) => f.key === "ALL")?.tone).toBeUndefined();
    expect(FILTERS.filter((f) => f.tone)).toHaveLength(3);
  });

  it("历史只收终态任务：进行中 / 排队不设筛选枚（ISSUE #5009 现场反馈）", () => {
    /* 历史页应是「生成好的内容」；排队 / 进行中的任务在「队列」页看。
     * 取数口径（HISTORY_TASK_STATUSES）也只含终态，两边必须一致。 */
    expect(FILTERS.map((f) => f.key)).toEqual(["ALL", "SUCCEEDED", "FAILED", "CANCELLED"]);
    expect(HISTORY_TASK_STATUSES.split(",")).toEqual([
      "SUCCEEDED",
      "FAILED",
      "TIMEOUT",
      "CANCELLED",
    ]);
  });
});

describe("HistoryList 关键词与多维筛选（#5706）", () => {
  it("搜索框与项目 / 媒体 / 日期下拉都在，且与状态筛选同排吸顶", () => {
    render(renderList());
    const search = screen.getByLabelText("搜索历史记录");
    expect(search).toBeTruthy();
    expect(screen.getByLabelText("按项目筛选")).toBeTruthy();
    expect(screen.getByLabelText("按媒体类型筛选")).toBeTruthy();
    expect(screen.getByLabelText("按日期范围筛选")).toBeTruthy();

    /* 多维筛选行与状态 chip 同属一个 sticky 容器（滚动时一起留在顶部）。 */
    const sticky = screen
      .getByLabelText("按状态筛选任务")
      .closest<HTMLElement>('[data-sticky-filters="true"]');
    expect(sticky?.dataset["stickyFilters"]).toBe("true");
    expect(sticky?.contains(search)).toBe(true);
  });

  it("输入关键词实时进受控状态（查询侧再防抖）", () => {
    render(renderList());
    fireEvent.change(screen.getByLabelText("搜索历史记录"), { target: { value: "猫" } });
    expect(historyFilterSetters.setKeyword).toHaveBeenCalledWith("猫");
  });

  it("有筛选时不只空态、顶栏也给出「清除筛选」出口", () => {
    render(renderList());
    const buttons = screen.getAllByRole("button", { name: "清除筛选" });
    /* 顶栏一枚 + 空态一枚（filteredCount=0）；点哪一枚都清空全部条件。 */
    expect(buttons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(buttons[0]!);
    expect(historyFilterSetters.clearFilters).toHaveBeenCalled();
  });
});

describe("HistoryList 删除确认", () => {
  it("单条删除明确告知会移除磁盘产物，危险色确认且初始焦点落在取消", async () => {
    controllerStub.removeTarget = "t-1";
    render(renderList());

    expect(screen.getByText("删除任务记录与产物")).toBeInTheDocument();
    expect(screen.getByText(/已生成文件会从磁盘移除，不可恢复/)).toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "删除记录与产物" });
    expect(confirm.className).toContain("bg-destructive");
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "取消" })).toHaveFocus();
    });
  });

  it("批量删除按钮名称明确包含产物", () => {
    controllerStub.filteredCount = 1;
    controllerStub.selection.count = 1;
    render(renderList());

    expect(screen.getByRole("button", { name: "删除记录与产物" })).toBeInTheDocument();
  });

  it("批量删除确认弹窗同样明确会删除产物目录", async () => {
    controllerStub.filteredCount = 1;
    controllerStub.selection.count = 1;
    controllerStub.batch.pendingDelete = true;
    render(renderList());

    expect(screen.getByText("删除 1 条任务记录与产物")).toBeInTheDocument();
    expect(screen.getByText(/已生成文件会从磁盘移除，不可恢复/)).toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "删除记录与产物" });
    expect(confirm.className).toContain("bg-destructive");
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "取消" })).toHaveFocus();
    });
  });
});
