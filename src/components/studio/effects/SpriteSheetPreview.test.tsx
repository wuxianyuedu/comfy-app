// @vitest-environment happy-dom
/** 精灵图结果卡行为（#5849）：网格线、帧信息与下载。 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { downloadUrl } from "~/lib/browser-io";

import { SpriteSheetPreview } from "./SpriteSheetPreview";

vi.mock("~/components/ui/media-thumbnail", () => ({
  MediaThumbnail: ({ alt, src }: { alt: string; src: string }) => <img alt={alt} src={src} />,
}));

vi.mock("~/lib/browser-io", () => ({ downloadUrl: vi.fn() }));

afterEach(cleanup);

describe("SpriteSheetPreview", () => {
  it("显示 4×4 网格、帧信息并下载精灵图", () => {
    const { container } = render(
      <SpriteSheetPreview
        name="火焰爆发"
        params={{ columns: "4", fps: "12", frames: "16", loop: "true" }}
        src="https://example.test/sheet.png"
      />,
    );
    expect(screen.getByText(/16 帧 · 4×4 · 12 FPS · 循环/)).toBeInTheDocument();
    expect(container.querySelectorAll("line")).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "下载精灵图" }));
    expect(downloadUrl).toHaveBeenCalledWith(
      "https://example.test/sheet.png",
      "火焰爆发-sprite-sheet.png",
    );
  });
});
