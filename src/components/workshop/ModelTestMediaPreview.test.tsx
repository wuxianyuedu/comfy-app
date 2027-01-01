import { describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { render, screen } from "@testing-library/react";

// 桩：把 MediaThumbnail 换成「挂载即回调一个带自然尺寸 / 时长的媒体元素」，
// 脱离真实解码，专测 ModelTestMediaPreview 的尺寸 / 时长读数装配（#6576）。
// 用真实 DOM 元素 + defineProperty 打读数（与 image-viewer.test 同法），不做类型断言。
vi.mock("~/components/ui/media-thumbnail", () => ({
  MediaThumbnail: ({
    as,
    onLoad,
  }: {
    as?: "image" | "video";
    onLoad?: (media: HTMLImageElement | HTMLVideoElement) => void;
  }) => {
    useEffect(() => {
      if (as === "video") {
        const video = document.createElement("video");
        Object.defineProperty(video, "videoWidth", { value: 1280, configurable: true });
        Object.defineProperty(video, "videoHeight", { value: 720, configurable: true });
        Object.defineProperty(video, "duration", { value: 5.2, configurable: true });
        onLoad?.(video);
      } else {
        const img = document.createElement("img");
        Object.defineProperty(img, "naturalWidth", { value: 1024, configurable: true });
        Object.defineProperty(img, "naturalHeight", { value: 768, configurable: true });
        onLoad?.(img);
      }
      // 只在挂载时回调一次（真实 MediaThumbnail 也只在 load 事件触发一次）；
      // 依赖里带上每渲染重建的 onLoad 会死循环。
      // oxlint-disable-next-line react-hooks/exhaustive-deps -- 依赖数组刻意收窄，只随指定标识变化而重跑
    }, []);
    return null;
  },
}));

import { ModelTestMediaPreview } from "./ModelTestMediaPreview";

describe("ModelTestMediaPreview", () => {
  it("图片产物显示自然尺寸「宽 × 高」", () => {
    render(<ModelTestMediaPreview alt="r" kind="image" src="/generated/a.png" />);
    expect(screen.getByText("1024 × 768")).toBeTruthy();
  });

  it("视频产物显示尺寸并带时长", () => {
    render(<ModelTestMediaPreview alt="r" kind="video" src="/generated/a.mp4" />);
    const line = screen.getByText(/1280 × 720/);
    // 5.2s 经 formatDurationMs 折成可读时长（5s），跟在尺寸后面。
    expect(line.textContent).toBe("1280 × 720 · 5s");
  });

  it("切换 src 后不再展示上一条产物的旧尺寸 / 时长", () => {
    const { rerender } = render(
      <ModelTestMediaPreview alt="r" kind="video" src="/generated/a.mp4" />,
    );
    expect(screen.getByText(/1280 × 720/)).toBeTruthy();
    rerender(<ModelTestMediaPreview alt="r" kind="video" src="/generated/b.mp4" />);
    expect(screen.queryByText(/1280 × 720/)).toBeNull();
  });
});
