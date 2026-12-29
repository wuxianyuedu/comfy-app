/** 「把一枚悬浮元素拖着摆到任意位置」的判据（`useDraggablePosition`），三件必须同时成立：① 位置跨会话记得住；
 * ② 位置被夹进视口（拖出视野或窗口缩小后用户既看不见也拖不回来）；③ 拖动与点击分得开（位移未超阈值算点击，
 * 超过算拖动且松手不该顺手打开面板）。另有回归钉住「元素首轮还没挂上」的时序；接线与真实调用处同一条：
 * `elementCallbackRef` 挂到真的 `<button>`。 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

import { isPlainRecord, isRecord } from "~/lib/is-record";
import {
  DRAG_EDGE_GAP_PX,
  DRAG_SLOP_PX,
  useDraggablePosition,
  type DraggablePositionController,
} from "./use-draggable-position";

const KEY = "comfyapp:test-fab:v1";
const DEFAULT = { right: 24, bottom: 40 };

beforeEach(() => {
  window.localStorage.clear();
  setViewport(1000, 800);
});

afterEach(cleanup);

function setViewport(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    writable: true,
    value: height,
  });
}

/**
 * 40×40 的假被测元素：hook 只量它的 `getBoundingClientRect`。用固定尺寸 stub 而非真
 * `<button>`，是因为 jsdom 不做布局、`getBoundingClientRect()` 恒返回 0 尺寸 —— 那样
 * 「夹取」判据永远命中不了边界，等于没测。
 */
function stubRect(this: HTMLElement) {
  return new DOMRect(0, 0, 40, 40);
}

/** 指针事件替身：hook 只读 `button` / `pointerId` / `clientX` / `clientY`。
 *  先按这些成员做运行时校验，再收窄成 `React.PointerEvent<HTMLElement>`。 */
function isPointerEvent(value: unknown): value is React.PointerEvent<HTMLElement> {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value["button"] === "number" &&
    typeof value["pointerId"] === "number" &&
    typeof value["clientX"] === "number" &&
    typeof value["clientY"] === "number"
  );
}

function pointerEventOf(value: unknown): React.PointerEvent<HTMLElement> {
  if (!isPointerEvent(value)) {
    throw new Error("指针事件替身形状不完整");
  }
  return value;
}

/** 被测组件：把 hook 的 controller 交出来，并把回调 ref 挂到真的元素上。`elementShown` 控制元素**什么时候挂上** ——
 * 真实调用处按「量到位置了没有」决定是否渲染，首轮往往是 `false`。controller 经 `onController` 向上交出
 *（`useState` 保持最新一份），避免「渲染期写 ref」这类触发 `react-hooks/refs` 的写法。 */
const Harness = ({
  onClick,
  elementShown,
  onController,
  topInset,
}: {
  elementShown: boolean;
  onClick?: (() => void) | undefined;
  onController: (c: DraggablePositionController<HTMLButtonElement>) => void;
  topInset?: number | undefined;
}) => {
  const controller = useDraggablePosition<HTMLButtonElement>({
    storageKey: KEY,
    defaultOffset: DEFAULT,
    onClick,
    topInset,
  });
  onController(controller);
  if (!elementShown) {
    return null;
  }
  return (
    <button
      /* 夹具按钮（元素几何被桩掉，jsdom 里不可见）—— 给它一个可访问名，
       * 免得 `jsx-a11y/control-has-associated-label` 把夹具本身算成真站点。 */
      aria-label="被测按钮"
      ref={(el) => {
        /* 让这个按钮的尺寸可预期（jsdom 不做布局，真按钮量出来恒为 0）。 */
        if (el) {
          el.getBoundingClientRect = stubRect;
        }
        controller.elementCallbackRef(el);
      }}
      type="button"
    />
  );
};

