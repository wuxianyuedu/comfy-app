/**
 * ShotReviewDialog 的三条设计契约（#5985）：
 *  P1 强调错位：这一屏唯一实心是人工「通过」（primary-solid），页脚的
 *     「改提示词重生成」降为 outline（不再只在失败分支抢主操作）。
 *  P3 加载态：与结果同形的骨架（徽标 + 两行），不再一句「正在评审…」。
 *  P3 错误态：块内给「为什么 + 怎么重试」——「评审失败：<原因>」+ 内联「重新评审」。
 *
 * useShotReview 与校准读数全部替身化；HumanVerdictRow 用真实件（要验它的实心变体）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

type Controller = {
  error: string;
  humanVerdict: unknown;
  regenerate: ReturnType<typeof vi.fn>;
  regenerating: boolean;
  review: ReturnType<typeof vi.fn>;
  reviewing: boolean;
  setRating: ReturnType<typeof vi.fn>;
  submitVerdict: ReturnType<typeof vi.fn>;
  verdict: null | { issues: Array<string>; pass: boolean; suggestion?: string };
};

let controller: Controller;
vi.mock("./hooks/use-shot-review", () => ({
  useShotReview: () => controller,
}));
vi.mock("~/lib/production/run-client", () => ({
  // 校准读数是点缀，测试里给空，避免真实网络。
  fetchReviewCalibration: () => Promise.resolve(null),
}));

import { ShotReviewDialog } from "./ShotReviewDialog";

afterEach(() => {
  cleanup();
});

function freshController(over: Partial<Controller> = {}): Controller {
  return {
    error: "",
    humanVerdict: null,
    regenerate: vi.fn(() => Promise.resolve()),
    regenerating: false,
    review: vi.fn(() => Promise.resolve()),
    reviewing: false,
    setRating: vi.fn(() => Promise.resolve()),
    submitVerdict: vi.fn(() => Promise.resolve()),
    verdict: null,
    ...over,
  };
}

function renderDialog() {
  return render(
    <ShotReviewDialog
      onOpenChange={vi.fn()}
      open
      projectId="p-1"
      shot={{ id: "s-1", name: "镜头一" }}
    />,
  );
}

describe("ShotReviewDialog — 唯一实心是人工「通过」（#5985 P1）", () => {
  it("「通过」走 primary-solid，页脚「改提示词重生成」是 outline", () => {
    // AI 判不合格：失败分支按钮齐现，但实心只有「通过」。
    controller = freshController({
      verdict: { issues: ["画面偏暗"], pass: false },
    });
    renderDialog();
    expect(screen.getByRole("button", { name: "通过" }).className).toContain("bg-primary-500");
    expect(screen.getByRole("button", { name: "改提示词重生成" }).className).not.toContain(
      "bg-primary-500",
    );
  });

  it("AI 判通过时，这一屏仍有唯一实心「通过」", () => {
    controller = freshController({ verdict: { issues: [], pass: true } });
    renderDialog();
    expect(screen.getByRole("button", { name: "通过" }).className).toContain("bg-primary-500");
    // 通过分支不给重生成出口。
    expect(screen.queryByRole("button", { name: "改提示词重生成" })).toBeNull();
  });
});

describe("ShotReviewDialog — 空 / 错 / 载（#5985 P3）", () => {
  it("评审中：铺与结果同形的骨架（≥3 块），不再只有「正在评审…」", () => {
    controller = freshController({ reviewing: true });
    renderDialog();
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText("正在评审…")).toBeNull();
  });

  it("评审失败：说「评审失败：<原因>」并在错误块内给可点的「重新评审」", () => {
    controller = freshController({ error: "上游 500" });
    renderDialog();
    const block = screen.getByTestId("shot-review-error");
    expect(block.textContent).toContain("评审失败");
    expect(block.textContent).toContain("上游 500");
    /* 错误块内自己有一枚「重新评审」（页脚也有一枚，取块内那枚验证「怎么重试」就地给出）。 */
    fireEvent.click(within(block).getByRole("button", { name: "重新评审" }));
    expect(controller.review).toHaveBeenCalledWith("s-1");
  });
});
