import { afterEach, beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import type { TaskLogEntry } from "~/lib/workshop/generation-client";
import { LogsCard, ModelTestResultPanel } from "./ModelTestResultPanel";
import { formatClock } from "~/lib/time-format";

const clockMock = vi.hoisted(() => vi.fn((value: number) => `T${String(value)}`));
vi.mock("~/lib/time-format", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory40(clockMock),
);

const line = (msg: string, t: number): TaskLogEntry => ({ level: "info", msg, t });

/* happy-dom 对 scrollTo 的实现不承载「滚没滚」语义，测试里直接数调用次数：
 * 开 → 每次日志变化滚一次；关 → 一次都不滚。经属性描述符换装，避免直接引用
 * 原型方法（unbound-method）。 */
const scrollToMock = vi.fn();
const scrollToDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTo");

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollTo", {
    configurable: true,
    value: scrollToMock,
    writable: true,
  });
});
afterAll(() => {
  if (scrollToDescriptor !== undefined) {
    Object.defineProperty(Element.prototype, "scrollTo", scrollToDescriptor);
  }
});
afterEach(() => {
  cleanup();
  scrollToMock.mockClear();
});

describe("ModelTestResultPanel 的运行状态", () => {
  function renderState(
    error: string | null,
    usage: {
      cachedTokens?: number;
      completionTokens?: number;
      firstTokenMs?: number | null;
      promptTokens?: number;
      totalTokens?: number;
    } | null = null,
    opts: { referenceImages?: Array<string>; resultUrl?: string } = {},
  ) {
    const controller = {
      error,
      generating: false,
      generatingSince: null,
      openBusy: false,
      openResultInBrowser: vi.fn(),
      referenceImages: opts.referenceImages ?? [],
      requestRows: [],
      responseRows: [],
      result: opts.resultUrl === undefined ? null : { kind: "image" as const, url: opts.resultUrl },
      taskLogs: [],
      usage,
      workflowProgress: null,
    };
    return render(
      <ModelTestResultPanel c={controller} excerptPretty={false} onExcerptPretty={vi.fn()} />,
    );
  }

  it("有用法读数时显示 Token / 缓存 / 首 Token 与「费用未配置」（#5718）", () => {
    window.localStorage.clear();
    renderState(null, {
      cachedTokens: 1,
      completionTokens: 2,
      firstTokenMs: null,
      promptTokens: 3,
      totalTokens: 5,
    });
    expect(screen.getByText("Token")).toBeTruthy();
    expect(screen.getByText(/入 3 \/ 出 2 \/ 总 5/)).toBeTruthy();
    expect(screen.getByText("缓存命中")).toBeTruthy();
    expect(screen.getByText("未提供（非流式）")).toBeTruthy();
    expect(screen.getByText(/未配置/)).toBeTruthy();
  });

  it("取消显示独立的已取消状态，不冒充执行失败", () => {
    renderState("已取消生成");
    expect(screen.getByText("已取消", { exact: true })).toBeTruthy();
    expect(screen.queryByText("执行失败", { exact: true })).toBeNull();
  });

  it("真实失败仍显示执行失败和错误原因", () => {
    renderState("连接失败");
    expect(screen.getByText("执行失败", { exact: true })).toBeTruthy();
    expect(screen.getByText("连接失败", { exact: true })).toBeTruthy();
    expect(screen.queryByText("已取消", { exact: true })).toBeNull();
  });

  it("状态徽标与「产物」标题同一行，不再显示「状态」标签", () => {
    renderState(null);
    expect(screen.queryByText("状态")).toBeNull();
    const header = screen.getByText("产物").parentElement;
    if (header === null) {
      throw new Error("产物标题缺少标题行容器");
    }
    expect(within(header).getByText("待生成")).toBeTruthy();
  });

  it("图像结果 + 本次有参考图 ⇒ 产物区给「原图对比」；没参考图时不给", () => {
    renderState(null, null, {
      referenceImages: ["data:image/png;base64,aaa"],
      resultUrl: "https://x/out.png",
    });
    expect(screen.getByRole("radiogroup", { name: "对比方式" })).toBeTruthy();
    /* 文生图（本次没有参考图）不该被塞进一个只能空转的对比框。 */
    cleanup();
    renderState(null, null, { resultUrl: "https://x/out.png" });
    expect(screen.queryByRole("radiogroup", { name: "对比方式" })).toBeNull();
  });
});

describe("LogsCard 的空态描述", () => {
  it("无日志时不显示「点「生成」后实时显示」，有日志时仍显示最近条数", () => {
    const view = render(<LogsCard logs={[]} />);
    expect(screen.queryByText("点「生成」后实时显示")).toBeNull();

    view.rerender(<LogsCard logs={[line("第一条", 1), line("第二条", 2)]} />);
    expect(screen.getByText("最近 2 行")).toBeTruthy();
  });
});

