/** 执行日志时间线关键词搜索：过滤（正文/来源、大小写不敏感）、计数收窄、高亮与空态清空。 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { TaskLogTimeline } from "./TaskLogTimeline";
import type { TaskLogEntry } from "~/lib/workshop/generation-client";

afterEach(cleanup);

const LOGS: Array<TaskLogEntry> = [
  { t: 1000, level: "info", msg: "开始 ComfyUI 调用" },
  { t: 2000, level: "warn", msg: "慢请求 1200ms", src: "src/api/task.ts:12" },
  { t: 3000, level: "error", msg: "连接失败 timeout" },
];

function rowTexts(container: HTMLElement): Array<string> {
  return [...container.querySelectorAll('[data-testid="task-log-line"]')].map(
    (el) => el.textContent,
  );
}

function chipStartingWith(prefix: string): HTMLElement {
  const chip = screen.getAllByRole("radio").find((radio) => radio.textContent.startsWith(prefix));
  if (chip === undefined) {
    throw new Error(`未找到级别 chip：${prefix}`);
  }
  return chip;
}

describe("TaskLogTimeline 执行日志搜索", () => {
  it("按正文与来源过滤（大小写不敏感）并高亮正文命中", () => {
    const { container } = render(<TaskLogTimeline logs={LOGS} rowTestId="task-log-line" />);
    const input = screen.getByLabelText("搜索日志");

    fireEvent.change(input, { target: { value: "comfyui" } });
    expect(rowTexts(container)).toHaveLength(1);
    expect(rowTexts(container)[0]).toContain("开始 ComfyUI 调用");
    const marks = container.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe("ComfyUI");

    fireEvent.change(input, { target: { value: "TASK.TS" } });
    expect(rowTexts(container)).toHaveLength(1);
    expect(rowTexts(container)[0]).toContain("慢请求 1200ms");
  });

  it("与级别筛选 AND 组合，级别计数随搜索收窄", () => {
    const { container } = render(<TaskLogTimeline logs={LOGS} rowTestId="task-log-line" />);
    fireEvent.change(screen.getByLabelText("搜索日志"), { target: { value: "timeout" } });

    expect(chipStartingWith("全部").textContent).toContain("1");
    expect(chipStartingWith("错误").textContent).toContain("1");

    fireEvent.click(chipStartingWith("错误"));
    expect(rowTexts(container)).toHaveLength(1);
    expect(rowTexts(container)[0]).toContain("连接失败 timeout");

    fireEvent.change(screen.getByLabelText("搜索日志"), { target: { value: "慢请求" } });
    expect(rowTexts(container)).toHaveLength(0);
    expect(screen.getByText("没有匹配的日志")).toBeTruthy();
  });

  it("无匹配时显示空态并可一键清空搜索与级别筛选", () => {
    const { container } = render(<TaskLogTimeline logs={LOGS} rowTestId="task-log-line" />);
    fireEvent.click(chipStartingWith("警告"));
    fireEvent.change(screen.getByLabelText("搜索日志"), { target: { value: "不存在关键字" } });
    expect(screen.getByText("没有匹配的日志")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "清空搜索与筛选" }));
    expect(screen.getByLabelText("搜索日志")).toHaveValue("");
    expect(rowTexts(container)).toHaveLength(3);
    expect(chipStartingWith("全部").getAttribute("aria-checked")).toBe("true");
  });

  it("清空搜索按钮只清空关键词", () => {
    const { container } = render(<TaskLogTimeline logs={LOGS} rowTestId="task-log-line" />);
    const input = screen.getByLabelText("搜索日志");
    fireEvent.change(input, { target: { value: "timeout" } });
    expect(rowTexts(container)).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "清空搜索" }));
    expect(input).toHaveValue("");
    expect(rowTexts(container)).toHaveLength(3);
  });
});
