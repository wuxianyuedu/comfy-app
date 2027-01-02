/** 通用视频查看器的契约（ISSUE #5556 / #5616）：看全一个视频这件事只允许一处实现。
 * 用例钉的是「用户能拿到什么」而不是内部状态：标题 / 原始像素尺寸 / 时长、原生播放控件、
 * 缩放（档位 / ± / 滚轮 / 双击）与放大后的拖拽平移、统一关闭出口、失败兜底，以及缩略图
 * 是按钮（键盘可达）且调用处已判定的视频不被后缀推翻。
 * happy-dom 不会真的去加载媒体：用例自己把 `videoWidth` / `videoHeight` / `duration`
 * 打上去再触发 `loadeddata` / `durationchange`，这正是真实浏览器里读到的那两个时刻。 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VideoViewer, ViewableVideo } from "./video-viewer";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SRC = "https://example.test/result.mp4";

/** 模拟视频元数据到达，并把尺寸 / 时长交给组件。 */
function emitMetadata(
  container: HTMLElement,
  {
    width = 1280,
    height = 720,
    duration = 5,
  }: { duration?: number; height?: number; width?: number } = {},
) {
  const video = container.querySelector("video");
  expect(video, "画布里应当有一个 video").not.toBeNull();
  Object.defineProperty(video, "videoWidth", { value: width, configurable: true });
  Object.defineProperty(video, "videoHeight", { value: height, configurable: true });
  Object.defineProperty(video, "duration", { value: duration, configurable: true });
  fireEvent.loadedData(video!);
  fireEvent.durationChange(video!);
}

function viewerSlot(): HTMLElement | null {
  return document.querySelector('[data-slot="video-viewer"]');
}

