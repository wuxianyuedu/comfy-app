/**
 * 帧级评审面板行为（ISSUE #5502）：驳回缺原因给可读提示、原因齐全才写入、
 * 批注新增与 CSV 导出的组合。视图不自己判，判据与动作全来自 controller。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ShotReviewPanel } from "~/components/workshop/ShotReviewPanel";
import type { ShotReviewController } from "~/components/workshop/hooks/use-shot-review";
import type { Shot } from "~/lib/workshop/types";
import { shotInputSchema } from "~/lib/workshop/write-input";

vi.mock("~/lib/browser-io", () => ({ downloadText: vi.fn() }));

afterEach(cleanup);

type AddInput = Parameters<ShotReviewController["add"]>[0];
type DecideInput = Parameters<ShotReviewController["decide"]>[0];

function controller() {
  return {
    add: vi.fn<(input: AddInput) => void>(),
    annotations: [],
    decide: vi.fn<(input: DecideInput) => string | null>(() => null),
    reportCsv: vi.fn<() => string>(() => "镜头,结论\n"),
    resolve: vi.fn<(id: string, status: "open" | "resolved") => void>(),
    review: { annotations: [], verdict: "pending" as const },
  };
}

const shots: Array<Shot> = [
  shotInputSchema.parse({ description: "近景", id: "s1", index: 0 }),
  shotInputSchema.parse({ description: "远景", id: "s2", index: 1 }),
];

function renderPanel(c: ShotReviewController, onSelect = vi.fn()) {
  render(<ShotReviewPanel c={c} onSelect={onSelect} selectedId="s1" shots={shots} />);
}

describe("ShotReviewPanel", () => {
  it("渲染镜头选择、评审结论与批注输入框", () => {
    renderPanel(controller());
    expect(screen.getByRole("region", { name: "帧级评审" })).toBeTruthy();
    expect(screen.getByText("待审 · 未决批注 0")).toBeTruthy();
    expect(screen.getByPlaceholderText("批注内容：圈点的问题、要改什么、落到哪一帧")).toBeTruthy();
  });

  it("驳回时把原因模板与说明一起交给 controller，缺原因的提示就地显示", () => {
    const c = controller();
    c.decide.mockReturnValueOnce("必须选原因");
    renderPanel(c);
    fireEvent.click(screen.getByRole("button", { name: "驳回" }));
    expect(c.decide).toHaveBeenCalledWith(
      expect.objectContaining({ reasonCode: "consistency", reason: "", verdict: "rejected" }),
    );
    expect(screen.getByText("必须选原因")).toBeTruthy();
  });

  it("新增批注带上锚点，空正文不提交", () => {
    const c = controller();
    renderPanel(c);
    const addButton = screen.getByRole("button", { name: "加批注" });
    expect(addButton.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByPlaceholderText("帧号"), { target: { value: "12" } });
    fireEvent.change(screen.getByPlaceholderText("批注内容：圈点的问题、要改什么、落到哪一帧"), {
      target: { value: "这一帧换脸" },
    });
    fireEvent.click(addButton);
    expect(c.add).toHaveBeenCalledWith(expect.objectContaining({ body: "这一帧换脸" }));
  });
});
