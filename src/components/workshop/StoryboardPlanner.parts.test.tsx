/**
 * ShotRow 镜头级人工审批（FR-QA-03 ⑤ / ISSUE #5491）：
 * 审批状态徽标三态 + 批准/驳回按钮写回 `approved`，**不经 `onUpdate`**（避免 `recompute()` 重建提示词），
 * 且不传 `onToggleApproval` 时不渲染审批按钮（纯展示退化）。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Shot } from "~/lib/workshop/types";
import { ShotRow } from "./StoryboardPlanner.parts";

function makeShot(patch: Partial<Shot> = {}): Shot {
  return {
    id: "shot-1",
    index: 1,
    sceneId: "scene-1",
    sceneHeading: "场景1 · 清晨",
    shotType: "medium",
    description: "",
    characterIds: [],
    prompt: "a cat, cinematic",
    negativePrompt: "",
    params: {},
    status: "idle",
    ...patch,
  };
}

function renderRow(shot: Shot, onToggleApproval?: (id: string, approved: boolean) => void) {
  const onUpdate = vi.fn();
  render(
    <ShotRow
      characters={[]}
      generating={false}
      onGenerate={vi.fn()}
      onRemove={vi.fn()}
      onToggleApproval={onToggleApproval}
      onUpdate={onUpdate}
      shot={shot}
      styles={[]}
    />,
  );
  return { onUpdate };
}

afterEach(() => {
  cleanup();
});

describe("ShotRow 镜头级人工审批", () => {
  it("审批状态三态：缺省待审 / 已批准 / 驳回", () => {
    const { unmount } = render(<ShotRowShell shot={makeShot()} />);
    expect(screen.getByText("待审")).toBeInTheDocument();
    unmount();

    const { unmount: unmount2 } = render(<ShotRowShell shot={makeShot({ approved: true })} />);
    expect(screen.getByText("已批准")).toBeInTheDocument();
    unmount2();

    render(<ShotRowShell shot={makeShot({ approved: false })} />);
    expect(screen.getByText("已驳回")).toBeInTheDocument();
  });

  it("点批准 → onToggleApproval(id, true)，不走 onUpdate，不重建提示词", () => {
    const onToggleApproval = vi.fn();
    const { onUpdate } = renderRow(makeShot({ prompt: "手改的提示词" }), onToggleApproval);
    fireEvent.click(screen.getByRole("button", { name: "批准镜头 1" }));
    expect(onToggleApproval).toHaveBeenCalledWith("shot-1", true);
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("点驳回 → onToggleApproval(id, false)", () => {
    const onToggleApproval = vi.fn();
    renderRow(makeShot(), onToggleApproval);
    fireEvent.click(screen.getByRole("button", { name: "驳回镜头 1" }));
    expect(onToggleApproval).toHaveBeenCalledWith("shot-1", false);
  });

  it("已批准时「批准」禁用、已驳回时「驳回」禁用", () => {
    renderRow(makeShot({ approved: true }), vi.fn());
    expect(screen.getByRole("button", { name: "批准镜头 1" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "驳回镜头 1" })).not.toBeDisabled();
    cleanup();

    renderRow(makeShot({ approved: false }), vi.fn());
    expect(screen.getByRole("button", { name: "驳回镜头 1" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "批准镜头 1" })).not.toBeDisabled();
  });

  it("不传 onToggleApproval 时只渲染状态徽标、不渲染审批按钮", () => {
    renderRow(makeShot());
    expect(screen.queryByRole("button", { name: "批准镜头 1" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "驳回镜头 1" })).not.toBeInTheDocument();
    expect(screen.getByText("待审")).toBeInTheDocument();
  });
});

/* 分镜阶段只显示提示词与编辑，不渲染镜头图（ISSUE #5528）；出图在「镜头生图」页签完成。 */
describe("ShotRow 不渲染镜头图", () => {
  it("有 imageUrl 也不渲染 <img>，保留生成按钮", () => {
    render(<ShotRowShell shot={makeShot({ imageUrl: "/api/generated/1.png" })} />);
    expect(document.querySelector("img")).toBeNull();
    expect(screen.queryByRole("button", { name: /生成此镜头|重新生成/ })).not.toBeNull();
  });
});

/* 仅渲染徽标的轻壳，避免每条都重复传全套 props。 */
function ShotRowShell({ shot }: { shot: Shot }) {
  return (
    <ShotRow
      characters={[]}
      generating={false}
      onGenerate={vi.fn()}
      onRemove={vi.fn()}
      onToggleApproval={vi.fn()}
      onUpdate={vi.fn()}
      shot={shot}
      styles={[]}
    />
  );
}
