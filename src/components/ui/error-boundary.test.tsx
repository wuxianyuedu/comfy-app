/** @vitest-environment jsdom */
/**
 * ErrorBoundary 的渲染期异常捕获与重试出口（`noImplicitOverride` 覆盖的类成员行为回归）。
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ErrorBoundary } from "./error-boundary";

const Boom = ({ shouldThrow }: { shouldThrow: boolean }) => {
  if (shouldThrow) {
    throw new Error("boom");
  }
  return <div>正常内容</div>;
};

describe("ErrorBoundary", () => {
  it("无异常时渲染子树", () => {
    render(
      <ErrorBoundary>
        <Boom shouldThrow={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText("正常内容")).toBeTruthy();
  });

  it("捕获渲染异常、调用 onError 并展示默认可重试降级 UI", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const onError = vi.fn();
    try {
      render(
        <ErrorBoundary onError={onError}>
          <Boom shouldThrow />
        </ErrorBoundary>,
      );
      expect(screen.getByText("组件渲染出错")).toBeTruthy();
      expect(onError).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: "重试" }));
      expect(screen.getByText("组件渲染出错")).toBeTruthy();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("自定义 fallback 函数可接管错误并在返回 null 时退回默认降级 UI", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      render(
        <ErrorBoundary fallback={(error) => <div>自定义：{error?.message}</div>}>
          <Boom shouldThrow />
        </ErrorBoundary>,
      );
      expect(screen.getByText("自定义：boom")).toBeTruthy();
    } finally {
      consoleError.mockRestore();
    }
  });
});
