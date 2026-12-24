/**
 * ShotRow 镜头级人工审批（FR-QA-03 ⑤ / ISSUE #5491）：
 * 审批状态徽标三态 + 批准/驳回按钮写回 `approved`，**不经 `onUpdate`**（避免 `recompute()` 重建提示词），
 * 且不传 `onToggleApproval` 时不渲染审批按钮（纯展示退化）。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Shot } from "~/lib/workshop/types";
import { characterSchema } from "~/lib/workshop/types";
import { ShotListRow, ShotRow } from "./StoryboardPlanner.parts";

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

/* 仅渲染徽标的轻壳，避免每条都重复传全套 props。 */
const ShotRowShell = ({ shot }: { shot: Shot }) => {
  return (
    <ShotRow
      characters={[]}
      onRemove={vi.fn()}
      onToggleApproval={vi.fn()}
      onUpdate={vi.fn()}
      shot={shot}
      styles={[]}
    />
  );
};

describe("分镜阶段只显示提示词（ISSUE #5528）", () => {
  it("不渲染出图按钮，也不渲染镜头图", () => {
    render(<ShotRowShell shot={makeShot({ imageUrl: "/api/generated/1.png" })} />);
    expect(screen.queryByRole("button", { name: /生成此镜头|重新生成/ })).toBeNull();
    expect(document.querySelector("img")).toBeNull();
  });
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

  it("审批界面写明草图与正式图的差异（清晰度 / 步数 / 同种子与参考图）", () => {
    renderRow(makeShot({ previewUrl: "/api/generated/preview.png" }), vi.fn());
    const note = screen.getByText(/草图与正式图同种子、同参考图/);
    expect(note).toHaveTextContent("清晰度");
    expect(note).toHaveTextContent("步数");
  });

  it("不传 onToggleApproval 时只渲染状态徽标、不渲染审批按钮", () => {
    renderRow(makeShot());
    expect(screen.queryByRole("button", { name: "批准镜头 1" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "驳回镜头 1" })).not.toBeInTheDocument();
    expect(screen.getByText("待审")).toBeInTheDocument();
  });
});

describe("ShotListRow 镜头列表行", () => {
  it("渲染镜号 / 场次 / 景别 / 审批状态，并可点击选中", () => {
    const onSelect = vi.fn();
    render(
      <ShotListRow
        onSelect={onSelect}
        selected={false}
        shot={makeShot({ index: 2, sceneHeading: "场景2 · 夜", shotType: "close" })}
      />,
    );

    const row = screen.getByRole("button", { name: "选择镜头 02 场景2 · 夜" });
    expect(row).toHaveTextContent("02");
    expect(row).toHaveTextContent("场景2 · 夜");
    expect(row).toHaveTextContent("近景");
    expect(row).toHaveTextContent("待审");
    expect(row).not.toHaveAttribute("aria-current");

    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("选中态走 aria-current；提示词未就绪时给出状态文案", () => {
    render(<ShotListRow onSelect={vi.fn()} selected shot={makeShot({ prompt: "" })} />);
    const row = screen.getByRole("button", { name: /选择镜头 01/ });
    expect(row).toHaveAttribute("aria-current", "true");
    expect(row).toHaveTextContent("提示词待生成");
  });
});

describe("ShotRow 的触控目标与图标（#5951）", () => {
  it("逐镜润色 / 出场角色 chip 都不低于 24px，sparkles 与 trash 走 16px", () => {
    const character = characterSchema.parse({ id: "c1", name: "林晚" });
    const onPolish = vi.fn();
    render(
      <ShotRow
        characters={[character]}
        onPolish={onPolish}
        onRemove={vi.fn()}
        onUpdate={vi.fn()}
        shot={makeShot({ characterIds: [character.id] })}
        styles={[]}
      />,
    );

    const polish = screen.getByRole("button", { name: "AI 润色" });
    expect(polish.className).toContain("min-h-6");
    expect(polish.querySelector('svg[class*="sparkles"]')?.getAttribute("width")).toBe("16");
    fireEvent.click(polish);
    expect(onPolish).toHaveBeenCalledTimes(1);

    const chip = screen.getByRole("button", { name: "林晚" });
    expect(chip.className).toContain("min-h-6");
    expect(chip.className).toContain("min-w-6");

    expect(
      screen.getByRole("button", { name: "删除镜头" }).querySelector("svg")?.getAttribute("width"),
    ).toBe("16");
  });
});