/** 渲染被测组件；`controller()` 始终拿到最新一份 controller。 */
function setup(options: { elementShown?: boolean; onClick?: () => void; topInset?: number } = {}): {
  attach: (shown: boolean) => void;
  controller: () => DraggablePositionController<HTMLButtonElement>;
} {
  let latest: DraggablePositionController<HTMLButtonElement> | null = null;
  const onController = (c: DraggablePositionController<HTMLButtonElement>) => {
    latest = c;
  };
  const view = render(
    <Harness
      elementShown={options.elementShown ?? true}
      onClick={options.onClick}
      onController={onController}
      topInset={options.topInset}
    />,
  );
  return {
    controller: () => latest!,
    attach: (shown) => {
      view.rerender(
        <Harness
          elementShown={shown}
          onClick={options.onClick}
          onController={onController}
          topInset={options.topInset}
        />,
      );
    },
  };
}

/** 走一整套指针事件：按下 → 若干次移动 → 松手。 */
function drag(
  handleProps: { onPointerDown: (e: React.PointerEvent<HTMLElement>) => void },
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  act(() => {
    handleProps.onPointerDown(
      pointerEventOf({
        button: 0,
        pointerId: 1,
        clientX: from.x,
        clientY: from.y,
      }),
    );
  });
  const steps = 8;
  act(() => {
    for (let i = 1; i <= steps; i++) {
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          pointerId: 1,
          clientX: from.x + ((to.x - from.x) * i) / steps,
          clientY: from.y + ((to.y - from.y) * i) / steps,
        }),
      );
    }
  });
  act(() => {
    window.dispatchEvent(
      new PointerEvent("pointerup", {
        pointerId: 1,
        clientX: to.x,
        clientY: to.y,
      }),
    );
  });
}

