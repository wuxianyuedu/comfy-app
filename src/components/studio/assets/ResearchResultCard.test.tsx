/**
 * ResearchResultCard 的加载 / 失败态（#5936 P2，§3.16.2 第 8 条）：
 *  - 失败：说「生成失败：<原因>」并指回重试入口，不再只贴原始错误；
 *  - 加载中：用与成品同尺寸的骨架，不再居中星标冒充等待。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "~/components/ui/tooltip";
import {
  commitClippedWidthStubs,
  restoreClippedWidthStubs,
  stubClippedWidth,
} from "../../../../tests/helpers/clipped-width";

import { ResearchResultCard } from "./ResearchResultCard";

afterEach(() => {
  cleanup();
  restoreClippedWidthStubs();
});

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
      {...(onRetry === undefined ? {} : { onRetry })}
      result={{
        ...result,
        ...(result.status === "done" ? { url: "https://x.test/a.png" } : {}),
      }}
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

  /**
   * 卡名走 `TruncatedText`（#3790 的唯一截断出口），而 #6072 之后那层 Tooltip 基元
   * **只在真被截断时才挂**。jsdom / happy-dom 不做布局（`scrollWidth` 恒 0）⇒ 不桩
   * 宽度的话这条永远只覆盖「没截断」那半，而「截断」那半正是本 PR 动的分支。
   * 所以两侧各判一次：桩出来时点得到触发器，桩撤掉时连基元都不在。
   */
  it("卡名走 TruncatedText：没截断时不挂 Tooltip 基元", () => {
    renderCard({ status: "pending" });
    const text = screen.getByText("甲");
    expect(text.tagName).toBe("SPAN");
    expect(text.className).toContain("truncate");
    expect(document.querySelector('[data-slot="tooltip-trigger"]')).toBeNull();
  });

  it("卡名走 TruncatedText：真截断时那层基元才挂上（悬浮看全）", () => {
    commitClippedWidthStubs();
    stubClippedWidth("甲");
    render(
      <TooltipProvider delay={0}>
        <ResearchResultCard
          id="p1"
          imageLabel="甲 特效"
          name="甲"
          onAddToLibrary={vi.fn()}
          onCancel={vi.fn()}
          result={{ status: "pending" }}
        />
      </TooltipProvider>,
    );
    const text = screen.getByText("甲");
    expect(text).toHaveAttribute("data-slot", "tooltip-trigger");
  });
});
