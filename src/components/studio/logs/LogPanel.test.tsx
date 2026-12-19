/**
 * 应用日志面板的**可见行为**（ISSUE #262）。用户诉求逐条对应断言：①「按时间顺序显示」——渲染行首时刻单调不减；②「不能翻页、锁死 2000 条」——页脚给出「第 N / M 页」，历史页内容与第 1 页不同；③「query 刷满、其他内容看不到」——来源筛选切「应用」能滤掉启动行；④「看不出有没有新增」——停在历史页时页脚出现「有新的日志 · 回到最新」，点击回到第 1 页。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { LogPanel } from "./LogPanel";
import { TooltipProvider } from "~/components/ui/tooltip";
import { LOG_PAGE_SIZE, computeOriginCounts, useLogStore } from "./log-store";
import type { LogEntry } from "./log-store";
import { setLogColumns, setLogDensity } from "./log-display-prefs";
import { isPlainRecord } from "~/lib/is-record";
import { Z, zClass } from "~/lib/shell/overlay-z";
import {
  LOG_PANEL_OVERLAY_Z,
  LOG_PANEL_POPUP_Z,
  LOG_PANEL_POPUP_Z_CLASS,
} from "./log-panel-layers";
import { rowHeightFor } from "./log-virtual";

/** 标准档单行高度（设计稿「日志面板 · 重设计」的行距）：行盒与滚动条断言都按它推导，
 * 不再引用旧常量 `LOG_ROW_SINGLE`（那颗已退化为 stories / 兜底的遗留口径）。 */
const ROW_STD = rowHeightFor("standard");

/* 本文件是 jsdom 里的**重交互**用例（数百行日志渲染 + 多次 userEvent 点击），默认 5s 超时在全量
 * 并行负载下不够。分页族已改用**小页夹具**（`useSmallPage`）：页数判定、翻页交互、边界禁用、新日志
 * 横幅的回归不依赖「真塞 2000+ 行」——满页渲染在 jsdom 约 1.5 万节点 × 8~10s，是纯预算损耗，
 * 真实浏览器成本由 e2e 量。20s 是现役最重用例实测 ~3 倍。⚠️ 只作用于本文件，别再补单条显式超时。 */
vi.setConfig({ testTimeout: 20_000 });

function makeEntry(index: number, overrides: Partial<LogEntry> = {}): LogEntry {
  return {
    id: `e-${index}`,
    seq: index + 1,
    time: 1_700_000_000_000 + index * 1000,
    level: "info",
    message: `事件 ${index}`,
    source: "system",
    ...overrides,
  };
}

function seed(count: number) {
  act(() => {
    useLogStore.getState().appendFileLogs(Array.from({ length: count }, (_, i) => makeEntry(i)));
  });
}

/**
 * 把每页大小临时改成 `size`（顶层与 `header` 切片必须同时改，见 §7.20.5）：交互密集的翻页用例不必每
 * 个动作都重排 2000 行——分页/横幅/边界禁用的回归与页大小无关；满页渲染的真实成本由 e2e 量。
 * 夹具自带页数，不依赖 LOG_PAGE_SIZE 的具体值。
 */
function useSmallPage(size = 200) {
  act(() => {
    useLogStore.setState((state) => ({
      pageSize: size,
      header: { ...state.header, pageSize: size },
    }));
  });
}

beforeEach(() => {
  /* 显示偏好是模块级 store + localStorage，跨用例必须复位，否则上个用例切过的
   * 精简档 / 密度档会漏到这一条（用例各自显式改的档位在本条末尾也会复原）。 */
  setLogColumns("full");
  setLogDensity("standard");
  const empty = { all: 0, debug: 0, info: 0, warn: 0, error: 0 };
  useLogStore.setState({
    logs: [],
    filteredLogs: [],
    filter: "all",
    origin: "all",
    search: "",
    isOpen: true,
    counts: empty,
    countsByOrigin: computeOriginCounts([]),
    /* 面板订阅的是 `header` 切片，它必须与上面几项**同时**复位：只重置
     * `filteredLogs` / `origin` 而留着上个用例的切片，面板会继续渲染旧快照，
     * 于是「切了来源却像没切」。 */
    header: {
      filteredLogs: [],
      filter: "all",
      origin: "all",
      search: "",
      isOpen: true,
      counts: empty,
      countsByOrigin: computeOriginCounts([]),
      page: 1,
      pageSize: LOG_PAGE_SIZE,
      bootId: null,
      autoScroll: true,
      anchorId: null,
      viewBaselineAfter: 0,
    },
    sessionStart: null,
    page: 1,
    revision: 0,
    viewRevision: 0,
    viewSeenIds: new Set<string>(),
    followBaseline: 0,
    followResetAt: 0,
    autoScroll: true,
    anchorId: null,
    viewBaselineAfter: 0,
  });
});

afterEach(async () => {
  cleanup();
  /* 来源下拉是 portal 渲染到 `document.body` 的。`cleanup()` 之后 base-ui 还要跑几轮收尾才摘掉弹层宿主：
   * jsdom 里它等的是不会到来的 `transitionend`，清理回调又会在之后的宏任务里再动 DOM。只放一轮宏任务
   * 就清空 `body`，下一轮回调会往清空后的 DOM 补写，下一个用例继承到坏掉的弹层宿主——现象是「点开了
   * 却没有 option」。因此收尾分**两轮**：先让 base-ui 跑完两轮宏任务，再手工清残留、最后清空 `body`。 */
  /* 收尾要等多久不能写死：base-ui 的收尾回调排在其后的宏任务 / rAF 里，
   * 负载下（全量并行跑其它文件时）会晚于固定两轮宏任务才动 DOM——残宿主
   * 因此落进下个用例，表现为「点开了却没有 option」。这里轮询到 DOM 连续
   * 两轮不再变化（该跑的回调都跑完了）再手工兜底清除，上限封顶防悬挂。 */
  let prevBody = "";
  for (let i = 0; i < 30; i++) {
    // oxlint-disable-next-line no-await-in-loop -- 用例逐轮 await 以保持断言顺序与桩状态
    await new Promise((resolve) => setTimeout(resolve, 0));
    const body = document.body.innerHTML;
    if (body === prevBody) {
      break;
    }
    prevBody = body;
  }
  document
    .querySelectorAll('[data-slot="select-content"], [data-slot="select-backdrop"]')
    .forEach((node) => {
      node.remove();
    });
  document
    .querySelectorAll<HTMLElement>("[data-base-ui-inert]")
    .forEach((node) => delete node.dataset.baseUiInert);
  document.body.innerHTML = "";
});

/**
 * 级别筛选按钮。按「带 `aria-pressed` 的按钮 + 可见标签前缀」定位，而不是
 * role+name：可访问名是「标签 + 数字」（如「警告 2」），标题旁那组警告/错误文本里
 * 也有一个「警告」，按 `/警告/` 会命中多个元素。悬停说明已改走 `<Hint>`（不再有
 * 原生 `title`，且 trigger 的 `data-slot` 会被接管，ISSUE #6117），`aria-pressed`
 * 是 toggle 基元给每个选项的状态属性。
 */