describe("LogsCard 的自动滚动开关（#4743）", () => {
  it("默认开启：挂载与日志追加都滚到底部", () => {
    const view = render(<LogsCard logs={[line("第一条", 1)]} />);
    expect(scrollToMock).toHaveBeenCalledTimes(1);
    view.rerender(<LogsCard logs={[line("第一条", 1), line("第二条", 2)]} />);
    expect(scrollToMock).toHaveBeenCalledTimes(2);
  });

  it("关掉开关后日志追加不再滚底（用户上翻不被拉回）", () => {
    const view = render(<LogsCard logs={[line("第一条", 1)]} />);
    /* 点文字标签（用户真实动作）；直接点勾选框会被 happy-dom 的 label 激活
     * 行为二次转发，不作为判据。 */
    fireEvent.click(screen.getByText("自动滚动"));
    view.rerender(<LogsCard logs={[line("第一条", 1), line("第二条", 2), line("第三条", 3)]} />);
    expect(scrollToMock).toHaveBeenCalledTimes(1);
  });

  it("重新打开后恢复跟随（切回开启本身也立即贴底一次）", () => {
    const view = render(<LogsCard logs={[line("第一条", 1)]} />);
    const label = screen.getByText("自动滚动");
    fireEvent.click(label);
    fireEvent.click(label);
    view.rerender(<LogsCard logs={[line("第一条", 1), line("第二条", 2)]} />);
    /* 挂载 1 + 切回开启立即贴底 1 + 日志追加 1。 */
    expect(scrollToMock).toHaveBeenCalledTimes(3);
  });
});

describe("LogsCard 的大屏查看入口（#4743）", () => {
  it("给了 onOpenScreen 才出现「大屏查看」按钮，点击回调", () => {
    const onOpenScreen = vi.fn();
    const view = render(<LogsCard logs={[line("第一条", 1)]} onOpenScreen={onOpenScreen} />);
    const button = screen.getByRole("button", { name: "大屏查看" });
    fireEvent.click(button);
    expect(onOpenScreen).toHaveBeenCalledTimes(1);

    view.rerender(<LogsCard logs={[line("第一条", 1)]} />);
    expect(screen.queryByRole("button", { name: "大屏查看" })).toBeNull();
  });
});

describe("LogsCard 的日志时刻（#5290）", () => {
  it("逐行时刻经 formatClock 统一出口输出", () => {
    clockMock.mockClear();
    render(<LogsCard logs={[line("第一条", 123)]} />);
    expect(formatClock).toHaveBeenCalledWith(123);
    expect(screen.getByText("T123")).toBeTruthy();
  });

  it("同一组 props 重渲染不重复格式化（逐行时刻纳入 useMemo 派生）", () => {
    const logs = [line("第一条", 1), line("第二条", 2)];
    clockMock.mockClear();
    const view = render(<LogsCard logs={logs} />);
    expect(clockMock).toHaveBeenCalledTimes(2);
    view.rerender(<LogsCard logs={logs} />);
    expect(clockMock).toHaveBeenCalledTimes(2);
  });
});

describe("LogsCard 的实时播报（#5711）", () => {
  it("日志容器是 polite 的 log 活区，只播报新增行（历史行保留、不重写）", () => {
    const view = render(<LogsCard logs={[line("第一条", 1)]} />);
    const log = screen.getByRole("log", { name: "执行日志" });
    expect(log).toHaveAttribute("aria-live", "polite");
    expect(log).toHaveAttribute("aria-relevant", "additions");
    expect(within(log).getByText("第一条")).toBeTruthy();

    view.rerender(<LogsCard logs={[line("第一条", 1), line("第二条", 2)]} />);
    /* 新增行进同一个 log 活区；历史行原样保留 —— 读屏只收到「追加」。 */
    expect(within(log).getByText("第二条")).toBeTruthy();
    expect(within(log).getByText("第一条")).toBeTruthy();
    expect(scrollToMock).toHaveBeenCalledTimes(2);
  });

  it("关掉自动滚动：新行仍进活区，但不抢滚动与焦点（用户阅读位置不被拉走）", () => {
    const view = render(<LogsCard logs={[line("第一条", 1)]} />);
    fireEvent.click(screen.getByText("自动滚动"));
    view.rerender(<LogsCard logs={[line("第一条", 1), line("第二条", 2)]} />);

    const log = screen.getByRole("log", { name: "执行日志" });
    expect(within(log).getByText("第二条")).toBeTruthy();
    /* 挂载时滚过一次；关掉后追加不再 scrollTo。 */
    expect(scrollToMock).toHaveBeenCalledTimes(1);
    expect(document.activeElement).not.toBe(log);
  });
});
