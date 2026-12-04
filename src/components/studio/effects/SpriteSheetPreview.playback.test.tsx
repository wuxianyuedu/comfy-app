/** 精灵图播放行为（#5873）：按 FPS 推进、暂停与逐帧检查。 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SpriteSheetPreview } from "./SpriteSheetPreview";

vi.mock("~/components/ui/media-thumbnail", () => ({
  MediaThumbnail: ({ alt, src }: { alt: string; src: string }) => <img alt={alt} src={src} />,
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SpriteSheetPreview playback", () => {
  it("按 FPS 播放、暂停并逐帧检查", () => {
    vi.useFakeTimers();
    render(
      <SpriteSheetPreview
        name="火焰爆发"
        params={{ columns: "4", fps: "12", frames: "16", loop: "true" }}
        src="https://example.test/sheet.png"
      />,
    );
    expect(screen.getByText("第 1 / 16 帧")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "播放序列" }));
    act(() => {
      vi.advanceTimersByTime(84);
    });
    expect(screen.getByText("第 2 / 16 帧")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "暂停序列" }));
    fireEvent.click(screen.getByRole("button", { name: "下一帧" }));
    expect(screen.getByText("第 3 / 16 帧")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "上一帧" }));
    expect(screen.getByText("第 2 / 16 帧")).toBeInTheDocument();
  });
});
