import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ModelTestRunHistory } from "./ModelTestRunHistory";
import type { ModelTestRun } from "./model-test-runs";
import { formatClock } from "~/lib/time-format";

/* 计数桩：判「时刻走统一出口」+「同一组 props 重渲染不重复格式化」。 */
const clockMock = vi.hoisted(() => vi.fn((value: number) => `T${String(value)}`));
vi.mock("~/lib/time-format", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory40(clockMock),
);

const run = (
  id: string,
  prompt: string,
  status: ModelTestRun["status"] = "succeeded",
): ModelTestRun => ({
  durationMs: 1250,
  endpoint: "http://127.0.0.1:11434/v1/chat/completions",
  error: status === "failed" ? "429 rate limit" : null,
  id,
  kind: "chat",
  mode: "CHAT",
  model: "qwen3-8b",
  result: status === "succeeded" ? { kind: "chat", text: "pong" } : null,
  referenceImages: [],
  sessionKey: "chat::CHAT::qwen3-8b",
  startedAt: 1_700_000_000_000,
  status,
  values: { prompt, seed: "42" },
});

afterEach(cleanup);

describe("ModelTestRunHistory", () => {
  it("当前模型没有记录时仍保留面板、空态可切到全部模型", () => {
    const onScopeChange = vi.fn();
    const { rerender } = render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onScopeChange={onScopeChange}
        onView={vi.fn()}
        runs={[]}
        scope="current"
      />,
    );
    expect(screen.getByText("运行记录")).toBeTruthy();
    expect(screen.getByText("当前模型还没有运行记录。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "查看全部模型" }));
    expect(onScopeChange).toHaveBeenCalledWith("all");
    expect(screen.getByRole("button", { name: "清空运行记录" })).toHaveProperty("disabled", true);

    rerender(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onScopeChange={onScopeChange}
        onView={vi.fn()}
        runs={[]}
        scope="all"
      />,
    );
    expect(screen.getByText("还没有任何运行记录。")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "查看全部模型" })).toBeNull();
  });

  it("勾选两次运行后展示参数差异、错误分类与耗时", () => {
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={[run("new", "第二条", "failed"), run("old", "第一条")]}
      />,
    );
    expect(screen.getByText("限流或额度")).toBeTruthy();
    expect(screen.getAllByText(/1\.3 s · 2 项参数/)).toHaveLength(2);
    for (const box of screen.getAllByRole("checkbox").slice(0, 2)) {
      fireEvent.click(box);
    }
    expect(screen.getByText(/A \/ B 参数对比 · 1 项不同/)).toBeTruthy();
    const referenceRow = screen.getByText("参考图组").closest("tr");
    expect(referenceRow?.textContent).toContain("—");
    expect(referenceRow?.textContent).not.toContain("[object");
    // 提示词现在既在行内摘要出现、也在 A/B 参数表出现（≥2 处）（#6581）。
    expect(screen.getAllByText("第一条").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("第二条").length).toBeGreaterThanOrEqual(2);
  });

  it("长参数只在展示截断后尾部不同，也计入真实差异", () => {
    const prefix = "x".repeat(200);
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={[run("new", `${prefix}B`), run("old", `${prefix}A`)]}
      />,
    );
    for (const box of screen.getAllByRole("checkbox").slice(0, 2)) {
      fireEvent.click(box);
    }
    expect(screen.getByText(/A \/ B 参数对比 · 1 项不同/)).toBeTruthy();
    const promptRow = screen.getByText("prompt").closest("tr");
    expect(promptRow?.className).toContain("bg-warning/5");
  });

  it("参考图组按完整内容比较并随历史重跑原样交回", () => {
    const onRetry = vi.fn();
    const older = { ...run("old", "same"), referenceImages: ["data:image/png;base64,old"] };
    const newer = { ...run("new", "same"), referenceImages: ["data:image/png;base64,new"] };
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={onRetry}
        onView={vi.fn()}
        runs={[newer, older]}
      />,
    );
    for (const box of screen.getAllByRole("checkbox").slice(0, 2)) {
      fireEvent.click(box);
    }
    expect(screen.getByText(/A \/ B 参数对比 · 1 项不同/)).toBeTruthy();
    expect(screen.getByText("参考图组")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "按此参数重跑" })[0]!);
    expect(onRetry).toHaveBeenCalledWith(newer);
  });

  it("参考图组差异判定每次渲染只做一次，且与差异计数共用同一结果", () => {
    const older = { ...run("old", "same"), referenceImages: ["data:image/png;base64,old"] };
    const newer = { ...run("new", "same"), referenceImages: ["data:image/png;base64,new"] };
    const stringify = vi.spyOn(JSON, "stringify");
    const { rerender } = render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={[newer, older]}
      />,
    );
    for (const box of screen.getAllByRole("checkbox").slice(0, 2)) {
      fireEvent.click(box);
    }
    const afterSelection = stringify.mock.calls.length;
    // 参考图组是字符串数组，逐项比较不应产生任何 JSON.stringify；其它展示逻辑也不该序列化它。
    expect(
      stringify.mock.calls.some(
        ([value]) => Array.isArray(value) && value.includes("data:image/png;base64,old"),
      ),
    ).toBe(false);
    stringify.mockClear();
    rerender(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={[newer, older]}
      />,
    );
    // 同一组 props 重渲染时派生布尔仍由 useMemo 缓存，不重复计算。
    expect(stringify.mock.calls.length).toBe(0);
    expect(afterSelection).toBe(0);
    expect(screen.getByText(/A \/ B 参数对比 · 1 项不同/)).toBeTruthy();
    expect(screen.getByText("参考图组").closest("tr")?.className).toContain("bg-warning/5");
    stringify.mockRestore();
  });

  it("最多保留两个对比项，并支持按历史参数重跑与清空", () => {
    const onRetry = vi.fn();
    const onClear = vi.fn();
    const runs = [run("a", "A"), run("b", "B"), run("c", "C")];
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={onClear}
        onRetry={onRetry}
        onView={vi.fn()}
        runs={runs}
      />,
    );
    const boxes = screen.getAllByRole("checkbox");
    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[1]!);
    fireEvent.click(boxes[2]!);
    expect(
      screen.getAllByRole("checkbox").filter((box) => box.getAttribute("aria-checked") === "true"),
    ).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "按此参数重跑" })[1]!);
    expect(onRetry).toHaveBeenCalledWith(runs[1]);
    fireEvent.click(screen.getByRole("button", { name: "清空运行记录" }));
    expect(onClear).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("当前模型的 3 条运行记录");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onClear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "清空运行记录" }));
    fireEvent.click(screen.getByRole("button", { name: "确认清空" }));
    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.queryByText(/A \/ B 参数对比/)).toBeNull();
    expect(
      screen.getAllByRole("checkbox").filter((box) => box.getAttribute("aria-checked") === "true"),
    ).toHaveLength(0);
  });

  it("全部模型范围确认文案按范围与条数给出，并展示持久化提示", () => {
    const onClear = vi.fn();
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={onClear}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={[run("a", "A"), run("b", "B")]}
        scope="all"
        storageNotice="运行记录已省略较早的 2 条"
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("运行记录已省略较早的 2 条");
    fireEvent.click(screen.getByRole("button", { name: "清空运行记录" }));
    expect(screen.getByRole("alert").textContent).toContain("全部模型的 2 条运行记录");
  });

  it("时刻经 formatClock 统一出口，aria-label 与显示文本共用同一字符串", () => {
    clockMock.mockClear();
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={[run("a", "A")]}
      />,
    );
    expect(formatClock).toHaveBeenCalledWith(1_700_000_000_000);
    expect(screen.getByText("T1700000000000")).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "对比 T1700000000000 的运行" })).toBeTruthy();
  });

  it("同一组 props 重渲染不重复逐行格式化（行时刻纳入 useMemo 派生）", () => {
    const runs = [run("a", "A"), run("b", "B")];
    clockMock.mockClear();
    const view = render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={runs}
      />,
    );
    expect(clockMock).toHaveBeenCalledTimes(2);
    view.rerender(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={runs}
      />,
    );
    expect(clockMock).toHaveBeenCalledTimes(2);
  });

  it("点「查看」把该次运行整份交回 onView（#6576）", () => {
    const onView = vi.fn();
    const target = run("a", "A");
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={onView}
        runs={[target]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "查看 T1700000000000 的运行" }));
    expect(onView).toHaveBeenCalledWith(target);
  });

  it("勾选两次运行后，A/B 区并排给出两次运行的结果（#6576）", () => {
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={[run("new", "第二条"), run("old", "第一条")]}
      />,
    );
    for (const box of screen.getAllByRole("checkbox").slice(0, 2)) {
      fireEvent.click(box);
    }
    expect(screen.getByText("运行 A 结果")).toBeTruthy();
    expect(screen.getByText("运行 B 结果")).toBeTruthy();
    // 两条 chat 运行的产物文本都摆出来。
    expect(screen.getAllByText("pong").length).toBeGreaterThanOrEqual(2);
  });

  it("行内显示提示词，点「展开参数」摊开该次运行的完整参数明细（#6581）", () => {
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={[run("a", "hello world")]}
      />,
    );
    // 未展开：行内有提示词，但没有单行参数表的「值」表头。
    expect(screen.getByText("hello world")).toBeTruthy();
    expect(screen.queryByText("值")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "展开参数" }));
    // 展开后出现单行参数表（表头「值」+ prompt / seed 明细），按钮文案翻转。
    expect(screen.getByText("值")).toBeTruthy();
    expect(screen.getByText("收起参数")).toBeTruthy();
    expect(screen.getByText("seed")).toBeTruthy();
  });

  it("每行显示产物缩略图：图片给小方图、对话给色块、无产物给占位（#6597）", () => {
    const imgRun: ModelTestRun = {
      ...run("img", "A"),
      kind: "image",
      result: { kind: "image", url: "/generated/a.png" },
    };
    const chatRun: ModelTestRun = { ...run("chat", "B"), kind: "chat" };
    const failedRun: ModelTestRun = { ...run("fail", "C", "failed"), kind: "image", result: null };
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={[imgRun, chatRun, failedRun]}
      />,
    );
    expect(screen.getByRole("img", { name: "运行结果缩略图" })).toBeTruthy();
    expect(screen.getByText("回复")).toBeTruthy();
    expect(screen.getByText("无产物")).toBeTruthy();
  });

  it("展开参数：seed 行显示实际使用的 seed，并列出「seed 模式」四态（#6602）", () => {
    const target: ModelTestRun = {
      ...run("a", "hello"),
      kind: "image",
      actualSeed: "941524759465139",
      seedMode: "random",
      values: { prompt: "hello", seed: "42" },
    };
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={[target]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "展开参数" }));
    const seedRow = screen.getByText("seed").closest("tr");
    expect(seedRow?.textContent).toContain("941524759465139");
    expect(seedRow?.textContent).not.toContain("42");
    const modeRow = screen.getByText("seed 模式").closest("tr");
    expect(modeRow?.textContent).toContain("随机值");
  });

  it("没回读到实际 seed / 四态：seed 行回落输入值，且不出现「seed 模式」行（#6602）", () => {
    const target: ModelTestRun = {
      ...run("a", "hello"),
      kind: "image",
      values: { prompt: "hello", seed: "42" },
    };
    render(
      <ModelTestRunHistory
        generating={false}
        onClear={vi.fn()}
        onRetry={vi.fn()}
        onView={vi.fn()}
        runs={[target]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "展开参数" }));
    const seedRow = screen.getByText("seed").closest("tr");
    expect(seedRow?.textContent).toContain("42");
    expect(screen.queryByText("seed 模式")).toBeNull();
  });
});
