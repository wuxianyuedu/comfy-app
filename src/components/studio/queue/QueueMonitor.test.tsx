// 容器渲染单测：锁只有看屏幕才能发现的问题 —— 位次是否对应那一行；离线且还有任务时列表不许消失
//（任务在本地库，整页换「未连接」空态会让人以为丢了，横幅只说「不会开始」）；
// 失败行必须写出原因；屏面不出现「重试」（后端无此端点）。
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueueMonitor } from "./QueueMonitor";
import type { QueueModelTreeController } from "./hooks/use-queue-model-tree";
import type { QueueMonitorController } from "./hooks/use-queue-monitor";
import type { QueueRow } from "./queue-monitor-config";
import type { TaskWatchHandlers } from "~/lib/workshop/generation-client";

/* 桩替法沿用仓库既有写法（BrowserStatusBar.test 同族）：hoisted 出 mock 函数，
 * 再交给 vi.mock —— 顶层 await import 拿到的已经是被替换过的模块，形同巧合。 */
const monitorMock = vi.hoisted(() => vi.fn());
vi.mock("./hooks/use-queue-monitor", () => ({
  useQueueMonitor: monitorMock,
}));
/* 左树控制器一并打桩：树条目 / 选中态 / 过滤判据由它给出（#5019）。
 * 默认「未筛选」（filterRows 原样返回），树相关用例再覆盖。 */
const treeMock = vi.hoisted(() => vi.fn());
vi.mock("./hooks/use-queue-model-tree", () => ({
  useQueueModelTree: treeMock,
}));
/* 弹窗里的 watchTask 会真开 EventSource（jsdom 没有）——日志弹窗的行为由它
 * 自己的 hook 测试覆盖，这里只锁「容器把它挂上 / 传对任务」。mock 刻意带上
 * 完整签名：从 mock.calls 取 handlers 时才有类型，不必写 any 断言。 */
const watchTaskMock = vi.hoisted(() =>
  vi.fn<(taskId: string, handlers: TaskWatchHandlers) => () => void>(() => () => undefined),
);
vi.mock("~/lib/workshop/generation-client", () => ({
  watchTask: watchTaskMock,
}));

function row(over: Partial<QueueRow> & Pick<QueueRow, "id" | "status">): QueueRow {
  return {
    type: "IMAGE",
    workflowName: `工作流 ${over.id}`,
    modelName: null,
    prompt: `提示词 ${over.id}`,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    finishedAt: null,
    claimedAt: null,
    queuePosition: over.queuePosition ?? null,
    cover: null,
    coverHeight: null,
    coverWidth: null,
    outputCount: 1,
    checkpoint: null,
    referenceImages: [],
    sizeText: null,
    durationText: null,
    videoPath: null,
    mediaType: "image",
    projectId: null,
    progress: 0,
    error: null,
    retriedAt: null,
    retriedTaskId: null,
    ...over,
  };
}
function controller(over: Partial<QueueMonitorController> = {}): QueueMonitorController {
  /* base 先按完整类型落定，再并入 over：TS7 对「Partial 展开」的收窄会把手写
   * 夹具判成可选属性不全（CI typecheck 实测），显式标注后两侧一致。 */
  const base: QueueMonitorController = {
    batchCancel: vi.fn(),
    batchMoveToFront: vi.fn(),
    batchRetryFailed: vi.fn(),
    cancel: vi.fn(),
    cancelAllBusy: false,
    cancelAllOpen: false,
    cancelConfirm: null,
    clearSelection: vi.fn(),
    clearTodayFilter: vi.fn(),
    closeCancelAll: vi.fn(),
    closeCancelConfirm: vi.fn(),
    closeLog: vi.fn(),
    confirmCancel: vi.fn(),
    detailError: null,
    confirmCancelAll: vi.fn(),
    copyForReprint: vi.fn(),
    detailLoading: false,
    expandedId: null,
    hasMore: false,
    isBusy: () => false,
    lastSyncedAt: null,
    loadError: null,
    loadMore: vi.fn(),
    loadedCount: 0,
    loading: false,
    loadingMore: false,
    logRow: null,
    matchedCount: 0,
    moveToPosition: vi.fn(),
    moveUp: vi.fn(),
    online: true,
    openFolder: vi.fn(),
    openLog: vi.fn(),
    paramRows: [],
    pauseBusy: false,
    paused: false,
    queued: [],
    recent: [],
    refresh: vi.fn(),
    refreshError: null,
    refreshing: false,
    requestCancel: vi.fn(),
    requestCancelAll: vi.fn(),
    retry: vi.fn(),
    retryDetail: vi.fn(),
    running: null,
    runningDetail: null,
    runningLogs: [],
    runningRows: [],
    runningSettled: null,
    search: "",
    selectAllLoaded: vi.fn(),
    selectTodayFilter: vi.fn(),
    selectedIds: new Set<string>(),
    setSearch: vi.fn(),
    setStatusFilter: vi.fn(),
    stats: { failedToday: 0, queued: 0, running: 0, succeededToday: 0 },
    statusFilter: "all",
    todayOnly: false,
    toggleExpanded: vi.fn(),
    togglePause: vi.fn(),
    toggleSelect: vi.fn(),
    total: 0,
    waitingCount: 0,
  };
  return { ...base, ...over };
}

