// @vitest-environment jsdom
/**
 * `~/lib/dom-rect` 的契约（ISSUE #672 / 规范 16 §16.2.4.41）。
 *
 * 这条账的实质不是「少写几个 DOM 属性」，而是**三个语义决定**在五处各判各的：
 *   · 量不到时算什么（`null` 还是 0）；
 *   · 「还没量」与「量出来是 0」分不分得开；
 *   · 相对谁量、要不要把外层滚动偏移加回来。
 * 用例按**边界值**写（量不到、行数为 0、滚动过一段）。
 * jsdom 环境：rafResizeObserverCallback 的用例要 requestAnimationFrame（#4871）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  anchorRectToVirtualElement,
  centerLineScrollTop,
  isWithinViewport,
  offsetWithin,
  rafResizeObserverCallback,
  readElementBox,
  readLineHeight,
  rectToAnchorRect,
  type AnchorRect,
} from "./dom-rect";

/** 把「只实现了 `~/lib/dom-rect` 真正读到的成员」的普通对象收窄成 `Element`。 */
function isElementLike(v: unknown): v is Element {
  return (
    typeof v === "object" &&
    v !== null &&
    "getBoundingClientRect" in v &&
    typeof v.getBoundingClientRect === "function"
  );
}

/** 满足 ResizeObserver 接口的最小桩（不带任何类型断言）。 */
function fakeObserver(): ResizeObserver {
  return {
    disconnect: vi.fn(),
    observe: vi.fn(),
    unobserve: vi.fn(),
  };
}

function elementLike(shape: object): Element {
  if (!isElementLike(shape)) {
    throw new TypeError("fake element 必须实现 getBoundingClientRect");
  }
  return shape;
}

/** 造一个「像元素」的假对象（jsdom 的 `getBoundingClientRect` 恒为 0）。 */
function fakeEl(opts: {
  clientHeight?: number;
  clientWidth?: number;
  rect?: Partial<DOMRect>;
  scrollHeight?: number;
  scrollTop?: number;
  scrollWidth?: number;
}): Element {
  const rect = {
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON: () => ({}),
    ...opts.rect,
  };
  return elementLike({
    clientWidth: opts.clientWidth ?? 0,
    clientHeight: opts.clientHeight ?? 0,
    scrollWidth: opts.scrollWidth ?? 0,
    scrollHeight: opts.scrollHeight ?? 0,
    scrollTop: opts.scrollTop ?? 0,
    getBoundingClientRect: () => rect,
  });
}

describe("readElementBox", () => {
  it("量到就给出尺寸、视口位置与内容尺寸", () => {
    const box = readElementBox(
      fakeEl({
        rect: {
          left: 10,
          top: 20,
          width: 100,
          height: 50,
          right: 110,
          bottom: 70,
        },
        clientWidth: 100,
        clientHeight: 50,
        scrollWidth: 120,
        scrollHeight: 300,
      }),
    );
    expect(box).not.toBeNull();
    expect(box!.width).toBe(100);
    expect(box!.left).toBe(10);
    expect(box!.clientHeight).toBe(50);
    expect(box!.scrollHeight).toBe(300);
  });

  it("元素为空时给 null（不是「全 0 的盒子」）", () => {
    expect(readElementBox(null)).toBeNull();
    expect(readElementBox(undefined)).toBeNull();
  });

  it("不是元素（没有 clientWidth）时给 null", () => {
    expect(readElementBox(elementLike({ getBoundingClientRect: () => ({}) }))).toBeNull();
  });

  it("noRect 跳过视口位置（滚动回调里避免强制布局）", () => {
    const box = readElementBox(fakeEl({ rect: { left: 99, top: 99, width: 5, height: 5 } }), {
      noRect: true,
    });
    expect(box!.left).toBe(0);
    expect(box!.width).toBe(0);
  });
});

describe("offsetWithin", () => {
  it("两个 rect 相减 + 外层滚动偏移", () => {
    const outer = fakeEl({
      rect: { top: 100 },
      scrollTop: 40,
    });
    const inner = fakeEl({ rect: { top: 160 } });
    /* 160 - 100 + 40 = 100 */
    expect(offsetWithin(inner, outer)).toBe(100);
  });

  it("任一侧为空时给 null（不返回 0 —— 0 是「就在顶部」这个合法位置）", () => {
    expect(offsetWithin(null, fakeEl({}))).toBeNull();
    expect(offsetWithin(fakeEl({}), null)).toBeNull();
  });
});