describe("VideoViewer", () => {
  it("src 为 null 时什么都不渲染（调用处用它表达「关着」）", () => {
    const { container } = render(<VideoViewer onClose={() => undefined} src={null} />);
    expect(container.innerHTML).toBe("");
  });

  it("渲染原生播放控件，并默认静音自动播放（浏览器自动播放策略下仍能起播）", () => {
    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    const video = viewerSlot()?.querySelector("video");
    expect(video).not.toBeNull();
    expect(video!.controls).toBe(true);
    expect(video!.autoplay).toBe(true);
    expect(video!.muted).toBe(true);
    expect(video!.getAttribute("preload")).toBe("auto");
  });

  it("头部给标题、原始像素尺寸与时长（读自元数据到达后的元素）", () => {
    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    expect(screen.getByText("运行结果")).not.toBeNull();

    emitMetadata(viewerSlot()!, { width: 1920, height: 1080, duration: 65 });
    expect(viewerSlot()!.textContent).toContain("1920 × 1080");
    expect(viewerSlot()!.textContent).toContain("1m05s");
  });

  it("时长未知时只显示尺寸，不画空盒子", () => {
    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    emitMetadata(viewerSlot()!, { duration: Number.NaN });
    expect(viewerSlot()!.textContent).toContain("1280 × 720");
    expect(viewerSlot()!.textContent).not.toContain("NaN");
  });

  it("关闭按钮是显式的统一出口", () => {
    const onClose = vi.fn();
    render(<VideoViewer onClose={onClose} src={SRC} />);
    fireEvent.click(within(viewerSlot()!).getByLabelText("关闭"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("视频加载失败时给兜底文案，不画黑屏", () => {
    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    const video = viewerSlot()!.querySelector("video")!;
    fireEvent.error(video);
    expect(viewerSlot()!.textContent).toContain("视频不可用");
  });

  it("label 优先于 alt，都没有时回退到通用文案", () => {
    const labelled = render(
      <VideoViewer alt="封面" label="最终成片" onClose={() => undefined} src={SRC} />,
    );
    expect(labelled.getByText("最终成片")).not.toBeNull();
    cleanup();

    render(<VideoViewer onClose={() => undefined} src={SRC} />);
    expect(screen.getByText("视频查看")).not.toBeNull();
  });
});

describe("VideoViewer 缩放与平移（ISSUE #5616）", () => {
  function videoCanvas(): HTMLDivElement {
    const el = viewerSlot()?.querySelector('[data-testid="video-viewer-canvas"]');
    if (!(el instanceof HTMLDivElement)) {
      throw new Error("video-viewer-canvas 应当是一个 div");
    }
    return el;
  }
  function percent(): string {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    return screen.getByTestId("video-viewer-percent").textContent?.trim() ?? "";
  }
  function mode(): string {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    return screen.getByTestId("video-viewer-mode").textContent?.trim() ?? "";
  }

  it("默认按 100% / 适应窗口打开", () => {
    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    expect(percent()).toBe("100%");
    expect(mode()).toBe("适应窗口");
  });

  it("放大 / 缩小按钮改的是同一个百分比", () => {
    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    fireEvent.click(screen.getByLabelText("放大"));
    expect(percent()).toBe("125%");
    expect(mode()).toBe("自定义缩放");

    fireEvent.click(screen.getByLabelText("缩小"));
    expect(percent()).toBe("100%");
  });

  it("「适应窗口」与「原始大小」是单选一组，各自可回到", () => {
    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    const group = screen.getByRole("radiogroup", { name: "缩放档位" });
    const fit = within(group).getByRole("radio", { name: "适应窗口" });
    const actual = within(group).getByRole("radio", { name: "原始大小" });
    expect(fit).toHaveAttribute("aria-checked", "true");
    expect(actual).toHaveAttribute("aria-checked", "false");

    fireEvent.click(actual);
    expect(mode()).toBe("原始大小");
    expect(percent()).toBe("100%");
    expect(actual).toHaveAttribute("aria-checked", "true");
    expect(fit).toHaveAttribute("aria-checked", "false");

    fireEvent.click(fit);
    expect(mode()).toBe("适应窗口");
  });

  it("双击画布在适应窗口与原始大小之间切换", () => {
    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    fireEvent.doubleClick(videoCanvas());
    expect(mode()).toBe("原始大小");
    fireEvent.doubleClick(videoCanvas());
    expect(mode()).toBe("适应窗口");
  });

  it("滚轮向上放大、向下缩小（需要已知自然尺寸）", () => {
    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    const canvas = videoCanvas();
    /* 尺寸未知时滚轮不拦（与图片查看器同一前置条件）。 */
    fireEvent.wheel(canvas, { deltaY: -100 });
    expect(percent()).toBe("100%");

    emitMetadata(viewerSlot()!, { width: 1280, height: 720 });
    fireEvent.wheel(canvas, { deltaY: -100 });
    expect(percent()).toBe("125%");
    fireEvent.wheel(canvas, { deltaY: 100 });
    expect(percent()).toBe("100%");
  });

  it("放大后在原生视频控件上按下不启动拖拽，控件点击不被捕获吞掉", () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    emitMetadata(viewerSlot()!, { width: 1280, height: 720 });
    fireEvent.click(screen.getByLabelText("放大"));
    const canvas = videoCanvas();
    const video = viewerSlot()!.querySelector("video")!;
    const content = screen.getByTestId("video-viewer-content");
    canvas.scrollLeft = 100;
    canvas.scrollTop = 50;

    fireEvent.pointerDown(video, { button: 0, pointerId: 1, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 180, clientY: 190 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });

    expect(content.style.transform).toBe("");
    expect(canvas.scrollLeft).toBe(100);
    expect(canvas.scrollTop).toBe(50);
  });

  it("元数据未就绪时在视频上按下也不启动拖拽", () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    const canvas = videoCanvas();
    const video = viewerSlot()!.querySelector("video")!;
    const content = screen.getByTestId("video-viewer-content");

    fireEvent.pointerDown(video, { button: 0, pointerId: 1, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 180, clientY: 190 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });

    expect(content.style.transform).toBe("");
  });

  it("放大后拖拽平移：拖动期只改 transform，松手才落到滚动偏移", () => {
    const frames: Array<FrameRequestCallback> = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);

    render(<VideoViewer alt="运行结果" onClose={() => undefined} src={SRC} />);
    emitMetadata(viewerSlot()!, { width: 1280, height: 720 });
    const canvas = videoCanvas();
    const content = screen.getByTestId("video-viewer-content");
    canvas.scrollLeft = 100;
    canvas.scrollTop = 50;

    fireEvent.pointerDown(canvas, { button: 0, pointerId: 1, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 180, clientY: 190 });
    expect(content.style.transform).toBe("");
    frames.at(-1)?.(0);
    expect(content.style.transform).toBe("translate3d(-20px, -10px, 0)");
    expect(canvas.scrollLeft).toBe(100);
    expect(canvas.scrollTop).toBe(50);

    fireEvent.pointerUp(canvas, { pointerId: 1 });
    expect(canvas.scrollLeft).toBe(120);
    expect(canvas.scrollTop).toBe(60);
    expect(content.style.transform).toBe("");
  });
});

describe("ViewableVideo", () => {
  it("默认只渲染视频缩略图（首帧静音预览，不自动播放循环），点一下才出现查看器", () => {
    const view = render(<ViewableVideo alt="结果视频" src={SRC} />);
    const thumb = view.container.querySelector("video");
    expect(thumb).not.toBeNull();
    expect(thumb!.autoplay).toBe(false);
    expect(thumb!.loop).toBe(false);
    expect(viewerSlot()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "查看视频：结果视频" }));
    expect(viewerSlot()).not.toBeNull();
  });

  it("显式开启自动预览时随视口进入 / 离开暂停与恢复", () => {
    const callbacks: Array<IntersectionObserverCallback> = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          callbacks.push(callback);
        }
        disconnect(): void {
          return;
        }
        observe(): void {
          return;
        }
        unobserve(): void {
          return;
        }
      },
    );
    const play = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pause = vi
      .spyOn(window.HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => undefined);
    const view = render(<ViewableVideo alt="结果视频" autoPlay src={SRC} />);
    const thumb = view.container.querySelector("video")!;
    const rect = thumb.getBoundingClientRect();
    const entry = (isIntersecting: boolean): IntersectionObserverEntry => ({
      boundingClientRect: rect,
      intersectionRatio: isIntersecting ? 1 : 0,
      intersectionRect: rect,
      isIntersecting,
      rootBounds: null,
      target: thumb,
      time: 0,
    });
    const noop: IntersectionObserver = {
      disconnect: () => undefined,
      observe: () => undefined,
      root: null,
      rootMargin: "0px",
      scrollMargin: "0px",
      takeRecords: () => [],
      thresholds: [],
      unobserve: () => undefined,
    };
    const callback = callbacks.at(0);
    if (callback === undefined) {
      throw new Error("IntersectionObserver 未创建");
    }
    callback([entry(false)], noop);
    expect(pause).toHaveBeenCalled();
    callback([entry(true)], noop);
    expect(play).toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("关闭查看器后缩略图还在（查看器不吞掉触发布局）", () => {
    render(<ViewableVideo alt="结果视频" src={SRC} />);
    fireEvent.click(screen.getByRole("button", { name: "查看视频：结果视频" }));
    fireEvent.click(within(viewerSlot()!).getByLabelText("关闭"));
    expect(viewerSlot()).toBeNull();
    expect(document.querySelector("video")).not.toBeNull();
  });

  it("缩略图是按钮，键盘可达（Enter 能打开查看器）", async () => {
    const user = userEvent.setup();
    render(<ViewableVideo alt="结果视频" src={SRC} />);
    await user.tab();
    expect(screen.getByRole("button", { name: "查看视频：结果视频" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(viewerSlot()).not.toBeNull();
  });

  it("调用处已判定的视频不被后缀推翻（ComfyUI 会把视频帧存成 .png）", () => {
    const view = render(<ViewableVideo alt="结果视频" src="https://example.test/frame.png" />);
    expect(view.container.querySelector("video")).not.toBeNull();
    expect(view.container.querySelector("img")).toBeNull();
  });

  it("没有 src 时整块不渲染", () => {
    const view = render(<ViewableVideo alt="x" src={null} />);
    expect(view.container.innerHTML).toBe("");
  });
});
