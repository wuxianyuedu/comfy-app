/** 精灵图结果卡行为（#5849）：网格线、帧信息与下载。 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { downloadBlob, downloadJson, downloadUrl } from "~/lib/browser-io";
import { exportSpriteSheetSequence } from "~/lib/media/sprite-sheet-export";

import { SpriteSheetPreview } from "./SpriteSheetPreview";

vi.mock("~/components/ui/media-thumbnail", () => ({
  MediaThumbnail: ({ alt, src }: { alt: string; src: string }) => <img alt={alt} src={src} />,
}));

vi.mock("~/lib/browser-io", () => ({
  downloadBlob: vi.fn(),
  downloadJson: vi.fn(),
  downloadUrl: vi.fn(),
}));

vi.mock("~/lib/media/sprite-sheet-export", () => ({
  buildSpriteSheetMetadata: (input: {
    columns: number;
    fps: number;
    loop: boolean;
    name: string;
    rows: number;
  }) => ({
    columns: input.columns,
    durationMs: 1328,
    formatVersion: 1 as const,
    frameCount: input.columns * input.rows,
    frames: [],
    fps: input.fps,
    image: `${input.name}-sprite-sheet.png`,
    loop: input.loop,
    name: input.name,
    rows: input.rows,
  }),
  exportSpriteSheetSequence: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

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

  it("下载 JSON 元数据", () => {
    render(
      <SpriteSheetPreview
        name="火焰爆发"
        params={{ columns: "4", fps: "12", frames: "16", loop: "true" }}
        src="https://example.test/sheet.png"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "下载 JSON" }));
    expect(downloadJson).toHaveBeenCalledWith(
      expect.objectContaining({ columns: 4, frameCount: 16, fps: 12, loop: true, rows: 4 }),
      "火焰爆发-metadata.json",
    );
  });

  it("导出 PNG 序列 ZIP", async () => {
    const zip = new Blob(["zip"], { type: "application/zip" });
    vi.mocked(exportSpriteSheetSequence).mockResolvedValue({
      metadata: buildMetadata(),
      zip,
    });
    render(
      <SpriteSheetPreview
        name="火焰爆发"
        params={{ columns: "4", fps: "12", frames: "16", loop: "true" }}
        src="https://example.test/sheet.png"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "导出 PNG 序列" }));
    await expect.poll(() => vi.mocked(downloadBlob).mock.calls.length).toBe(1);
    expect(exportSpriteSheetSequence).toHaveBeenCalledWith({
      columns: 4,
      fps: 12,
      loop: true,
      name: "火焰爆发",
      rows: 4,
      src: "https://example.test/sheet.png",
    });
    expect(downloadBlob).toHaveBeenCalledWith(zip, "火焰爆发-png-sequence.zip");
  });

  it("导出失败显示可读错误", async () => {
    vi.mocked(exportSpriteSheetSequence).mockRejectedValue(new Error("跨域图片不可读"));
    render(
      <SpriteSheetPreview
        name="火焰爆发"
        params={{ columns: "4", fps: "12", frames: "16", loop: "true" }}
        src="https://example.test/sheet.png"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "导出 PNG 序列" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("跨域图片不可读");
  });
});

function buildMetadata() {
  return {
    columns: 4,
    durationMs: 1333,
    formatVersion: 1 as const,
    frameCount: 16,
    frames: [],
    fps: 12,
    image: "火焰爆发-sprite-sheet.png",
    loop: true,
    name: "火焰爆发",
    rows: 4,
  };
}