describe("isWithinViewport", () => {
  it("相交即为真", () => {
    const outer = fakeEl({ rect: { top: 0, bottom: 100 } });
    const inner = fakeEl({ rect: { top: 50, bottom: 60 } });
    expect(isWithinViewport(inner, outer)).toBe(true);
  });

  it("完全在上方即为假", () => {
    const outer = fakeEl({ rect: { top: 100, bottom: 200 } });
    const inner = fakeEl({ rect: { top: 0, bottom: 50 } });
    expect(isWithinViewport(inner, outer)).toBe(false);
  });

  it("任一侧为空时给假", () => {
    expect(isWithinViewport(null, null)).toBe(false);
  });
});

describe("readLineHeight", () => {
  it("scrollHeight / 行数", () => {
    expect(readLineHeight(fakeEl({ scrollHeight: 200 }), 8)).toBe(25);
  });

  it("行数为 0 时给 null（收口前会给出 Infinity）", () => {
    expect(readLineHeight(fakeEl({ scrollHeight: 200 }), 0)).toBeNull();
  });

  it("scrollHeight 为 0 时给 null（未挂载 / display:none）", () => {
    expect(readLineHeight(fakeEl({ scrollHeight: 0 }), 8)).toBeNull();
  });

  it("元素为空时给 null", () => {
    expect(readLineHeight(null, 8)).toBeNull();
  });
});

describe("centerLineScrollTop", () => {
  it("把目标行带到视口中央", () => {
    /* 第 10 行 × 20px - 100/2 = 150 */
    expect(centerLineScrollTop(10, 20, 100)).toBe(150);
  });

  it("结果不为负（第一行居中不该滚到负坐标）", () => {
    expect(centerLineScrollTop(0, 20, 100)).toBe(0);
  });
});

describe("rectToAnchorRect", () => {
  it("把活着的 DOMRect 冻成可存对象（含 x / y）", () => {
    /* SAFETY: 类型断言已复核 */
    const rect = {
      x: 1,
      y: 2,
      left: 1,
      top: 2,
      right: 11,
      bottom: 22,
      width: 10,
      height: 20,
      toJSON: () => ({}),
    } as DOMRect;
    expect(rectToAnchorRect(rect)).toEqual({
      x: 1,
      y: 2,
      left: 1,
      top: 2,
      right: 11,
      bottom: 22,
      width: 10,
      height: 20,
    });
  });
});

describe("anchorRectToVirtualElement", () => {
  it("装配出 Floating UI 需要的 getBoundingClientRect", () => {
    const rect: AnchorRect = {
      x: 0,
      y: 0,
      left: 5,
      top: 6,
      right: 15,
      bottom: 26,
      width: 10,
      height: 20,
    };
    const el = anchorRectToVirtualElement(rect);
    const got = el.getBoundingClientRect();
    expect(got.left).toBe(5);
    expect(got.height).toBe(20);
    expect(typeof got.toJSON).toBe("function");
  });
});

describe("rafResizeObserverCallback —— 观察回调的 rAF 隔离（ISSUE #4871）", () => {
  /* rAF 是浏览器 API：本文件因此用 jsdom 环境跑（见文件头）。 */
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("回调隔到下一帧执行（同帧不再触发布局观察循环）", () => {
    const inner = vi.fn();
    const wrapped = rafResizeObserverCallback(inner);
    const entries: Array<ResizeObserverEntry> = [];
    wrapped(entries, fakeObserver());
    /* 同帧不执行 —— 「观察 → 改布局 → 再观察」的同帧循环在此断开。 */
    expect(inner).not.toHaveBeenCalled();
    vi.advanceTimersByTime(16);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("同帧内的再次触发取消前一帧（只执行最后一次）", () => {
    const inner = vi.fn();
    const wrapped = rafResizeObserverCallback(inner);
    const entries: Array<ResizeObserverEntry> = [];
    wrapped(entries, fakeObserver());
    wrapped(entries, fakeObserver());
    vi.advanceTimersByTime(16);
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("observer 原样透传给回调", () => {
    const inner = vi.fn();
    const wrapped = rafResizeObserverCallback(inner);
    const observer = fakeObserver();
    const entries: Array<ResizeObserverEntry> = [];
    wrapped(entries, observer);
    vi.advanceTimersByTime(16);
    expect(inner).toHaveBeenCalledWith(entries, observer);
  });
});
