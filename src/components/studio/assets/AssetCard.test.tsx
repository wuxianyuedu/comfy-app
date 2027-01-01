"use client";

/* 资产卡渲染优化回归（ISSUE #5198）：memo 包裹 + 回调上报 id。 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AssetCard } from "./AssetCard";
import type { AssetListItem } from "./hooks/use-asset-library";

afterEach(cleanup);

const asset = {
  category: "character",
  createdAt: "2026-01-01T00:00:00.000Z",

  hasParams: true,
  /* 列表投影随行下发（ISSUE #6623）：夹具按服务端真实形状给值；无序列元数据 ⇒ null。 */
  spriteFrame: null,
  height: 1024,
  id: "asset-1",
  localPath: "",
  mediaType: "image",
  name: "雨夜少女",
  projectId: null,
  prompt: "雨夜",
  scope: "public",
  subdir: "少女",
  width: 1024,
} satisfies AssetListItem & { createdAt: string };

function renderCard(onMove?: (id: string) => void, onRemove = vi.fn()) {
  return render(
    <AssetCard asset={asset} onMove={onMove} onOpenDetail={() => undefined} onRemove={onRemove} />,
  );
}

describe("AssetCard 渲染优化（ISSUE #5198）", () => {
  it("卡片经 memo 包裹，避免资产库全量重渲时逐卡重绘", () => {
    /* 经 memo 包裹的组件带 React 内部标记 $$typeof；渲染计数在 happy-dom
     * 下受 batching 影响不稳定，故用形态断言作防回归口径。 */
    expect("$$typeof" in AssetCard && AssetCard.$$typeof).toBe(Symbol.for("react.memo"));
  });

  it("删除 / 移动回调上报资产 id 而非整行对象", () => {
    const onMove = vi.fn();
    const onRemove = vi.fn();
    renderCard(onMove, onRemove);
    fireEvent.click(screen.getByLabelText(`删除资产 ${asset.name}`));
    expect(onRemove).toHaveBeenCalledWith(asset.id);
    fireEvent.click(screen.getByLabelText(`移动 ${asset.name} 到其他目录`));
    expect(onMove).toHaveBeenCalledWith(asset.id);
  });

  it("视频资产点开走统一视频查看器（#5556）", async () => {
    const videoAsset = {
      ...asset,
      localPath: "/api/assets/clip.mp4",
      mediaType: "video",
    } satisfies AssetListItem & { createdAt: string };
    const onOpenDetail = vi.fn();
    render(<AssetCard asset={videoAsset} onOpenDetail={onOpenDetail} onRemove={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: `查看视频：${asset.name}` }));
    expect(document.querySelector('[data-slot="video-viewer"]')).not.toBeNull();
    expect(onOpenDetail).not.toHaveBeenCalled();
  });

  it("封面媒体按钮可被鼠标命中且与信息区详情按钮不互相覆盖", () => {
    const imageAsset = {
      ...asset,
      localPath: "/api/assets/cover.png",
      mediaType: "image",
    } satisfies AssetListItem & { createdAt: string };
    render(
      <AssetCard asset={imageAsset} onOpenDetail={vi.fn()} onRemove={vi.fn()} />,
    );
    const viewerButton = screen.getByRole("button", { name: `查看大图：${asset.name}` });
    const detailButton = screen.getByRole("button", { name: `查看 ${asset.name} 的详情` });
    expect(viewerButton.parentElement?.className).toContain("pointer-events-auto");
    expect(viewerButton.closest("[data-asset-id]")?.contains(detailButton)).toBe(true);
    expect(detailButton.closest(".pointer-events-none")).not.toBeNull();
    expect(detailButton.className).toContain("pointer-events-auto");
    expect(viewerButton.contains(detailButton)).toBe(false);
    expect(detailButton.contains(viewerButton)).toBe(false);
  });

  it("分类 · 子目录走看全文载体，行内图标统一 16px（#5929）", () => {
    renderCard(vi.fn());
    const path = screen.getByText("角色 · 少女");
    expect(path.tagName).toBe("SPAN");
    expect(path.className).toContain("truncate");
    expect(path.className).toContain("text-2xs");

    for (const name of [
      `查看 ${asset.name} 的生成参数`,
      `移动 ${asset.name} 到其他目录`,
      `删除资产 ${asset.name}`,
    ]) {
      const icon = screen.getByLabelText(name).querySelector("svg");
      expect(icon?.getAttribute("class")).toContain("size-4");
    }
  });

  it("卡片主按钮打开详情、勾选框只切选择不打开详情", () => {
    const onOpenDetail = vi.fn();
    const onToggleSelect = vi.fn();
    render(
      <AssetCard
        asset={asset}
        onOpenDetail={onOpenDetail}
        onRemove={vi.fn()}
        onToggleSelect={onToggleSelect}
        selected={false}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: `选择资产 ${asset.name}` }));
    expect(onToggleSelect).toHaveBeenCalledTimes(1);
    expect(onOpenDetail).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: `查看 ${asset.name} 的详情` }));
    expect(onOpenDetail).toHaveBeenCalledWith(asset.id);
  });

  it("操作按钮在触屏 / 窄屏常驻可见，不靠 hover 才露出", () => {
    renderCard(vi.fn());
    const actions = screen.getByLabelText(`删除资产 ${asset.name}`).parentElement;
    expect(actions?.className).toContain("max-md:opacity-100");
    expect(actions?.className).toContain("[@media(hover:none)]:opacity-100");
  });

  it("多选：勾选框切换，选中态挂 data 与品牌描边（#5811）", () => {
    const onToggleSelect = vi.fn();
    const { rerender } = render(
      <AssetCard
        asset={asset}
        onOpenDetail={() => undefined}
        onRemove={vi.fn()}
        onToggleSelect={onToggleSelect}
        selected={false}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: `选择资产 ${asset.name}` }));
    expect(onToggleSelect).toHaveBeenCalledWith(asset, false);
    const card = document.querySelector<HTMLElement>(`[data-asset-id="${asset.id}"]`);
    expect(card?.dataset["assetSelected"]).toBeUndefined();

    rerender(
      <AssetCard
        asset={asset}
        onOpenDetail={() => undefined}
        onRemove={vi.fn()}
        onToggleSelect={onToggleSelect}
        selected
      />,
    );
    expect(card?.dataset["assetSelected"]).toBe("true");
    expect(card?.className).toContain("ring-2");
  });
});

