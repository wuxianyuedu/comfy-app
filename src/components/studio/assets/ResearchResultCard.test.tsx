/**
 * ResearchResultCard 的加载 / 失败态（#5936 P2，§3.16.2 第 8 条）：
 *  - 失败：说「生成失败：<原因>」并指回重试入口，不再只贴原始错误；
 *  - 加载中：用与成品同尺寸的骨架，不再居中星标冒充等待。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { ResearchResultCard } from "./ResearchResultCard";

afterEach(cleanup);

function renderCard(result: { error?: string; status: "done" | "failed" | "pending" }) {
  return render(
    <ResearchResultCard
      id="p1"
      imageLabel="甲 特效"
      name="甲"
      onAddToLibrary={vi.fn()}
      onCancel={vi.fn()}
      result={{ ...result, url: result.status === "done" ? "https://x.test/a.png" : undefined }}
    />,
  );
}

describe("ResearchResultCard — 失败 / 加载态（#5936）", () => {
  it("失败：给「生成失败：<原因>」+ 指回「批量生图」重试", () => {
    renderCard({ status: "failed", error: "上游 502" });
    expect(screen.getByText(/生成失败/)).toBeTruthy();
    expect(screen.getByText(/上游 502/)).toBeTruthy();
    expect(screen.getByText(/点上方「批量生图」重试/)).toBeTruthy();
  });

  it("加载中：骨架占位（data-slot=skeleton），不再居中星标", () => {
    renderCard({ status: "pending" });
    expect(document.querySelector('[data-slot="skeleton"]')).toBeTruthy();
    expect(screen.queryByTestId("sparkles-placeholder")).toBeNull();
  });
});