describe("useDraggablePosition", () => {
  it("没存过时落在默认偏移上", async () => {
    const { controller } = setup();
    await expect.poll(() => controller().offset).toEqual(DEFAULT);
  });

  it("拖动之后位置写进 storage，重新挂载时读得回来", async () => {
    const first = setup();
    await expect.poll(() => first.controller().offset).not.toBeNull();
    /* 往左上拖 200/100：右侧更远 → `right` 变大，下侧更远 → `bottom` 变大。 */
    drag(first.controller().handleProps, { x: 900, y: 700 }, { x: 700, y: 600 });
    await expect.poll(() => window.localStorage.getItem(KEY)).not.toBeNull();
    const raw = window.localStorage.getItem(KEY);
    if (raw === null) {
      throw new Error("拖动后的落点没写进 storage");
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) {
      throw new Error("storage 里的落点不是 JSON 对象");
    }
    const right = parsed["right"];
    const bottom = parsed["bottom"];
    if (typeof right !== "number" || typeof bottom !== "number") {
      throw new Error("storage 里的落点缺少数字的 right / bottom");
    }
    const saved = { right, bottom };
    expect(saved.right).toBeGreaterThan(DEFAULT.right);
    expect(saved.bottom).toBeGreaterThan(DEFAULT.bottom);
    cleanup();

    /* 重新挂载 = 用户下次打开应用：落点应与上次一致。 */
    const second = setup();
    await expect.poll(() => second.controller().offset).toEqual(saved);
  });

  /* 回归：元素**首轮还没挂上**这条时序 —— 真实调用处正是这样（按「量到位置了
   * 没有」决定要不要渲染图标），而其余用例默认元素一开始就在，走不到这里。
   * 第一版就是在这条路径上把记住的位置**静默丢弃**的（拿到默认值去夹，没重读
   * storage），表现是「拖过之后重开应用，图标又跳回右下角」。 */
  it("元素首轮还没挂上：也要给位置，挂上后位置不跳变", async () => {
    window.localStorage.setItem(KEY, JSON.stringify({ right: 500, bottom: 300 }));
    const { controller, attach } = setup({ elementShown: false });

    /* 第一态：元素不在 DOM 里。这里**仍要给出位置** —— 调用处按「有没有偏移」
     * 决定要不要渲染被拖的元素，不给值它永远不渲染、也就永远挂不上（死结）。
     * 此时按零尺寸的占位盒子夹取，读到的已是 storage 里那个值。 */
    await expect.poll(() => controller().offset).toEqual({ right: 500, bottom: 300 });

    /* 第二态：元素挂上 —— 位置**不该跳变**（这一条正是第一版丢掉记住位置时
     * 会红的地方：挂上后它拿默认值去夹，图标倏地跳回右下角）。 */
    act(() => {
      attach(true);
    });
    await expect.poll(() => controller().offset).toEqual({ right: 500, bottom: 300 });
  });

  it("拖出视口时被夹住——元素整体留在视口内", async () => {
    const { controller } = setup();
    await expect.poll(() => controller().offset).not.toBeNull();
    /* 往右下角拖出屏幕很远：夹取后仍要留出通行留白。 */
    drag(controller().handleProps, { x: 100, y: 100 }, { x: 5000, y: 5000 });
    /* 一个回调里两条**下限**读取（`waitFor` 的老形态）。`expect.poll` 一次只
     * 挂一条断言，这里轮询「两条里较小的那条」——它不满足下限时，报错打出来的
     * 正是越界的那个数（比原来两条 `expect` 各说一半更准）。 */
    await expect
      .poll(() => Math.min(controller().offset!.right, controller().offset!.bottom), {
        message: "夹取后右下都要留出通行留白",
      })
      .toBeGreaterThanOrEqual(DRAG_EDGE_GAP_PX);
    const { right, bottom } = controller().offset!;
    expect(right).toBeLessThanOrEqual(1000 - 40 - DRAG_EDGE_GAP_PX);
    expect(bottom).toBeLessThanOrEqual(800 - 40 - DRAG_EDGE_GAP_PX);
  });

  it("窗口缩小后原先的落点被收紧回视口内", async () => {
    /* 先把元素摆到靠右下的远处（存进 storage），再把窗口缩到很小。 */
    window.localStorage.setItem(KEY, JSON.stringify({ right: 900, bottom: 700 }));
    const { controller } = setup();
    await expect.poll(() => controller().offset).not.toBeNull();
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    /* 同上，这两条是**上限**：轮询「超出视口最多的那一边」，越界时它就是正数。 */
    await expect
      .poll(
        () => {
          const { right, bottom } = controller().offset!;
          return Math.max(
            right - (1000 - 40 - DRAG_EDGE_GAP_PX),
            bottom - (800 - 40 - DRAG_EDGE_GAP_PX),
          );
        },
        { message: "缩窗后落点要被动回视口内" },
      )
      .toBeLessThanOrEqual(0);
  });

  it("位移没超阈值 = 点击（交给 onClick），不写 storage", async () => {
    const onClick = vi.fn();
    const { controller } = setup({ onClick });
    await expect.poll(() => controller().offset).not.toBeNull();
    drag(controller().handleProps, { x: 900, y: 700 }, { x: 900 + DRAG_SLOP_PX - 1, y: 700 });
    await expect.poll(() => onClick).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("真的拖过之后**不**触发 onClick（松手不会顺手把面板打开）", async () => {
    const onClick = vi.fn();
    const { controller } = setup({ onClick });
    await expect.poll(() => controller().offset).not.toBeNull();
    drag(controller().handleProps, { x: 900, y: 700 }, { x: 900 - DRAG_SLOP_PX * 4, y: 700 });
    expect(onClick).not.toHaveBeenCalled();
  });

  it("只接主键：右键按下不启动拖动", async () => {
    const { controller } = setup();
    await expect.poll(() => controller().offset).not.toBeNull();
    const before = controller().offset;
    act(() => {
      controller().handleProps.onPointerDown(
        pointerEventOf({
          button: 2,
          pointerId: 1,
          clientX: 900,
          clientY: 700,
        }),
      );
    });
    act(() => {
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          pointerId: 1,
          clientX: 400,
          clientY: 300,
        }),
      );
    });
    expect(controller().offset).toEqual(before);
  });
});

