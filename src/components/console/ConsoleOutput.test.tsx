// 控制台输出工具条（#5819）：搜索高亮 / 下一处、只看错误、复制全部与下载 .log
// 都只改展示或带走原文，不改原始输出。
import type { ComponentProps } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ToastProvider } from "~/components/studio/panels/ToastProvider";

const io = vi.hoisted(() => ({
  copyText: vi.fn(() => Promise.resolve(true)),
  downloadText: vi.fn(),
}));
vi.mock("~/lib/browser-io", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory75(io),
);

import { ConsoleOutput } from "./ConsoleOutput";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const OUTPUT = ["build ok", "Error: first", "still fine", "error: second"].join("\n");

function view(over: Partial<ComponentProps<typeof ConsoleOutput>> = {}) {
  return (
    <ToastProvider>
      <ConsoleOutput
        emptyHint="命令运行后，标准输出和错误会实时显示在这里。在左侧选择一条常用命令，或直接在下面输入；按回车执行。"
        output={OUTPUT}
        running={false}
        stopped={false}
        verdict={null}
        verdictOk
        {...over}
      />
    </ToastProvider>
  );
}

describe("ConsoleOutput 工具条（#5819）", () => {
  it("搜索命中数可前后跳转，命中片段高亮", async () => {
    render(view());
    fireEvent.change(screen.getByLabelText("搜索控制台输出"), { target: { value: "error" } });
    await expect.poll(() => screen.getByRole("status").textContent).toContain("1 / 2");
    expect(document.querySelectorAll("mark")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "下一处匹配" }));
    expect(screen.getByRole("status").textContent).toContain("2 / 2");
    fireEvent.click(screen.getByRole("button", { name: "上一处匹配" }));
    expect(screen.getByRole("status").textContent).toContain("1 / 2");
  });

  it("只看错误只改展示；复制与下载拿到的仍是完整原文", () => {
    render(view());
    fireEvent.click(screen.getByRole("button", { name: "只看错误" }));
    expect(screen.queryByText(/still fine/)).toBeNull();
    expect(screen.getByText(/first/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "只看错误" }));
    expect(screen.getByText(/still fine/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "复制全部" }));
    expect(io.copyText).toHaveBeenCalledWith(OUTPUT);
    fireEvent.click(screen.getByRole("button", { name: "下载 .log" }));
    expect(io.downloadText).toHaveBeenCalledWith(
      OUTPUT,
      expect.stringMatching(/^console-.*\.log$/),
      "text/plain;charset=utf-8",
    );
  });

  it("没有输出时复制 / 下载禁用", () => {
    render(view({ output: "" }));
    expect(screen.getByRole("button", { name: "复制全部" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "下载 .log" })).toBeDisabled();
  });

  it("空态三句话：标题 / 说明 / 下一步都在（#5944）", () => {
    render(view({ output: "" }));
    expect(screen.getByText("还没有输出")).toBeTruthy();
    expect(screen.getByText(/标准输出和错误会实时显示在这里/)).toBeTruthy();
    expect(screen.getByText(/按回车执行/)).toBeTruthy();
  });
});
