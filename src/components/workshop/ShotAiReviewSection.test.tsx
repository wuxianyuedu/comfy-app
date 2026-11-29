/**
 * AI 评审状态分区（ISSUE #5330）：AI 判定 / 人工裁决 / 选型摘要与裁决入口的接线契约。
 */
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ShotAiReviewSection } from "./ShotAiReviewSection";
import type { Shot } from "~/lib/workshop/types";

function makeShot(extra: Record<string, unknown> = {}): Shot {
  return {
    id: "shot-1",
    index: 0,
    sceneId: "",
    sceneHeading: "场景 1",
    shotType: "medium",
    description: "",
    characterIds: [],
    prompt: "a cat",
    negativePrompt: "",
    params: {},
    status: "done",
    ...extra,
  };
}

describe("ShotAiReviewSection", () => {
  it("无评审 / 无裁决时给未评审未裁决与打开入口", () => {
    const onOpenReview = vi.fn();
    render(<ShotAiReviewSection onOpenReview={onOpenReview} shot={makeShot()} />);
    expect(screen.getAllByText("未评审").length).toBeGreaterThan(0);
    expect(screen.getAllByText("未裁决").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /AI 评审 \/ 人工裁决/ }));
    expect(onOpenReview).toHaveBeenCalled();
    cleanup();
  });

  it("有 AI 判定与人工裁决时显示通过状态与缺陷 / 选型摘要", () => {
    render(
      <ShotAiReviewSection
        onOpenReview={vi.fn()}
        shot={makeShot({
          humanVerdict: { at: "2026-01-01T00:00:00Z", note: "好", pass: false },
          params: { selection: { source: "user", workflowId: "wf-1" } },
          review: {
            issues: ["脸部漂移"],
            pass: false,
            scoredAt: "2026-01-01T00:00:00Z",
            scores: { face: { note: "一般", score: 2 } },
            suggestion: "换参考",
          },
        })}
      />,
    );
    expect(screen.getAllByText("未通过").length).toBeGreaterThan(0);
    expect(screen.getAllByText("否决").length).toBeGreaterThan(0);
    expect(screen.getByText(/脸部漂移/)).toBeTruthy();
    expect(screen.getByText(/来源 user · 工作流 wf-1/)).toBeTruthy();
  });
});