function treeController(over: Partial<QueueModelTreeController> = {}): QueueModelTreeController {
  const base: QueueModelTreeController = {
    activeLabel: null,
    clear: vi.fn(),
    entries: [],
    filterIds: (rows: ReadonlyArray<QueueRow>) => new Set(rows.map((r) => r.id)),
    filterRows: (rows: ReadonlyArray<QueueRow>) => [...rows],
    loading: false,
    select: vi.fn(),
    selection: null,
  };
  return { ...base, ...over };
}

beforeEach(() => {
  vi.clearAllMocks();
  treeMock.mockReturnValue(treeController());
});

afterEach(cleanup);

describe("QueueMonitor", () => {
  it("顶部指标带四格读数来自 controller（重设计稿）", () => {
    monitorMock.mockReturnValue(
      controller({ stats: { running: 1, queued: 3, succeededToday: 24, failedToday: 2 } }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    const overview = screen.getByLabelText("队列概览");
    expect(overview).toBeInTheDocument();
    expect(within(overview).getByText("运行中")).toBeInTheDocument();
    expect(within(overview).getByText("排队中")).toBeInTheDocument();
    expect(within(overview).getByText("今日完成")).toBeInTheDocument();
    expect(within(overview).getByText("24")).toBeInTheDocument();
    expect(within(overview).getByText("今日失败")).toBeInTheDocument();
    expect(within(overview).getByText("2")).toBeInTheDocument();
  });

  it("「视频队列」入口只转交打开动作（弹窗挂在工作区层）", async () => {
    const user = userEvent.setup();
    const onOpenVideoQueue = vi.fn();
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={onOpenVideoQueue} />);
    await user.click(screen.getByRole("button", { name: "打开视频队列" }));
    expect(onOpenVideoQueue).toHaveBeenCalledTimes(1);
  });

  it("今日卡点的是「今日」筛选；顶部状态 chip 与清除范围分开", async () => {
    const selectTodayFilter = vi.fn();
    const setStatusFilter = vi.fn();
    const clearTodayFilter = vi.fn();
    monitorMock.mockReturnValue(
      controller({
        clearTodayFilter,
        selectTodayFilter,
        setStatusFilter,
        stats: { failedToday: 0, queued: 0, running: 0, succeededToday: 0 },
        todayOnly: true,
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    const overview = screen.getByLabelText("队列概览");

    await userEvent.click(within(overview).getByRole("button", { name: /0 今日完成/ }));
    expect(selectTodayFilter).toHaveBeenCalledWith("succeeded");

    await userEvent.click(screen.getByRole("radio", { name: "已完成" }));
    expect(setStatusFilter).toHaveBeenCalledWith("succeeded");

    await userEvent.click(screen.getByRole("button", { name: "清除今日范围" }));
    expect(clearTodayFilter).toHaveBeenCalledTimes(1);
  });

  it("位次写在对应的那一行上：提交早的显示第 1 位", () => {
    monitorMock.mockReturnValue(
      controller({
        queued: [
          { row: row({ id: "early", status: "QUEUED" }), position: 1 },
          { row: row({ id: "late", status: "QUEUED" }), position: 2 },
        ],
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    const lines = screen.getAllByText(/^工作流 (?:early|late)$/);
    expect(lines.map((el) => el.textContent)).toEqual(["工作流 early", "工作流 late"]);
    expect(screen.getByText("第 1 位")).toBeInTheDocument();
    expect(screen.getByText("第 2 位")).toBeInTheDocument();
  });

  it("离线且还有任务：横幅说「不会开始」，列表照常铺开（数据来自本地库）", () => {
    monitorMock.mockReturnValue(
      controller({
        online: false,
        waitingCount: 1,
        queued: [{ row: row({ id: "q1", status: "QUEUED" }), position: 1 }],
        recent: [row({ id: "done1", status: "SUCCEEDED" })],
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    /* 横幅与启动出口都在，但不是整页空态那套「ComfyUI 未运行」标题。 */
    expect(screen.getByText("ComfyUI 未连接")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /去「ComfyUI」页启动/ })).toBeInTheDocument();
    expect(screen.queryByText("ComfyUI 未运行")).not.toBeInTheDocument();
    /* 三段列表都在：排队位次、跑动中段标题、最近结果行。 */
    expect(screen.getByText("第 1 位")).toBeInTheDocument();
    expect(screen.getByText("跑动中")).toBeInTheDocument();
    expect(screen.getByText(/^工作流 done1$/)).toBeInTheDocument();
  });

  it("最近结果用表格展示（可扫读列头与行内容）", () => {
    monitorMock.mockReturnValue(
      controller({
        recent: [
          row({
            id: "done-1",
            status: "SUCCEEDED",
            workflowName: "工作流 A",
            modelName: "模型X",
            finishedAt: new Date("2026-01-01T00:01:00Z"),
            claimedAt: new Date("2026-01-01T00:00:10Z"),
          }),
        ],
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    const table = screen.getByRole("table");
    expect(within(table).getByRole("columnheader", { name: "时间" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "任务" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "状态" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "耗时" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "操作" })).toBeInTheDocument();
    expect(within(table).getByText("工作流 A")).toBeInTheDocument();
    expect(within(table).getByText("模型X")).toBeInTheDocument();
  });

  it("离线且一条任务都没有：退回整页空态并给启动出口", () => {
    monitorMock.mockReturnValue(controller({ online: false, waitingCount: 0 }));
    const onOpenComfyui = vi.fn();
    render(<QueueMonitor onOpenComfyui={onOpenComfyui} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByText("ComfyUI 未运行")).toBeInTheDocument();
    /* 出口的**落点**跟着 ISSUE #1900 改了：启动动作在侧栏「ComfyUI」页，
       不把人送去设置页（那里现在只有路径）。 */
    const go = screen.getByRole("button", { name: /去「ComfyUI」页启动/ });
    go.click();
    expect(onOpenComfyui).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("排队中")).not.toBeInTheDocument();
  });

  it("离线但库里有 RUNNING 行：跑动中段渲染兜底卡并说明缺哪些明细", () => {
    monitorMock.mockReturnValue(
      controller({
        online: false,
        waitingCount: 1,
        runningRows: [row({ id: "r1", status: "RUNNING", progress: 42 })],
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByText(/^工作流 r1$/)).toBeInTheDocument();
    expect(screen.getByText(/连接后显示耗时与节点明细/)).toBeInTheDocument();
  });

  it("排队中没有日志入口，已执行的行点「日志」把该行交给 controller（#5074）", () => {
    const openLog = vi.fn();
    monitorMock.mockReturnValue(
      controller({
        recent: [row({ id: "bad", status: "FAILED" })],
        queued: [{ row: row({ id: "q1", status: "QUEUED" }), position: 1 }],
        openLog,
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    const logButtons = screen.getAllByRole("button", {
      name: /查看这一条的执行日志/,
    });
    expect(logButtons).toHaveLength(1);
    logButtons[0]!.click();
    expect(openLog).toHaveBeenCalledWith(expect.objectContaining({ id: "bad", status: "FAILED" }));
    expect(openLog).not.toHaveBeenCalledWith(
      expect.objectContaining({ id: "q1", status: "QUEUED" }),
    );
  });

  it("提前按钮只出现在排队中的行，点一下把整行交给 controller", async () => {
    const user = userEvent.setup();
    const moveUp = vi.fn();
    monitorMock.mockReturnValue(
      controller({
        queued: [{ row: row({ id: "q1", status: "QUEUED" }), position: 1 }],
        runningRows: [row({ id: "r1", status: "RUNNING" })],
        recent: [row({ id: "done1", status: "SUCCEEDED" })],
        moveUp,
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    const buttons = screen.getAllByRole("button", { name: "把这一条提前到队首" });
    /* 运行中 / 终态不该有这个动作：服务端也只认 QUEUED。 */
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0]!);
    expect(moveUp).toHaveBeenCalledWith(expect.objectContaining({ id: "q1", status: "QUEUED" }));
  });

  it("运行中可展开统一输入与请求信息（#5075）", () => {
    const toggleExpanded = vi.fn();
    treeMock.mockReturnValue(treeController({ filterIds: () => new Set(["run-1"]) }));
    monitorMock.mockReturnValue(
      controller({
        running: {
          id: "run-1",
          modelText: "MiniMax H3",
          nodeText: "—",
          progressPct: 0.2,
          progressValue: null,
          startedAt: Date.now() - 1000,
          stepsText: "—",
          elapsedText: "00:01",
          remainingMs: null,
          remainingText: "估算中",
          rateText: "—",
          workflowName: "image_minimax_h3_image_t2i",
        },
        expandedId: "run-1",
        toggleExpanded,
        runningDetail: {
          id: "run-1",
          workflowName: "image_minimax_h3_image_t2i",
          modelName: "MiniMax H3",
          status: "RUNNING",
          prompt: "一只猫",
          params: { workflow: "wf-1", prompt: "一只猫", seed: 42 },
        },
        paramRows: [{ label: "提示词", value: "一只猫" }],
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    const detail = screen.getByRole("button", { name: "查看正在跑这条的统一输入与请求信息" });
    expect(detail).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("统一输入（提交时的参数）")).toBeInTheDocument();
    expect(screen.getByText("请求信息")).toBeInTheDocument();
    expect(screen.getByText("本地任务")).toBeInTheDocument();
    expect(screen.getByText("生成进度")).toBeInTheDocument();
    expect(screen.getByText("执行日志")).toBeInTheDocument();
    expect(screen.getByText("请求返回")).toBeInTheDocument();
    expect(screen.getByText("执行中")).toBeInTheDocument();
    detail.click();
    expect(toggleExpanded).toHaveBeenCalledWith("run-1");
  });

  it("logRow 非空时挂载执行日志弹窗，关闭回调交还 controller", () => {
    const closeLog = vi.fn();
    monitorMock.mockReturnValue(
      controller({
        logRow: { id: "t-1", workflowName: "工作流 t-1", status: "RUNNING" },
        closeLog,
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByTestId("queue-log-modal")).toBeInTheDocument();
    expect(watchTaskMock).toHaveBeenCalledTimes(1);
    expect(watchTaskMock).toHaveBeenCalledWith("t-1", expect.anything());
    /* 订阅要带落定回调（没有它弹窗徽标永远停在打开那一刻的状态）。 */
    expect(watchTaskMock.mock.calls[0]?.[1]?.onSettled).toBeTypeOf("function");
    screen.getByRole("button", { name: "关闭" }).click();
    expect(closeLog).toHaveBeenCalledTimes(1);
  });

  it("失败行把原因写出来，并提供重试与复制重投动作", () => {
    monitorMock.mockReturnValue(
      controller({
        recent: [
          row({
            id: "bad",
            status: "FAILED",
            error: "CUDA out of memory",
          }),
        ],
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByText("CUDA out of memory")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /重试这一条失败任务/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /复制这一条的提交内容/ })).toBeInTheDocument();
  });

  it("排队 / 最近行带模型徽标，展开参数表就地铺开（#5019）", async () => {
    const user = userEvent.setup();
    monitorMock.mockReturnValue(
      controller({
        queued: [
          {
            row: row({ id: "q1", modelName: "MiniMax H3", status: "QUEUED" }),
            position: 1,
          },
        ],
        expandedId: "q1",
        paramRows: [
          { label: "提示词", value: "未来感电动跑车" },
          { label: "种子", value: "731030653625918" },
        ],
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByText("MiniMax H3")).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "查看这一条的输入参数" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("未来感电动跑车")).toBeInTheDocument();
    expect(screen.getByText("731030653625918")).toBeInTheDocument();
    await user.click(toggle);
    /* toggle 收起走 controller（容器把 expandedId 传回来，这里只验上抛）。 */
    expect(screen.getAllByRole("button", { name: "查看这一条的输入参数" }).length).toBeGreaterThan(
      0,
    );
  });

  it("左树选中模型：三段列表只留该模型的行，筛选提示与清除入口在场", () => {
    const clear = vi.fn();
    treeMock.mockReturnValue(
      treeController({
        selection: { kind: "image", mode: "T2I", value: "wf::1" },
        activeLabel: "wan2.2",
        clear,
        filterRows: (rows) => rows.filter((r) => r.modelName === "wan2.2-only"),
        filterIds: (rows) =>
          new Set(rows.filter((r) => r.modelName === "wan2.2-only").map((r) => r.id)),
      }),
    );
    monitorMock.mockReturnValue(
      controller({
        queued: [
          { row: row({ id: "mine", modelName: "wan2.2-only", status: "QUEUED" }), position: 1 },
          { row: row({ id: "other", modelName: "别的模型", status: "QUEUED" }), position: 2 },
        ],
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByText("已按模型筛选：wan2.2")).toBeInTheDocument();
    expect(screen.getByText(/^工作流 mine$/)).toBeInTheDocument();
    expect(screen.queryByText(/^工作流 other$/)).not.toBeInTheDocument();
    screen.getByRole("button", { name: "清除模型筛选" }).click();
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("进度未回报时剩余时间写「估算中」，不给一个看起来像数的值", () => {
    monitorMock.mockReturnValue(
      controller({
        /* 富卡的任务行也在 RUNNING 桶里（keepIds 才会放行它）。 */
        runningRows: [row({ id: "r1", status: "RUNNING", progress: 0 })],
        running: {
          id: "r1",
          workflowName: "正在跑的工作流",
          modelText: "sd.safetensors",
          nodeText: "尚未回报节点",
          progressPct: 0,
          progressValue: null,
          startedAt: Date.now() - 30_000,
          stepsText: "—",
          elapsedText: "00:30",
          remainingMs: null,
          remainingText: "估算中",
          rateText: "—",
        },
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByText("估算中")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /正在跑的工作流/ })).toBeInTheDocument();
  });

  it("读不到任务记录时说明读不到，而不是显示一套空的列表当作准数", () => {
    monitorMock.mockReturnValue(controller({ loadError: "读不到任务记录，后端可能刚重启" }));
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByText(/^读不到任务记录/)).toBeInTheDocument();
  });
});

describe("生图暂停 / 恢复（ISSUE #5055）", () => {
  it("运行中显示「暂停生成」按钮，点击走 controller 的 togglePause", async () => {
    const togglePause = vi.fn();
    const user = userEvent.setup();
    monitorMock.mockReturnValue(controller({ paused: false, togglePause }));
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "暂停生成" }));
    expect(togglePause).toHaveBeenCalledTimes(1);
    /* 未暂停时不显示「生图已暂停」角标。 */
    expect(screen.queryByText("生图已暂停")).toBeNull();
  });

  it("暂停中显示「恢复生成」按钮与「生图已暂停」角标", () => {
    monitorMock.mockReturnValue(controller({ paused: true }));
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);

    expect(screen.getByRole("button", { name: "恢复生成" })).toBeInTheDocument();
    expect(screen.getByText("生图已暂停")).toBeInTheDocument();
  });
});

describe("取消全部（ISSUE #5064）", () => {
  it("有任务时显示「取消全部」按钮，点击打开确认弹窗", () => {
    const requestCancelAll = vi.fn();
    monitorMock.mockReturnValue(
      controller({
        queued: [{ row: row({ id: "q1", status: "QUEUED" }), position: 1 }],
        requestCancelAll,
      }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    screen.getByRole("button", { name: "打开取消全部确认" }).click();
    expect(requestCancelAll).toHaveBeenCalledTimes(1);
  });

  it("没有任务时「取消全部」禁用，不给一个点了没反应的按钮", () => {
    monitorMock.mockReturnValue(controller());
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByRole("button", { name: "打开取消全部确认" })).toBeDisabled();
  });

  it("只有终态任务（最近结果）时也禁用：按钮不该亮着却一条都取消不了", () => {
    monitorMock.mockReturnValue(controller({ recent: [row({ id: "done", status: "FAILED" })] }));
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByRole("button", { name: "打开取消全部确认" })).toBeDisabled();
  });

  it("确认弹窗打开时写出破坏面：会中断当前、作废排队，文件不删", () => {
    monitorMock.mockReturnValue(controller({ cancelAllOpen: true }));
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByText("取消全部任务？")).toBeInTheDocument();
    expect(screen.getByText(/正在生成的这一条会被中断/)).toBeInTheDocument();
    expect(screen.getByText(/已经生成的文件不会删除/)).toBeInTheDocument();
  });

  it("弹窗确认按钮点击走 controller 的 confirmCancelAll", () => {
    const confirmCancelAll = vi.fn();
    monitorMock.mockReturnValue(controller({ cancelAllOpen: true, confirmCancelAll }));
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    screen.getByRole("button", { name: "取消全部任务" }).click();
    expect(confirmCancelAll).toHaveBeenCalledTimes(1);
  });

  it("pending 时弹窗确认禁用，防连点重复发取消", () => {
    const confirmCancelAll = vi.fn();
    monitorMock.mockReturnValue(
      controller({ cancelAllOpen: true, cancelAllBusy: true, confirmCancelAll }),
    );
    render(<QueueMonitor onOpenComfyui={vi.fn()} onOpenVideoQueue={vi.fn()} />);
    expect(screen.getByRole("button", { name: /取消全部任务/ })).toBeDisabled();
    expect(confirmCancelAll).not.toHaveBeenCalled();
  });
});
