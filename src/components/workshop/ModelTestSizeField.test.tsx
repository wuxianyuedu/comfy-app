import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { ModelTestSizeField } from "./ModelTestSizeField";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** 把全局 Image 换成「赋 src 即带自然尺寸触发 onload」的桩：jsdom 不做图片解码，
 *  真实浏览器里那一拍读到的就是 naturalWidth / naturalHeight。 */
function stubImageLoad(width: number, height: number) {
  /* 用 `Object.defineProperty` 挂 `src` 的 setter（class 访问器只有 setter 会被
   *  accessor-pairs 判红）—— 真实浏览器里读到的就是这两个 natural 值。 */
  class FakeImage {
    naturalHeight = height;
    naturalWidth = width;
    loadedSrc = "";
    onload: (() => void) | null = null;
  }
  Object.defineProperty(FakeImage.prototype, "src", {
    configurable: true,
    get(this: FakeImage): string {
      return this.loadedSrc;
    },
    set(this: FakeImage, value: string) {
      this.loadedSrc = value;
      queueMicrotask(() => {
        this.onload?.();
      });
    },
  });
  vi.stubGlobal("Image", FakeImage);
}

describe("ModelTestSizeField：尺寸来源", () => {
  it("尺寸由首帧图决定：只读显示首帧图像素与来源文案，不渲染尺寸选择器", async () => {
    stubImageLoad(1280, 720);
    render(
      <ModelTestSizeField
        mode="FLF2VA"
        onPatchValues={vi.fn()}
        sizeSource="first-frame"
        sourceImageSrc="data:image/png;base64,AAA"
        values={{}}
      />,
    );
    expect(await screen.findByText("1280 × 720（取自首帧图）")).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("来源图还没上传：提示上传那张图后自动显示生成尺寸", () => {
    render(
      <ModelTestSizeField
        mode="FLF2VA"
        onPatchValues={vi.fn()}
        sizeSource="first-frame"
        values={{}}
      />,
    );
    expect(screen.getByText("上传首帧图后自动显示生成尺寸")).toBeTruthy();
  });

  it("参考图来源仍是「第一张参考图」口径（既有行为不变）", () => {
    render(
      <ModelTestSizeField
        mode="I2I"
        onPatchValues={vi.fn()}
        sizeSource="reference-image"
        values={{}}
      />,
    );
    expect(screen.getByText("上传第一张参考图后自动显示生成尺寸")).toBeTruthy();
  });

  it("没声明尺寸来源：渲染尺寸选择器（可配置）", () => {
    const { container } = render(
      <ModelTestSizeField mode="T2I" onPatchValues={vi.fn()} values={{}} />,
    );
    expect(screen.queryByText(/上传.*后自动显示生成尺寸/)).toBeNull();
    expect(container.querySelector("[data-slot]")).not.toBeNull();
  });
});
