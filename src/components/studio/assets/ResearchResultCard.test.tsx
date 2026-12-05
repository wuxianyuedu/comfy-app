/**
 * ResearchResultCard 的加载 / 失败态（#5936 P2，§3.16.2 第 8 条）：
 *  - 失败：说「生成失败：<原因>」并指回重试入口，不再只贴原始错误；
 *  - 加载中：用与成品同尺寸的骨架，不再居中星标冒充等待。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ResearchResultCard } from "./ResearchResultCard";

afterEach(cleanup);

function renderCard(
  result: { error?: string; status: "done" | "failed" | "pending" },
  onRetry?: () => void,
) {
  return render(
    <ResearchResultCard
      id="p1"
      imageLabel="甲 特效"
      name="甲"
      onAddToLibrary={vi.fn()}
      onCancel={vi.fn()}
      onRetry={onRetry}
      result={{ ...result, url: result.status === "done" ? "https://x.test/a.png" : undefined }}
    />,
  );
}

describe("ResearchResultCard — 失败 / 加载态（#5936 / #5933）", () => {
  it("失败：给「生成失败：<原因>」+「按同配方重试」按钮", () => {
    const onRetry = vi.fn();
    renderCard({ status: "failed", error: "上游 502" }, onRetry);
    expect(screen.getByText(/生成失败/)).toBeTruthy();
    expect(screen.getByText(/上游 502/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "按同配方重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("加载中：骨架占位（data-slot=skeleton），不再居中星标", () => {
    renderCard({ status: "pending" });
    expect(document.querySelector('[data-slot="skeleton"]')).toBeTruthy();
    expect(screen.queryByTestId("sparkles-placeholder")).toBeNull();
  });

  it("卡名走 TruncatedText（真截断时悬浮看全）", () => {
    renderCard({ status: "pending" });
    const trigger = [...document.querySelectorAll('[data-slot="tooltip-trigger"]')].find(
      (el) => el.textContent === "甲",
    );
    expect(trigger).toBeTruthy();
  });
});