/**
 * ISSUE #6623：资产卡上的特效产物只显示第 0 帧（整张精灵图网格在几十像素的卡里
 * 既看不出是一帧、也看不出是序列）。序列元数据由列表投影的 `spriteFrame` 带来。
 */
describe("精灵图资产只露第 0 帧（ISSUE #6623）", () => {
  function renderWithSpriteFrame(spriteFrame: { columns: number; frames: number } | null) {
    return render(
      <AssetCard
        asset={{ ...asset, localPath: "http://x/sprite.png", spriteFrame }}
        onOpenDetail={() => undefined}
        onRemove={vi.fn()}
      />,
    );
  }

  it("spriteFrame 在 ⇒ 缩略图进裁切外壳，放大到 4×2 且停在第 0 格", () => {
    const { container } = renderWithSpriteFrame({ columns: 4, frames: 8 });
    const clip = container.querySelector<HTMLElement>('[data-slot="sprite-card-cover"] > div');
    expect(clip).not.toBeNull();
    expect(clip?.style.width).toBe("400%");
    expect(clip?.style.height).toBe("200%");
    expect(clip?.style.transform).toBe("translate(-0%, -0%)");
  });

  it("spriteFrame 为 null（旧资产 / 非序列）⇒ 按普通图片显示，不猜帧数", () => {
    const { container } = renderWithSpriteFrame(null);
    expect(container.querySelector('[data-slot="sprite-card-cover"]')).toBeNull();
  });
});
