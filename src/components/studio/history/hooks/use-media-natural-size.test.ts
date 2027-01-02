// @vitest-environment happy-dom
/* `useNaturalSize` 的行为判据：封面探针与封面同 URL（走浏览器缓存，不新增
 * 请求）；读不到就保持 null，不臆造尺寸。happy-dom 不解码媒体 ⇒ 图片用桩替身、
 * 视频用真实元素 + 属性覆写触发。 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useNaturalSize } from "./use-media-natural-size";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 可手动触发 load / error 的图片替身（真实 Image 在测试环境永远不解码）。 */
class FakeImage {
  static instances: Array<FakeImage> = [];
  naturalHeight = 0;
  naturalWidth = 0;
  src = "";
  private readonly listeners = new Map<string, Array<() => void>>();
  constructor() {
    FakeImage.instances.push(this);
  }
  addEventListener(type: string, fn: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener(type: string, fn: () => void): void {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((f) => f !== fn),
    );
  }
  removeAttribute(name: string): void {
    if (name === "src") {
      this.src = "";
    }
  }
  fire(type: string): void {
    for (const fn of this.listeners.get(type) ?? []) {
      fn();
    }
  }
}

/** 最近一个探针；探针没建出来（URL 为空等）时测试直接失败。 */
function lastImage(): FakeImage {
  const img = FakeImage.instances.at(-1);
  if (img === undefined) {
    throw new Error("探针未创建");
  }
  return img;
}

describe("useNaturalSize", () => {
  it("图片加载成功：返回实测宽高", () => {
    vi.stubGlobal("Image", FakeImage);
    const { result } = renderHook(() => useNaturalSize("/media/a.png", false));
    const img = lastImage();
    expect(img.src).toBe("/media/a.png");
    act(() => {
      img.naturalWidth = 1024;
      img.naturalHeight = 768;
      img.fire("load");
    });
    expect(result.current).toEqual({ height: 768, width: 1024 });
  });

  it("加载失败：保持 null，不臆造尺寸", () => {
    vi.stubGlobal("Image", FakeImage);
    const { result } = renderHook(() => useNaturalSize("/media/broken.png", false));
    const img = lastImage();
    act(() => {
      img.fire("error");
    });
    expect(result.current).toBeNull();
  });

  it("视频元数据就绪：返回 videoWidth / videoHeight", () => {
    const element = document.createElement("video");
    const captured: Array<EventListenerOrEventListenerObject | null> = [];
    /* 只截听这一颗元素的监听注册，其余行为照旧：loadedmetadata 由测试手动触发。 */
    vi.spyOn(element, "addEventListener").mockImplementation((type, listener) => {
      if (type === "loadedmetadata") {
        captured.push(listener);
      }
    });
    const real = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, "createElement");
    createSpy.mockImplementation((tag: string) => (tag === "video" ? element : real(tag)));
    const { result } = renderHook(() => useNaturalSize("/media/a.mp4", true));
    expect(element.getAttribute("src")).toBe("/media/a.mp4");
    expect(element.getAttribute("preload")).toBe("metadata");
    act(() => {
      Object.defineProperty(element, "videoWidth", { value: 1920 });
      Object.defineProperty(element, "videoHeight", { value: 1080 });
      for (const fn of captured) {
        if (typeof fn === "function") {
          fn(new Event("loadedmetadata"));
        }
      }
    });
    expect(result.current).toEqual({ height: 1080, width: 1920 });
  });

  it("src 变化后立即清空旧尺寸，新地址加载后再显示新值", () => {
    vi.stubGlobal("Image", FakeImage);
    const { result, rerender } = renderHook(
      ({ src }: { src: string }) => useNaturalSize(src, false),
      { initialProps: { src: "/media/a.png" } },
    );
    const first = lastImage();
    act(() => {
      first.naturalWidth = 1024;
      first.naturalHeight = 768;
      first.fire("load");
    });
    expect(result.current).toEqual({ height: 768, width: 1024 });

    rerender({ src: "/media/b.png" });
    expect(result.current).toBeNull();
    const second = lastImage();
    act(() => {
      second.naturalWidth = 800;
      second.naturalHeight = 600;
      second.fire("load");
    });
    expect(result.current).toEqual({ height: 600, width: 800 });

    rerender({ src: "" });
    expect(result.current).toBeNull();
  });

  it("视频加载失败时尺寸归零，不保留旧值", () => {
    const element = document.createElement("video");
    const captured: Array<{ fn: EventListenerOrEventListenerObject | null; type: string }> = [];
    vi.spyOn(element, "addEventListener").mockImplementation((type, listener) => {
      captured.push({ fn: listener, type });
    });
    const real = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) =>
      tag === "video" ? element : real(tag),
    );
    const { result } = renderHook(() => useNaturalSize("/media/a.mp4", true));
    const fire = (type: string) => {
      for (const item of captured) {
        if (item.type === type && typeof item.fn === "function") {
          item.fn(new Event(type));
        }
      }
    };
    act(() => {
      Object.defineProperty(element, "videoWidth", { value: 1920, configurable: true });
      Object.defineProperty(element, "videoHeight", { value: 1080, configurable: true });
      fire("loadedmetadata");
    });
    expect(result.current).toEqual({ height: 1080, width: 1920 });
    act(() => {
      fire("error");
    });
    expect(result.current).toBeNull();
  });

  it("卸载后不再响应迟到的加载事件", () => {
    vi.stubGlobal("Image", FakeImage);
    const { result, unmount } = renderHook(() => useNaturalSize("/media/a.png", false));
    const img = lastImage();
    unmount();
    act(() => {
      img.naturalWidth = 1024;
      img.naturalHeight = 768;
      img.fire("load");
    });
    expect(result.current).toBeNull();
  });
});
