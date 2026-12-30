import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ModelTestComparePanel } from "./ModelTestComparePanel";
import type { CompareSession } from "./ModelTestComparePanel";
import type { ModelTestRun } from "./model-test-runs";

afterEach(cleanup);

const CANDIDATES = [
  { label: "模型甲", value: "model-a" },
  { label: "模型乙", value: "model-b" },
  { label: "模型丙", value: "model-c" },
];

const RUNS: Array<ModelTestRun> = [
  {
    durationMs: 1800,
    error: null,
    id: "run-b",
    kind: "chat",
    mode: "",
    model: "model-b",
    referenceImages: [],
    result: { kind: "chat", text: "乙的回复" },
    sessionKey: "chat::::model-b",
    startedAt: 2,
    status: "succeeded",
    values: { prompt: "p" },
  },
];

describe("ModelTestComparePanel（#5716）", () => {
  it("勾选 2–4 个候选后按 sessionKey 并行触发；不足 2 个时按钮禁用", () => {
    const onRun = vi.fn();
    render(
      <ModelTestComparePanel
        candidates={CANDIDATES}
        kind="chat"
        mode=""
        onCancel={vi.fn()}
        onRun={onRun}
        runs={[]}
        sessions={{}}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "多模型对比（2–4 个）" }));
    const runButton = screen.getByRole("button", { name: "并行（会计费）0 个模型" });
    expect(runButton).toHaveProperty("disabled", true);
    /* 主操作只有统一输入卡的实心「生成」；并行入口降为 outline（#5942）。 */
    expect(runButton.className).not.toContain("bg-primary-500");

    fireEvent.click(screen.getByRole("radio", { name: "模型甲" }));
    fireEvent.click(screen.getByRole("radio", { name: "模型乙" }));
    fireEvent.click(screen.getByRole("button", { name: "并行（会计费）2 个模型" }));

    expect(onRun).toHaveBeenCalledWith(["chat::::model-a", "chat::::model-b"]);
  });

  it("并排格显示各格状态 / 结果 / 耗时，进行中的格子可单独取消", () => {
    const onCancel = vi.fn();
    const sessions: Record<string, CompareSession> = {
      "chat::::model-a": { error: null, generating: true, result: null },
      "chat::::model-b": {
        error: null,
        generating: false,
        result: { kind: "chat", text: "乙的回复" },
      },
    };
    render(
      <ModelTestComparePanel
        candidates={CANDIDATES}
        kind="chat"
        mode=""
        onCancel={onCancel}
        onRun={vi.fn()}
        runs={RUNS}
        sessions={sessions}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "多模型对比（2–4 个）" }));
    fireEvent.click(screen.getByRole("radio", { name: "模型甲" }));
    fireEvent.click(screen.getByRole("radio", { name: "模型乙" }));
    fireEvent.click(screen.getByRole("button", { name: "并行（会计费）2 个模型" }));

    expect(screen.getByText("生成中")).toBeTruthy();
    expect(screen.getByText("成功")).toBeTruthy();
    expect(screen.getByText("乙的回复")).toBeTruthy();
    expect(screen.getByText("1800 ms")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "取消 模型甲" }));
    expect(onCancel).toHaveBeenCalledWith("chat::::model-a");
  });

  it("用途或模式切换后清空已选与已启动状态，旧选择不会带进新上下文", () => {
    const onRun = vi.fn();
    const { rerender } = render(
      <ModelTestComparePanel
        candidates={CANDIDATES}
        kind="chat"
        mode=""
        onCancel={vi.fn()}
        onRun={onRun}
        runs={[]}
        sessions={{}}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "多模型对比（2–4 个）" }));
    fireEvent.click(screen.getByRole("radio", { name: "模型甲" }));
    fireEvent.click(screen.getByRole("radio", { name: "模型乙" }));
    fireEvent.click(screen.getByRole("button", { name: "并行（会计费）2 个模型" }));
    expect(onRun).toHaveBeenCalledTimes(1);

    rerender(
      <ModelTestComparePanel
        candidates={[
          { label: "模型甲", value: "wf::a" },
          { label: "模型乙", value: "wf::b" },
        ]}
        kind="image"
        mode="T2I"
        onCancel={vi.fn()}
        onRun={onRun}
        runs={[]}
        sessions={{}}
      />,
    );
    const runButton = screen.getByRole("button", { name: "并行（会计费）0 个模型" });
    expect(runButton).toHaveProperty("disabled", true);
    expect(screen.getByRole("radio", { name: "模型甲" }).getAttribute("aria-checked")).toBe(
      "false",
    );

    rerender(
      <ModelTestComparePanel
        candidates={[
          { label: "模型甲", value: "model-a" },
          { label: "模型乙", value: "model-b" },
        ]}
        kind="image"
        mode="T2I"
        onCancel={vi.fn()}
        onRun={onRun}
        runs={[]}
        sessions={{}}
      />,
    );
    expect(screen.getByRole("button", { name: "并行（会计费）0 个模型" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByRole("radio", { name: "模型甲" }).getAttribute("aria-checked")).toBe(
      "false",
    );
  });
});