describe("topInset 顶部禁入区（桌面壳标题行让位）", () => {
  const TITLE_BAR_PX = 36;

  it("拖到窗口最上方时夹在标题行下方，仍可再次拖动（不会被标题行盖住抢走指针）", async () => {
    const { controller } = setup({ topInset: TITLE_BAR_PX });
    await expect.poll(() => controller().offset).not.toBeNull();
    /* 从右下往左上猛拖，试图把元素顶到视口最上沿 */
    drag(controller().handleProps, { x: 900, y: 700 }, { x: 900, y: 0 });
    const { bottom } = controller().offset!;
    /* 顶边 = viewport.height − bottom − 元素高(40) ≥ topInset + 留白 */
    expect(bottom).toBeLessThanOrEqual(800 - 40 - TITLE_BAR_PX - DRAG_EDGE_GAP_PX);
    expect(800 - bottom - 40).toBeGreaterThanOrEqual(TITLE_BAR_PX + DRAG_EDGE_GAP_PX);
    /* 再往下拖一次（指针下移 → bottom 变小），证明元素没被卡死、位置确实变了 */
    const before = controller().offset!;
    drag(controller().handleProps, { x: 900, y: 700 }, { x: 900, y: 900 });
    expect(controller().offset!.bottom).toBeLessThan(before.bottom);
  });

  it("storage 里记住的落点越过禁入区时，渲染期即被夹回标题行下方", async () => {
    window.localStorage.setItem(KEY, JSON.stringify({ right: 24, bottom: 760 }));
    const { controller } = setup({ topInset: TITLE_BAR_PX });
    await expect.poll(() => controller().offset).not.toBeNull();
    expect(controller().offset!.bottom).toBeLessThanOrEqual(
      800 - 40 - TITLE_BAR_PX - DRAG_EDGE_GAP_PX,
    );
  });
});

describe("窗口 resize 时按最近边锚定自动适配", () => {
  const TITLE_BAR_PX = 36;

  it("贴顶的元素在窗口变高后仍贴顶，不飘到屏幕中间", async () => {
    const { controller } = setup({ topInset: TITLE_BAR_PX });
    await expect.poll(() => controller().offset).not.toBeNull();
    /* 拖到最上方贴住标题行下沿 */
    drag(controller().handleProps, { x: 900, y: 700 }, { x: 900, y: 0 });
    const topBefore = 800 - controller().offset!.bottom - 40;
    expect(topBefore).toBeGreaterThanOrEqual(TITLE_BAR_PX + DRAG_EDGE_GAP_PX);

    /* 窗口变高 300px：贴顶的元素顶边距应保持不变，而不是停在原来的距下偏移 */
    setViewport(1000, 1100);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    const topAfter = 1100 - controller().offset!.bottom - 40;
    expect(topAfter).toBeCloseTo(topBefore, 0);
  });

  it("贴左的元素在窗口变宽后仍贴左，不飘到屏幕中间", async () => {
    const { controller } = setup();
    await expect.poll(() => controller().offset).not.toBeNull();
    /* 拖到最左边贴住留白（指针左移足够多，让元素左边距 = 留白） */
    drag(controller().handleProps, { x: 900, y: 700 }, { x: -100, y: 700 });
    const leftBefore = 1000 - controller().offset!.right - 40;
    expect(leftBefore).toBeLessThanOrEqual(DRAG_EDGE_GAP_PX + 1);

    setViewport(1400, 800);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    const leftAfter = 1400 - controller().offset!.right - 40;
    expect(leftAfter).toBeCloseTo(leftBefore, 0);
  });

  it("贴右下的元素在窗口变宽后仍贴右下（距右下偏移不变）", async () => {
    const { controller } = setup();
    await expect.poll(() => controller().offset).not.toBeNull();
    const before = controller().offset!;
    setViewport(1400, 800);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(controller().offset).toEqual(before);
  });
});

describe("窗口缩小时锚定元素仍夹回视口", () => {
  const TITLE_BAR_PX = 36;

  it("贴顶元素在窗口变矮后仍整体可见且不低于标题行", async () => {
    const { controller } = setup({ topInset: TITLE_BAR_PX });
    await expect.poll(() => controller().offset).not.toBeNull();
    drag(controller().handleProps, { x: 900, y: 700 }, { x: 900, y: 0 });

    setViewport(1000, 300);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    const top = 300 - controller().offset!.bottom - 40;
    expect(top).toBeGreaterThanOrEqual(TITLE_BAR_PX + DRAG_EDGE_GAP_PX);
    expect(controller().offset!.bottom).toBeGreaterThanOrEqual(DRAG_EDGE_GAP_PX);
  });
});