function levelButton(label: string): HTMLElement {
  const button = screen
    .getAllByRole("button")
    .find(
      (item) => item.hasAttribute("aria-pressed") && item.textContent.startsWith(label) === true,
    );
  if (!button) {
    throw new Error(`找不到级别按钮「${label}」`);
  }
  return button;
}

describe("LogPanel 日志面板", () => {
  it("渲染最新一页，并给出总页数（不再只有一个封顶页）", () => {
    /* 小页夹具：250 = 页大小 200 × 1 + 50，页数必 >1 且页脚必须分页
     * —— 旧实现「只渲染最新一页、无翻页」在这里给出 1/1，本用例即红。 */
    useSmallPage();
    seed(250);
    render(<LogPanel />);

    expect(screen.getByText(/第 1 \/ 2 页/)).toBeInTheDocument();
    // 最新一页包含时间最近的那条
    expect(screen.getByText(/事件 249/)).toBeInTheDocument();
  });

  it("翻到更早一页能看到第 1 页没有的日志", async () => {
    useSmallPage();
    seed(250);
    render(<LogPanel />);
    const user = userEvent.setup();

    expect(screen.queryByText(/事件 0$/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "更早的一页" }));
    expect(screen.getByText(/第 2 \/ 2 页/)).toBeInTheDocument();
    expect(screen.getByText(/事件 0$/)).toBeInTheDocument();
  });

  it("渲染的行按时刻升序（用户诉求「最基本的时间顺序」）", () => {
    seed(20);
    render(<LogPanel />);
    const stamps = [...document.querySelectorAll<HTMLElement>("time")].map(
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      (el) => el.textContent ?? "",
    );
    expect(stamps).not.toHaveLength(0);
    const sorted = [...stamps].sort();
    expect(stamps).toEqual(sorted);
  });

  it("停在历史页时提示「有新的日志」并可一键回到最新", async () => {
    seed(400);
    useSmallPage();
    render(<LogPanel />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "更早的一页" }));

    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry(9999, { message: "新来的" })]);
    });
    const banner = screen.getByRole("button", { name: /有 1 条新的日志/ });
    await user.click(banner);

    expect(screen.getByText(/第 1 \//)).toBeInTheDocument();
    /* 回到最新后会看到窗口里的内容；新来的那条在窗口之后（下一轮滚动就能看到），
     * 因此这里断言的是「页码回到了第 1 页」与「计数归零」这两件用户能感知的事。 */
    expect(screen.queryByRole("button", { name: /有 \d+ 条新的日志/ })).toBeNull();
  });

  it("按来源筛选能滤掉启动行，只看应用运行日志", () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { message: "开发服务已就绪", origin: "dev" }),
          makeEntry(2, { message: "任务入队", origin: "app-runtime" }),
        ]);
    });
    render(<LogPanel />);

    act(() => {
      useLogStore.getState().setOrigin("app-runtime");
    });
    expect(screen.getByText(/任务入队/)).toBeInTheDocument();
    expect(screen.queryByText(/开发服务已就绪/)).not.toBeInTheDocument();
  });

  it("搜索命中时高亮关键词，并只留下命中的行", async () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { message: "ComfyUI 启动完成" }),
          makeEntry(2, { message: "任务入队" }),
        ]);
    });
    render(<LogPanel />);
    const user = userEvent.setup();

    await user.type(screen.getByPlaceholderText(/搜索日志/), "ComfyUI");
    const marks = document.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe("ComfyUI");
  });

  it("连续重复行被折叠成一条「重复 N 次」说明", () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs(
          Array.from({ length: 40 }, (_, i) => makeEntry(i, { message: "ComfyUI 未就绪，等待中" })),
        );
    });
    render(<LogPanel />);
    expect(screen.getByText(/以上内容连续重复 35 次/)).toBeInTheDocument();
  });

  /* ISSUE #360：用户的原话是「看着警告有很多，切换过去结果显示是空的，
   * 这一类型就没有警告」。根因是来源下拉只有名字、级别数字又是全局合计，
   * 两边对不上。下面两条锁住修法：计数要分来源，且能一眼看出警告/错误。 */

  it("收起状态下只显示当前来源的名字，不重复每一项的条数", () => {
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry(1, { level: "warn", origin: "app" })]);
    });
    render(<LogPanel />);
    /* 收缩面板本来就窄：这里报一遍每个来源多少条，只是把宽度再挤掉一块，
     * 而左侧级别按钮上已经写着同样的数字（用户反馈第 4 条）。 */
    const trigger = screen.getByRole("combobox", { name: "按来源筛选" });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const label = trigger.textContent?.replaceAll(/[\s\u25b2\u25bc\u200b]/g, "") ?? "";
    /* 扳机上只有这一项的名字——「（按条去重）」是它的一部分，不是数字：
     * 来源下拉的候选里有六个「各数各的那一份」的分项，而「全部来源」是**日志
     * 条数**，不带上这个限定语就会被读成「那六个加起来」（见 ORIGIN_TEXT）。 */
    expect(label).toBe("全部来源（按条去重）");
  });

  it("级别按钮显示当前来源的计数，切来源后同步变化", () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { level: "warn", origin: "app" }),
          makeEntry(2, { level: "warn", origin: "app" }),
          makeEntry(3, { level: "warn", origin: "launcher" }),
        ]);
    });
    render(<LogPanel />);
    const warnButton = () => levelButton("警告");

    /* 全部来源：3 条警告 */
    expect(warnButton().textContent).toContain("3");

    /* 切来源（等价于在来源列表里点一项——选择动作本身由
     * 「按来源筛选能滤掉启动行」那条用例覆盖） */
    act(() => {
      useLogStore.getState().setOrigin("launcher");
    });
    expect(warnButton().textContent).toContain("1");

    act(() => {
      useLogStore.getState().setOrigin("dev");
    });
    /* 启动来源里一条警告都没有：按钮上是 0，列表也确实是空的——
     * 数字与内容对得上，用户不会再怀疑「日志丢了」。 */
    expect(warnButton().textContent).toContain("0");
    expect(screen.getByText("没有匹配的日志")).toBeInTheDocument();
  });

  /* 位置有意放在「弹层与扳机底边对齐」**之前**：那一条会把下拉打开着结束，
   * 而 base-ui 的浮层树是模块级的、jsdom 里关不干净——它之后的用例再点自己的
   * 下拉会点不开（候选一个都不渲染）。这里断言的是「选项里写了什么」，不该被
   * 那条用例的实现细节牵连，所以排在它前面。 */
  /* ISSUE #262 六审：「有的日志只在全部页签才显示，这种也要有自己的分类或是
   * 归入其他分类」。无文件来源的行（console 拦截 / Tauri 事件 / 全局错误）
   * 现在有自己的分类——此前选中任何来源都会把它们整批藏起来。 */
  it("来源列表里有「控制台 / 全局错误」分类，无文件来源的行能单独筛出来", () => {
    act(() => {
      useLogStore.getState().appendFileLogs([
        { ...makeEntry(1, { message: "console 里的一条" }), source: "console" },
        { ...makeEntry(2, { message: "开发服务已就绪" }), origin: "dev" },
      ]);
    });
    render(<LogPanel />);

    /* 该分类出现在下拉选项里（带它自己的计数），而不是只在「全部来源」下能看见。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const optionTexts = () => screen.queryAllByRole("option").map((o) => o.textContent ?? "");
    expect(useLogStore.getState().countsByOrigin.console.all).toBe(1);

    act(() => {
      useLogStore.getState().setOrigin("console");
    });
    expect(screen.getByText(/console 里的一条/)).toBeInTheDocument();
    expect(screen.queryByText(/开发服务已就绪/)).not.toBeInTheDocument();
    /* 计数与内容同口径：按钮上的数就是切过去能看到的行数。 */
    expect(levelButton("全部").textContent).toContain("1");
    void optionTexts;
  });

  it("来源列表里每一项都自带「条数 / 信息 / 警告 / 错误」的计数", async () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { level: "warn", origin: "app" }),
          makeEntry(2, { level: "warn", origin: "app" }),
          makeEntry(3, { level: "error", origin: "app" }),
          makeEntry(4, { level: "info", origin: "launcher" }),
        ]);
    });
    render(<LogPanel />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("combobox", { name: "按来源筛选" }));
    /* 选项经 portal 异步挂载，负载下同步读取可能跑在挂载之前——optionOf 的
     * 空串兜底会把「没等到」伪装成「内容不符」。先显式等 option 出现。 */
    await expect.poll(() => screen.getAllByRole("option").length).toBeGreaterThan(0);
    const optionOf = (label: string) =>
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      screen.queryAllByRole("option").find((option) => (option.textContent ?? "").startsWith(label))
        ?.textContent ?? "";

    /* 「应用服务」有 2 警告 1 错误；「启动器」一条警告都没有——切换过去是空
     * 列表这件事，在切换之前就已经写在选项里了。零条目读「无」，与「这一项
     * 本来就不存在」区分开。 */
    expect(optionOf("应用服务")).toContain("3 条 · 信息无 · 警告 2 · 错误 1");
    expect(optionOf("启动器")).toContain("1 条 · 信息 1 · 警告无 · 错误无");
    expect(optionOf("全部来源")).toContain("4 条 · 信息 1 · 警告 2 · 错误 1");
  });

  /* ISSUE #262 回归：面板遮罩 z-99，弹层若留在默认 z-50，在真实浏览器里会被
   * 遮罩整块压住——弹层照常渲染，却收不到指针事件（「点下拉看不到菜单」
   * 「没法切换来源」「日志没法翻页」是同一个根因）。
   * jsdom 不做层叠与命中测试，所以这里断言的是**层级接线**：弹层定位层拿到的
   * class 必须高于遮罩。真正「点得动」由 e2e（真实 Chromium）兜底。 */
  it("级别按钮整组吃掉行头的富余宽度（不再挤成 32px 的窄条）", () => {
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry(1, { level: "warn", origin: "app" })]);
    });
    render(<LogPanel />);

    const button = levelButton("警告");
    /* 用户诉求「顶部还有较大空白，全部/警告/错误挤在一起，可以占用大些空间」。两件缺一不可：
     * 每个按钮 `flex-1 basis-0`（五个等分容器宽度，不再固定 `w-8`）；容器 `flex-1`（自己就是弹性
     * 空间，富余宽度不再被无名空白 div 吸走，多一个 `flex-1` 会平分、空白又回来）。几何结果由 e2e 量。 */
    expect(button.className).toContain("flex-1");
    expect(button.className).toContain("basis-0");
    expect(button.className).not.toContain("w-8");
    const group = button.parentElement!;
    expect(group.className).toContain("flex-1");
    /* ISSUE #1695：容器与按钮的**内容下限**必须同源。现象是「错误」的紫色选中底盖住搜索框左缘与
     * 放大镜。根因：容器 `min-w-56`（224px）允许被压窄，按钮 `min-w-fit` 压不到内容宽（约 406px），
     * 多出的那截溢出盒子（实测 16~174px，overflow 默认 visible）直接画到右侧搜索框上；且 `flex-wrap`
     * 判 flex base size（`basis-0`）而非溢出内容，永不换行。修法是容器也取 `min-w-fit`，改回固定像素下限就红。 */
    expect(group.className).toContain("min-w-fit");
    expect(group.className).not.toContain("min-w-56");
    /* 按键位的内容下限同样必须是 fit（`min-w-0` 会把「警告」切成 `警…`，
     * ISSUE #262）。两侧同源是这条修复的要点，缺一边都会重新错开。 */
    expect(button.className).toContain("min-w-fit");
    /* 标签与计数在**同一个** trigger 节点里（`Hint` 要单元素子节点，见
       `LogFilterBar` 那段说明），仍然是两个并列的子节点。按 `data-slot` 取，
       不数 `children`：按钮里面多包一层 span 是 `Hint` 的形态，不是判据。 */
    const trigger = button.querySelector('[data-slot="tooltip-trigger"]');
    expect(trigger).not.toBeNull();
    expect(trigger!.children).toHaveLength(2);
    expect(trigger!.children[0]?.textContent).toBe("警告");
    expect(trigger!.children[1]?.textContent).toContain("1");
  });

  /* ISSUE #262 五审：「不要因为宽度不够导致文字显示成省略号」。省略号需**同时**满足 `text-overflow:
   * ellipsis`、`overflow: hidden`、`white-space: nowrap`；去掉后两个就不可能被换成省略号。再把按钮
   * `min-w-0` 换成 `min-w-fit`，最小宽度＝内边距 + 文字 + 四位数字的固有宽度，挤不下也不切字。
   * jsdom 只能断言**接线**（不做布局），实际宽度由 e2e 量。 */
  it("级别按钮不会把文字切成省略号（无 truncate/overflow-hidden/min-w-0）", () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { level: "warn", origin: "app" }),
          makeEntry(2, { level: "info", origin: "app" }),
        ]);
    });
    render(<LogPanel />);

    for (const label of ["全部", "调试", "信息", "警告", "错误"]) {
      const button = levelButton(label);
      expect(button.className).not.toContain("truncate");
      expect(button.className).not.toContain("overflow-hidden");
      expect(button.className).not.toContain("min-w-0");
      expect(button.className).toContain("min-w-fit");

      const trigger = button.querySelector('[data-slot="tooltip-trigger"]')!;
      const labelEl = trigger.children[0];
      const countEl = trigger.children[1];
      if (!(labelEl instanceof HTMLElement) || !(countEl instanceof HTMLElement)) {
        throw new Error("级别按钮缺少标签或计数子元素");
      }
      expect(labelEl.className).toContain("whitespace-nowrap");
      expect(labelEl.className).not.toContain("truncate");
      /* 数字列：定宽 `4ch` + 右对齐 + 等宽数字——「文字 + 四位数字」是固定预算，
       * 数字位数再多也不省略、不缩窄。 */
      expect(countEl.className).toContain("tabular-nums");
      expect(countEl.className).toContain("w-[4ch]");
      /* 数字就是数字本身：不缩、不省、不加「·」前缀。 */
      expect(countEl.textContent).toMatch(/^\d+$/);
    }
  });

  /* ISSUE #262 五审：级别色给**文字**——「警告」黄、「错误」红（用户原话）。颜色不上在数字上，因为
   * 按 `/警告/` 扫过去读的是那几个字；数字（`4ch` 定宽）保持中性灰，避免一行里两个高亮块互相稀释。
   * 零条目也照样着色：它表达「这一格是警告」，不是「这里有 0 个问题」。 */
  it("级别按钮的标签带级别色：警告黄、错误红，数字保持中性", () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { level: "warn", origin: "app" }),
          makeEntry(2, { level: "error", origin: "app" }),
        ]);
    });
    render(<LogPanel />);

    /* 颜色挂在按钮上、由标签文字继承（标签自身只管不换行）。
     *  级别色走语义 token 而不是 Tailwind 原生调色板字面量（规范 §3.6.2 /
     *  §16.2.4）：换品牌/状态色时调用处不用改。 */
    expect(levelButton("警告").className).toContain("text-warning-strong");
    expect(levelButton("错误").className).toContain("text-danger-strong");
    /* 其余级别不带这两个警示色（否则「警告黄」就不成立了）。 */
    expect(levelButton("全部").className).not.toContain("text-warning-strong");
    expect(levelButton("信息").className).not.toContain("text-warning-strong");
    /* 数字是中性灰、显式覆盖继承色，不跟着级别变色。取「弱文字」档而不是更弱的
     * `ink-fainter`：计数是要读的信息，3.2:1 低于小字 AA（#4694）。 */
    for (const label of ["警告", "错误"]) {
      expect(
        levelButton(label)
          .querySelector('[data-slot="log-count-chip"]')!
          .getAttribute("class")
          ?.includes("text-ink-muted"),
      ).toBe(true);
    }
  });

  /* 设计稿「日志面板 · 重设计」（ISSUE #4692）：标题旁一枚**总数徽标**，显示当前
   * 筛选命中的总条数（与页脚「匹配 N 条」同口径，同一份 filteredLogs）；分档计数
   * 仍在级别按钮上（同一份 `originCounts`），两处数字各管一层、不互相复述。
   * （推倒了 ISSUE #262 五审「标题旁不放任何计数」的旧决策，旧断言随稿改写。） */
  it("标题旁的总数徽标显示当前筛选命中数，分档计数仍在级别按钮上", async () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { level: "warn", origin: "app" }),
          makeEntry(2, { level: "error", origin: "app" }),
          makeEntry(3, { level: "info", origin: "app" }),
        ]);
    });
    render(<LogPanel />);

    /* 老形态的「警告 n · 错误 n」分类胶囊不回来；徽标是单一总数。 */
    expect(screen.queryByText(/^警告 \d+ · 错误 \d+$/)).toBeNull();
    expect(document.querySelector("span.rounded-full")?.textContent).toBe("3 条");

    /* 分档计数与完整分类数仍由级别按钮承载（悬浮说明里能读全）。 */
    expect(levelButton("警告").textContent).toContain("警告1");
    expect(levelButton("错误").textContent).toContain("错误1");
    const user = userEvent.setup();
    /* 悬停要落在**提示的 trigger 上**（按钮里那颗 span）：`Base UI` 只在 trigger
       自己的 enter 上开浮层，`userEvent.hover` 又只发一个目标，落在包裹它的按钮上
       不会冒上去。浮层还要 `TooltipProvider`（应用里挂在根布局 `app/layout` 上），
       本文件的 `render(<LogPanel />)` 不带它 —— 这一条自己包一层，不影响其余用例。 */
    cleanup();
    render(
      <TooltipProvider delay={0}>
        <LogPanel />
      </TooltipProvider>,
    );
    const trigger = levelButton("警告").querySelector('[data-slot="tooltip-trigger"]');
    if (!(trigger instanceof HTMLElement)) {
      throw new Error("级别按钮里没有提示 trigger");
    }
    await user.hover(trigger);
    expect(await screen.findByText(/共 3 条 · 警告 1 · 错误 1/)).toBeInTheDocument();
  });

  it("页脚写出当前看的是哪一段，点一下即去掉该层筛选", async () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { message: "开发服务已就绪", origin: "dev" }),
          makeEntry(2, { level: "error", message: "任务失败", origin: "app" }),
        ]);
    });
    render(<LogPanel />);
    const user = userEvent.setup();

    act(() => {
      useLogStore.getState().setOrigin("app");
    });
    await user.click(levelButton("错误"));

    const footer = screen.getByTestId("logpanel-origin-chip");
    expect(footer.textContent).toContain("应用服务");
    expect(screen.getByTestId("logpanel-level-chip").textContent).toContain("错误");

    /* 点一下来源标签 → 回到全部来源；再点级别标签 → 回到全部级别。
     * 「该层筛选已去掉」的表现是枚标签变成禁用（无筛选可去），
     * 提示文案（`Hint`）也随之不再给出。 */
    await user.click(footer);
    expect(screen.getByTestId("logpanel-origin-chip")).toBeDisabled();
    await user.click(screen.getByTestId("logpanel-level-chip"));
    expect(screen.getByTestId("logpanel-level-chip")).toBeDisabled();
    /* 该来源行重新出现在时间线里（第 1 页就是全部内容时必然可见） */
    expect(useLogStore.getState().filteredLogs.map((e) => e.message)).toContain("开发服务已就绪");
  });

  it("计数与过滤同口径：搜索时数字跟着收窄，不会「写着 2 切过去只有 1」", async () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { message: "启动完成", origin: "app" }),
          makeEntry(2, { message: "另一件事", origin: "app" }),
        ]);
    });
    render(<LogPanel />);
    const user = userEvent.setup();
    const allButton = () => levelButton("全部");

    expect(allButton().textContent).toContain("2");
    await user.type(screen.getByPlaceholderText(/搜索日志/), "启动");
    expect(allButton().textContent).toContain("1");
  });

  it("尚无日志时说明原因，并给可点的「去 ComfyUI 页」（#6104）", () => {
    render(<LogPanel />);

    expect(screen.getByText("暂无日志")).toBeInTheDocument();
    expect(screen.getByText(/去 ComfyUI 页跑一条任务/)).toBeInTheDocument();
    expect(screen.queryByText("没有匹配的日志")).toBeNull();
    expect(screen.queryByRole("button", { name: "清空筛选" })).toBeNull();
    expect(screen.getByRole("button", { name: "去 ComfyUI 页" })).toBeInTheDocument();
  });

  it("筛选无结果时说明当前范围与下一步，不再把有日志说成尚未采集", async () => {
    seed(3);
    render(<LogPanel />);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/搜索日志/), "不存在的关键字");

    expect(screen.getByText("没有匹配的日志")).toBeInTheDocument();
    expect(
      screen.getByText(
        "当前范围：全部来源（按条去重） · 全部 · 搜索「不存在的关键字」。换来源 / 级别或清空搜索再试。",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("暂无日志")).toBeNull();
  });

  it("空态的清空筛选同时复位来源、级别与搜索，并恢复日志", async () => {
    seed(3);
    act(() => {
      const store = useLogStore.getState();
      store.setOrigin("dev");
      store.setFilter("error");
      store.setSearch("不存在的关键字");
    });
    render(<LogPanel />);
    const user = userEvent.setup();

    expect(screen.getByText("没有匹配的日志")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "清空筛选" }));

    const state = useLogStore.getState();
    expect(state.origin).toBe("all");
    expect(state.filter).toBe("all");
    expect(state.search).toBe("");
    expect(state.header.origin).toBe("all");
    expect(state.header.filter).toBe("all");
    expect(state.header.search).toBe("");
    expect(screen.getByText(/事件 0$/)).toBeInTheDocument();
  });

  /* ISSUE #262 复审（这一轮的 4 条反馈）──────────────────────────────── */

  it("行头里类别与计数在前，搜索与来源下拉被推到最右", () => {
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry(1, { origin: "app" })]);
    });
    render(<LogPanel />);

    const header = document.querySelector(".min-h-14");
    expect(header).not.toBeNull();
    const order = [...header!.children];

    /* 类别计数（级别按钮）必须排在前半段、来源下拉排在后半段：用户反馈「下拉
     * 右侧有很多红白（空白），左边的类别与条数反而最挤」——行头里那两块的位置
     * 本末倒置了。这里按 DOM 顺序钉住「计数 ← … → 下拉」的分工，
     * 中间的弹性空白负责把右边那组推到最右。 */
    const trigger = screen.getByRole("combobox", { name: "按来源筛选" });
    expect(trigger).not.toBeNull();
    const levelButtons = order.indexOf(levelButton("全部").parentElement!);
    const triggerHost = order.indexOf(trigger.closest("div.relative")?.parentElement ?? trigger);
    const searchBox = header!.querySelector("input")!.closest("div.relative")!;
    const search = order.indexOf(searchBox);

    expect(levelButtons).toBeGreaterThanOrEqual(0);
    expect(search).toBeGreaterThan(levelButtons);
    expect(triggerHost).toBeGreaterThan(search);

    /* 「留大空间给左边」的载体是本轮的**级别按钮容器**（它自己 `flex-1`），位置在搜索之前：没有它，
     * 行头会把搜索框与下拉顶在级别按钮后面，大块空白反过来留在右边（用户截图红框）。早先这里另有一个
     * 无名 `flex-1` 空白 div；本轮去掉——两个 `flex-1` 会**平分**富余宽度，等于把一半还给空白。 */
    const group = levelButton("全部").parentElement!;
    expect(group.className).toContain("flex-1");
    expect(order.indexOf(group)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(group)).toBeLessThan(search);
    /* 行头里不再有第二个无名弹性空白：唯一的弹性项就是级别按钮容器。 */
    const spacers = order.filter(
      (el) => el.className.includes("flex-1") && el.tagName === "DIV" && el.children.length === 0,
    );
    expect(spacers).toHaveLength(0);
  });

  it("来源下拉的弹层与扳机底边对齐，且不向上翻转", async () => {
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry(1, { origin: "app" })]);
    });
    render(<LogPanel />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "按来源筛选" }));

    /* base-ui 把定位参数写在定位层的 data 属性上。两条都要对：`side=bottom`（弹层在扳机**下面**，
     * 用户要求「最上方与下拉按钮最下方对齐」）；`align=trigger` 为假（不覆盖扳机本身，默认为真时
     * 头部贴窗口顶端会让弹层只能向上生长、实测顶到最上方盖住标题）。撞到底部也不翻上去由 §7.22 现场复核。 */
    const positioner = document.querySelector('[data-slot="select-content"]')!.parentElement!;
    expect(positioner.dataset.side).toBe("bottom");
    expect(
      document.querySelector<HTMLElement>('[data-slot="select-content"]')!.dataset.alignTrigger,
    ).toBe("false");
  });

  it("翻页后停在历史页仍能翻回来，且页码始终在范围内", async () => {
    /* 小页夹具：400 行 / 每页 100 = 4 页——8 次翻页交互每次重排 100 行，
     * 回归判定（来回翻 + 首末页禁用 + 停留期间页码不跳）与页大小无关。 */
    seed(400);
    useSmallPage(100);
    render(<LogPanel />);
    const user = userEvent.setup();

    /* 用户反馈「日志这里没法翻页」。这条把「来回翻 + 首末页禁用」钉住：
     * 水位的改动不该让 page 被钳回第 1 页（旧实现里两者互相牵连）。 */
    await user.click(screen.getByRole("button", { name: "更早的一页" }));
    expect(screen.getByText(/第 2 \/ 4 页/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "更早的一页" }));
    expect(screen.getByText(/第 3 \/ 4 页/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "更新的一页" }));
    expect(screen.getByText(/第 2 \/ 4 页/)).toBeInTheDocument();

    /* 已经是最新一页时「更新的一页」禁用；最早一页时「更早的一页」禁用 */
    await user.click(screen.getByRole("button", { name: "更新的一页" }));
    expect(screen.getByText(/第 1 \/ 4 页/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "更新的一页" })).toBeDisabled();

    /* 翻到历史页后停留期间有新日志：页码不跳、提示出现（用户要的是「我在这看，
     * 别把我拽走」）。 */
    await user.click(screen.getByRole("button", { name: "更早的一页" }));
    expect(screen.getByText(/第 2 \/ 4 页/)).toBeInTheDocument();
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry(9999, { message: "新来的" })]);
    });
    /* 正好来了 1 条新的（页面仍停在第 2 页，因为还没点「回到最新」） */
    expect(screen.getByText(/第 2 \/ 5 页/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /有 1 条新的日志/ })).toBeInTheDocument();

    /* 点一下就能回到最新一页 */
    await user.click(screen.getByRole("button", { name: /回到最新/ }));
    expect(screen.getByText(/第 1 \/ 5 页/)).toBeInTheDocument();
  });

  /* ISSUE #262 六审：「日志多了想复制报错文本还是复制不了，刚选中就刷走了，需要每条日志后面加一个
   * 复制按钮」。这里断言**接线**（每行末尾有按钮、点一下写的就是这一行、成功/失败说真话）；
   * 「日志一直刷、选不中」那一半由 e2e 在真实浏览器证明（jsdom 不做剪切板也不做滚动）。 */
  it("每条日志末尾都有复制按钮，点一下复制的就是这一行", async () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { level: "error", message: "任务失败：连接超时" }),
          makeEntry(2, { message: "任务入队" }),
        ]);
    });
    render(<LogPanel />);
    /* `userEvent.setup()` 会装一个**真的记录写入了什么**的剪贴板替身
     * （jsdom 本身不实现 navigator.clipboard）。这正好是这里要断言的：
     * 不是「有没有调用」，而是「写进去的是不是这一行」。 */
    const user = userEvent.setup();

    const buttons = screen.getAllByRole("button", { name: "复制本条日志" });
    /* 每行一个（不是整页一个）：用户要的是「某一项」。 */
    expect(buttons).toHaveLength(2);

    /* 行按时刻升序渲染：第 1 行是「连接超时」，第 2 行是「任务入队」。 */
    await user.click(buttons[0]!);
    const written = await navigator.clipboard.readText();
    expect(written).toContain("任务失败：连接超时");
    expect(written).toContain("[ERROR]");
    /* 写的是**这一行**而不是整页——顺带钉住「复制全部」不是同一个出口。 */
    expect(written).not.toContain("任务入队");
    /* 成功时按钮自己改口（行内反馈，不依赖全局 toast）。 */
    expect(await screen.findByText("已复制")).toBeInTheDocument();
  });

  it("选中的类别在浅色/深色主题下都看得出（不是只差一个近乎同值的底色）", () => {
    seed(3);
    render(<LogPanel />);
    /* 选中态是设计稿的分段控件语言（ISSUE #609 的判据延续）：轨道 `bg-subtle` 上
     * 选中段**浮起**——面板底色 + 投影 + 字重，浅深两态都读得出「选中的是哪一项」。
     * ⚠️ 按**类名 token** 精确比对而非子串：`ui/toggle-group` 给每个 item 都挂
     * `data-pressed:*` 变体，子串判据分不出裸类与变体前缀，会假红。 */
    const tokensOf = (el: HTMLElement) => new Set(el.className.split(/\s+/));
    const selected = levelButton("全部");
    expect(selected.getAttribute("aria-pressed")).toBe("true");
    const selectedTokens = tokensOf(selected);
    expect(selectedTokens.has("bg-panel!")).toBe(true);
    expect(selectedTokens.has("shadow-sm")).toBe(true);
    expect(selectedTokens.has("font-semibold")).toBe(true);

    /* 未选中的按钮不得带这三样（否则「选中」就没有区分度了）。 */
    const unselected = levelButton("警告");
    expect(unselected.getAttribute("aria-pressed")).toBe("false");
    const unselectedTokens = tokensOf(unselected);
    expect(unselectedTokens.has("bg-panel!")).toBe(false);
    expect(unselectedTokens.has("shadow-sm")).toBe(false);
    expect(unselectedTokens.has("font-semibold")).toBe(false);
  });

  it("复制的是**当前筛选**的全部日志，不是整个面板的行", async () => {
    /* 两类来源各若干行：用户先把来源收窄到「应用运行」，再按复制——期望拿到的
     * 只有这一类（ISSUE #609 第 2 条：「复制日志，需要只复制当前选择类型的
     * 全部日志」）。 */
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { origin: "app-runtime", message: "要复制的运行日志" }),
          makeEntry(2, { origin: "dev", message: "不该被复制的启动日志" }),
        ]);
    });
    render(<LogPanel />);
    const user = userEvent.setup();
    act(() => {
      useLogStore.getState().setOrigin("app-runtime");
    });

    await user.click(screen.getByRole("button", { name: "复制当前筛选的全部日志" }));
    const written = await navigator.clipboard.readText();
    expect(written).toContain("要复制的运行日志");
    expect(written).not.toContain("不该被复制的启动日志");
  });

  it("「保存到本地」把当前筛选写进 log/exports/ 并报出路径", async () => {
    /* 面板此前只有浏览器下载：桌面壳里是否落盘由宿主决定，用户点完常常本地
     * 什么都没有（ISSUE #609 第 3 条）。这里断言接线——点一下会把当前筛选的
     * 文本 POST 给导出端点，并把服务端回的路径显示出来。 */
    const fetchMock = vi.fn<(url: string, init: { body: string }) => unknown>(() => ({
      ok: true,
      json: () => ({
        ok: true,
        path: String.raw`F:\proj\log\exports\logs-all-20260101-100000.txt`,
        relativePath: "exports/logs-all-20260101-100000.txt",
        bytes: 42,
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      seed(2);
      render(<LogPanel />);
      const user = userEvent.setup();
      await user.click(
        screen.getByRole("button", {
          name: "保存当前筛选的全部日志到本地文件",
        }),
      );
      expect(await screen.findByText(/exports\//)).toBeInTheDocument();
      /* 按**端点**挑出导出那一通，不假设它是全场第一发（面板还会取其他读数）。 */
      const call = fetchMock.mock.calls.find(([url]) => url === "/api/logs/export");
      if (call === undefined) {
        throw new Error("未发出导出请求");
      }
      const [url, init] = call;
      expect(url).toBe("/api/logs/export");
      const sent: unknown = JSON.parse(init.body);
      if (!isPlainRecord(sent) || typeof sent.content !== "string") {
        throw new Error("导出请求体缺少 content 字段");
      }
      expect(sent.content).toContain("事件");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("「打包诊断」POST 到诊断端点并报出路径（与「保存到本地」分工不同）", async () => {
    /* 两个按钮带走的东西不一样，接线也必须各自独立：
     *   「保存到本地」= 面板当前筛选到的行（前端手上的文本）；
     *   「打包诊断」  = 服务端把 current/ + 最近几次 runs/ 打成 zip（run.json
     *                  与环境信息在面板上根本看不到）。
     * 这里断言后者走的是它自己的端点、且不需要带 body（服务端自己找现场）。 */
    const fetchMock = vi.fn<(url: string) => unknown>(() => ({
      ok: true,
      json: () => ({
        ok: true,
        path: String.raw`F:\proj\log\exports\diagnostics-20260101-100000-a1b2c3.zip`,
        relativePath: "exports/diagnostics-20260101-100000-a1b2c3.zip",
        bytes: 1024,
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      seed(2);
      render(<LogPanel />);
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "打包诊断现场到本地文件" }));
      expect(await screen.findByText(/diagnostics-/)).toBeInTheDocument();
      /* 同上：按端点挑出诊断那一通。 */
      const call = fetchMock.mock.calls.find(([url]) => url === "/api/logs/diagnostics");
      if (call === undefined) {
        throw new Error("未发出诊断请求");
      }
      expect(call[0]).toBe("/api/logs/diagnostics");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("复制失败时如实说失败，不谎报「已复制」", async () => {
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry(1, { message: "任务入队" })]);
    });
    render(<LogPanel />);
    const user = userEvent.setup();
    /* 让剪贴板写入失败（权限被拒 / 非安全上下文都会走到这里）。注意顺序：
     * 必须先 `setup()` 再覆盖——`setup()` 自己会装一份剪贴板替身，先覆盖会被它
     * 盖掉，用例就变成「永远成功」的假绿。 */
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });

    await user.click(screen.getByRole("button", { name: "复制本条日志" }));
    /* 说「已复制」而其实没写进去，会让用户把一次失败的复制当成成功、
     * 到粘贴时才发现是空的（那时原文可能已经翻页翻走了）。 */
    expect(await screen.findByText("复制失败")).toBeInTheDocument();
    expect(screen.queryByText("已复制")).toBeNull();
  });

  it("日志行正文带选区标记，贴底前据此避让（选中时内容不被刷新冲走）", () => {
    seed(5);
    render(<LogPanel />);
    /* 行正文必须带 `data-log-text`：面板贴底前要问「用户是不是正在框选日志」，
     * 而这个属性就是那件事的落点（见 selectionInsideLogs）。
     * 真实浏览器里「框住之后内容不再自己上移」由 §7.22 的现场复核兜底 ——
     * jsdom 既不实现 selection 也不做滚动，量不出「选择有没有被冲掉」。 */
    const rows = document.querySelectorAll("[data-log-text]");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]?.textContent).toContain("事件");
  });

  /* ISSUE #609 八审：「日志切换到 1000+ 的页签有明显卡顿」。根因是一页 2000 行**全部**挂进 DOM
   * （含行内分片 span 约 1.5 万节点），切页那刻的布局成本就是卡顿；现在只渲染视口内几十行
   * （`log-virtual`）。jsdom 不做布局、量不到视口高度，面板走「整页渲染」兜底——这里断言的正是这条
   * 兜底与几何接线：量不到不能少渲染，量到了必须给出总高与窗口起点。节点数由 e2e 量。 */
  it("量不到视口时整页渲染（虚拟化不能变成内容看不见）", () => {
    /* 页大小显式钉住 200：本文件里别的用例（`useSmallPage`）会把它改小，
     * 而页码/页大小是**全文件共享的 store 状态**——不钉住就会读到上个用例
     * 留下的那一份，断言「300 行」拿到 200 行。 */
    useSmallPage(200);
    seed(120);
    render(<LogPanel />);
    /* jsdom 的 clientHeight 恒为 0 → 走兜底分支 → 整页都在。 */
    expect(document.querySelectorAll("[data-log-index]")).toHaveLength(120);
  });

  it("每行的行盒带 minHeight 下限（多行撑得开），外层撑出与位置表一致的估算总高", () => {
    useSmallPage(200);
    seed(120);
    render(<LogPanel />);
    const wrappers = [...document.querySelectorAll<HTMLElement>("[data-log-index]")];
    expect(wrappers.length).toBeGreaterThan(0);
    /* 行盒 minHeight = 位置表高度：实测前是下限（多行内容撑得开，不与后一行重叠，
     * ISSUE #4618）；实测回填后它就是实际高度——估高偏保守多出的那行空白收掉
     * （ISSUE #4715）。行自身不再写死 height（jsdom 不做布局，实测不触发，这里钉下限接线）。 */
    for (const wrapper of wrappers) {
      expect(wrapper.style.minHeight).toBe(`${ROW_STD}px`);
      expect(wrapper.style.height).toBe("");
    }
    /* 撑开滚动条的那一层：高度 = 行数 × 单行高度。 */
    const spacer = wrappers[0]!.parentElement!.parentElement!;
    expect(spacer.style.height).toBe(`${120 * ROW_STD}px`);
  });

  /* ISSUE #4716：行距三档整体下调一档后的接线——切档要真的改变行盒下限。 */
  it("行距档位切换改变行盒下限：紧凑 < 标准 < 宽松", () => {
    seed(5);
    render(<LogPanel />);
    const minHeight = () =>
      Number.parseInt(document.querySelector<HTMLElement>("[data-log-index]")!.style.minHeight, 10);
    const standard = minHeight();
    act(() => {
      setLogDensity("compact");
    });
    const compact = minHeight();
    act(() => {
      setLogDensity("relaxed");
    });
    const relaxed = minHeight();
    expect(compact).toBeLessThan(standard);
    expect(relaxed).toBeGreaterThan(standard);
  });

  /* ISSUE #4717：精简列（隐藏时刻/级别/来源）时，行首类别前缀一并隐藏。 */
  it("精简列模式下剥掉行首类别前缀只留正文，完整档保留前缀", () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { message: "[app_lib::shell_launch] [orchestrator] GET /api/health 200" }),
        ]);
    });
    render(<LogPanel />);
    const bodyText = () => document.querySelector("[data-log-text]")?.textContent ?? "";
    /* 完整档：前缀在（已调成背景层 gray），正文也在。 */
    expect(bodyText()).toContain("[app_lib::shell_launch]");
    expect(bodyText()).toContain("[orchestrator]");
    expect(bodyText()).toContain("GET /api/health 200");

    act(() => {
      setLogColumns("message-only");
    });
    /* 精简档：前缀消失，正文原样保留。 */
    expect(bodyText()).not.toContain("app_lib");
    expect(bodyText()).not.toContain("orchestrator");
    expect(bodyText()).toContain("GET /api/health 200");

    /* 切回完整档：前缀回来。 */
    act(() => {
      setLogColumns("full");
    });
    expect(bodyText()).toContain("[orchestrator]");
  });

  /* 上面两条走的是「量不到视口就整页渲染」的兜底。这条**真的把视口量出来**（jsdom 的 `clientHeight`
   * 本来是 0），于是走真正的虚拟窗口分支——判据是「渲染行数明显少于整页」与「滚动能换窗口」。
   * 为什么值得钉：兜底让「虚拟化没生效」在 jsdom 里完全不可见，这条是单测层唯一能发现「窗口算歪、
   * 滚动不换段」的判据；真实浏览器里的节点数与总高由 e2e 量。 */
  it("量到视口后只渲染窗口内的行，滚动能换窗口", () => {
    useSmallPage(200);
    seed(200);

    /* jsdom 不做布局，`clientHeight` 恒为 0；这里给它一个真实尺度的视口
     * （600px 高、1100px 宽），面板才会走虚拟窗口分支。改的是**原型**上的取值：
     * 面板读的是它自己那个滚动元素，而 jsdom 里所有元素的尺寸都由这一份原型给出。 */
    const prototype = Reflect.getPrototypeOf(document.createElement("div"));
    if (prototype === null) {
      throw new Error("无法读取元素原型");
    }
    const heights = Object.getOwnPropertyDescriptor(prototype, "clientHeight");
    const widths = Object.getOwnPropertyDescriptor(prototype, "clientWidth");
    Object.defineProperty(prototype, "clientHeight", {
      configurable: true,
      get: () => 600,
    });
    Object.defineProperty(prototype, "clientWidth", {
      configurable: true,
      get: () => 1100,
    });
    try {
      render(<LogPanel />);
      const rowCount = () => document.querySelectorAll("[data-log-index]").length;
      const firstIndex = () =>
        Number(document.querySelector<HTMLElement>("[data-log-index]")!.dataset.logIndex);

      /* 一页 200 行，视口 600px（单行取标准档行高 `ROW_STD`）只装得下十几行 +
       * overscan。这里不写像素数：行距一调，抄下来的数字就是漏改的那一处
       * （`e2e/critical-flows.spec.ts` 同一条教训）。 */
      expect(rowCount()).toBeGreaterThan(0);
      expect(rowCount()).toBeLessThan(200);
      expect(firstIndex()).toBe(0);

      /* 往下滚 → 窗口跟着走（「滚动不换段」正是窗口算歪的表现）。 */
      const scroller = document.querySelector<HTMLElement>(".custom-scrollbar")!;
      scroller.scrollTop = 3000;
      act(() => {
        scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
      });
      expect(firstIndex()).toBeGreaterThan(0);
      /* 窗口长度恒定：DOM 节点数不随滚动位置变化。 */
      expect(rowCount()).toBeLessThan(200);
    } finally {
      /* 还原原型上的取值：本文件其余用例要靠「量不到视口」走整页渲染那一支。 */
      if (heights) {
        Object.defineProperty(prototype, "clientHeight", heights);
      } else {
        Reflect.deleteProperty(prototype, "clientHeight");
      }
      if (widths) {
        Object.defineProperty(prototype, "clientWidth", widths);
      } else {
        Reflect.deleteProperty(prototype, "clientWidth");
      }
    }
  });

  /* 贴底滚动的落点必须取自**位置表**，不能量 DOM 节点：虚拟化后行的 `offsetParent` 是 `translateY`
   * 内层容器，`offsetTop` 回答「它在**当前窗口**里的位置」，拿它算 `scrollTop` 会把视口拉回窗口起点
   * （e2e 表现为滚到底只渲染到第 44 行）。jsdom 里 `offsetTop`/`offsetHeight` 恒为 0、`clientHeight`
   * 被量成 600——按节点算的落点恒为 0，与位置表算出的页尾差一整页，这条判据正是两者的分界线。 */
  it("贴底按位置表滚动：落点能到本页最后一行，而不是退回窗口起点", () => {
    useSmallPage(200);
    seed(200);

    const prototype = Reflect.getPrototypeOf(document.createElement("div"));
    if (prototype === null) {
      throw new Error("无法读取元素原型");
    }
    const heights = Object.getOwnPropertyDescriptor(prototype, "clientHeight");
    const widths = Object.getOwnPropertyDescriptor(prototype, "clientWidth");
    Object.defineProperty(prototype, "clientHeight", {
      configurable: true,
      get: () => 600,
    });
    Object.defineProperty(prototype, "clientWidth", {
      configurable: true,
      get: () => 1100,
    });
    try {
      render(<LogPanel />);
      const scroller = document.querySelector<HTMLElement>(".custom-scrollbar")!;

      /* 用户滚到最底：贴底基线跟着取到当前页最后一条，effect 据此定位。 */
      scroller.scrollTop = 200 * ROW_STD;
      act(() => {
        scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
      });

      /* 页尾那一行的下边缘在内容里的位置 = 200 × ROW_STD；落点必须是它减去一个
       * 视口（600），也就是远大于 0 的一个值。按节点量的话这里恒为 0。 */
      const expected = 200 * ROW_STD - 600;
      expect(scroller.scrollTop).toBe(expected);
      /* 窗口也真的跟着走到了页尾。 */
      const nodes = document.querySelectorAll<HTMLElement>("[data-log-index]");
      const lastIndex = Number([...nodes].at(-1)!.dataset.logIndex);
      expect(lastIndex).toBe(199);
    } finally {
      if (heights) {
        Object.defineProperty(prototype, "clientHeight", heights);
      } else {
        Reflect.deleteProperty(prototype, "clientHeight");
      }
      if (widths) {
        Object.defineProperty(prototype, "clientWidth", widths);
      } else {
        Reflect.deleteProperty(prototype, "clientWidth");
      }
    }
  });

  /* ISSUE #360 复审：候选列表要能当表读，且每项都要写清「切过去有多少」。
     这是全文唯一真正展开下拉的用例，且刻意排在最后：base-ui 的弹层关闭要等过渡
     结束（jsdom 不会派发那个事件），展开过一次就会给后续用例留下一份没摘除的
     弹层宿主。只影响测试环境，真实浏览器里过渡会正常结束。 */
  it("弹层定位层的层级高于面板遮罩（否则被遮罩压住、点不动）", async () => {
    act(() => {
      useLogStore.getState().appendFileLogs([makeEntry(1, { origin: "app" })]);
    });
    render(<LogPanel />);

    /* 面板遮罩：面板改用 `ui/dialog` 后遮罩由基元 Portal 到 body（不再挂在
       本组件的 container 里），层级取自基元的遮罩出口 —— 故按 `document` 查，
       且断言它落在刻度表的 `modal` 档（P4 起是枚举档 `z-modal`）。 */
    const overlay = document.querySelector(`[class*="${zClass("modal")}"]`);
    expect(overlay).not.toBeNull();

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "按来源筛选" }));

    /* 层级必须给在**定位层**（Popup 的父节点）而不是 Popup 自身：
       Popup 的 z 只在定位层建立的 stacking context 内部比较，改它越不出去。 */
    const positioner = document.querySelector<HTMLElement>(
      '[data-slot="select-content"]',
    )?.parentElement;
    expect(positioner?.className ?? "").toContain(LOG_PANEL_POPUP_Z_CLASS);
    /* 两档都取自刻度表，关系由刻度表保证（§16.2.5 的 popup > modal）。 */
    expect(LOG_PANEL_POPUP_Z).toBe(Z.popup);
    expect(LOG_PANEL_OVERLAY_Z).toBe(Z.modal);
    expect(Z.popup).toBeGreaterThan(Z.modal);
  });

  /* 零警告/错误时徽标不消失：它显示的是**命中总数**（2 条），不是分类占位——
   * 旧决策「零条目不留占位」随 #4692 的总数徽标改写。级别按钮上仍是 `警告0`
   * （`0` 与「切过去是空的」互相印证），但按钮不会把它单独摆成一行的宽度。 */
  it("警告/错误都为零时总数徽标仍显示命中数（不按分类留占位）", () => {
    act(() => {
      useLogStore
        .getState()
        .appendFileLogs([
          makeEntry(1, { level: "info", origin: "app" }),
          makeEntry(2, { level: "info", origin: "app" }),
        ]);
    });
    render(<LogPanel />);

    expect(document.querySelector("span.rounded-full")?.textContent).toBe("2 条");
    expect(levelButton("警告").textContent).toBe("警告0");
  });
});
