"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { clamp } from "~/lib/clamp";
import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";
import { useViewportSize, type ViewportSize } from "~/components/ui/use-viewport-size";

/**
 * useDraggablePosition —— 「让悬浮元素可被拖动摆位」的唯一实现。
 * 存「距右 / 距下偏移」而非绝对 `left/top`（贴的是角的方位）：位置夹取用 `~/lib/clamp`，记忆走 `~/lib/browser-storage`（隐私模式 / 配额满时静默降级回默认位）。
 * 拖动与点击用 `DRAG_SLOP_PX` 位移阈值区分，并吞掉拖后的 click；基线在渲染期用 `useMemo` 派生、`manual` state 覆盖，元素未挂上时用零尺寸占位、挂上后必须重读 storage。
 */

/** 判定「这是拖动而不是点击」的指针位移阈值（px）。
 *
 *  4 是「手抖 vs 有意拖动」的分界：小于它的位移连滚动都会被误判成拖动；
 *  取值参照浏览器给拖拽手势留的同一量级容差。 */
export const DRAG_SLOP_PX = 4;

/** 悬浮元素距视口边的最小留白（px）—— 拖到边缘时仍要留出圆角与阴影。 */
export const DRAG_EDGE_GAP_PX = 8;

/** 元素在视口内的落点（左上角坐标 + 自身尺寸）。 */
export type DraggableBox = {
  height: number;
  width: number;
  x: number;
  y: number;
};

/** 持久化的位置：距视口右 / 下的偏移（跟角走，不跟绝对坐标走）。 */
export type DraggableOffset = {
  bottom: number;
  right: number;
};

/**
 * 带「最近边锚定」的位置（内部状态与 storage 形态，对外 `offset` 仍只给
 * `DraggableOffset`）。`right` / `bottom` 保持兼容旧存储；`anchorX` / `anchorY`
 * 记录松手时元素贴靠的最近边，`gapX` / `gapY` 是到那条边的距离 ——
 * 窗口 resize 时按锚定边保持距离，而不是只按右下偏移夹取，避免贴左 / 贴顶的
 * 元素在窗口放大后飘到中间、缩小后又跳回边缘。旧存储没有锚定字段时按右下处理。
 */
type AnchoredOffset = DraggableOffset & {
  anchorX?: "left" | "right";
  anchorY?: "bottom" | "top";
  gapX?: number;
  gapY?: number;
};

export type UseDraggablePositionOptions = {
  /** 没存过 / 读失败 / 落点已失效时用的默认偏移。 */
  defaultOffset: DraggableOffset;
  /** 用户真的点了（位移没超阈值）时的回调。 */
  onClick?: (() => void) | undefined;
  /** `localStorage` 键名（含自己的版本策略，例如 `comfyapp:agent-fab:v1`）。 */
  storageKey: string;
  /**
   * 视口顶部禁入高度（px，默认 0）：有应用内标题行（桌面壳 z-chrome，铺满整条且
   * 抢占 pointerdown 启动窗口拖动）时传其高度，使悬浮元素永远夹在标题行下方 ——
   * 否则一旦拖进标题行，元素被盖住又抢不到指针，就再也拖不回来了。
   * 与 `anchoredOverlayBoundary` 的 `titleBarPx` 同源：非壳态传 0。
   */
  topInset?: number | undefined;
};

export type DraggablePositionController<T extends HTMLElement> = {
  /** 是否正在拖动 —— 调用处据此关掉「悬停提示」这类会打架的浮层。 */
  dragging: boolean;
  /** 挂在被拖元素上的 ref 回调 —— **必须挂上**：本 hook 靠它知道元素什么时候
   *  进的 DOM，「取回记住的位置」与「按真实尺寸夹取」都在那之后才成立。 */
  elementCallbackRef: (el: T | null) => void;
  /** 挂到被拖元素上的指针事件。 */
  handleProps: {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  };
  /** 当前位置；`null` = 还没量到（首帧之前不渲染，避免闪一下再跳位）。 */
  offset: DraggableOffset | null;
};

/* 元素尺寸与视口尺寸都从现场量，不缓存 —— 悬浮元素会随内容换行改变高度
 * （例如徽标数字从 9 变 99+），缓存一份就会在夹取时算错边界。 */
function measureBox(element: HTMLElement): DraggableBox {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

/**
 * 把「距右 / 距下的偏移」夹进视口：元素必须整体可见。
 * 窗口变小时把偏移收紧，而不是弹回默认位 —— 用户贴右下的摆放意图仍然保留。
 */
function clampOffset(
  offset: DraggableOffset,
  box: Pick<DraggableBox, "width" | "height">,
  viewport: ViewportSize,
  topInset = 0,
): DraggableOffset {
  /* `right` 的可取上限 = 视口宽 − 元素宽 − 两边留白；下限就是留白本身
   * （元素贴住右边）。`Math.max` 兜住「元素比视口还宽」这一档：那时上限
   * 会小于下限，`clamp` 的区间被写反 —— 取留白让它靠左显示，至少读得到。 */
  const maxRight = Math.max(DRAG_EDGE_GAP_PX, viewport.width - box.width - DRAG_EDGE_GAP_PX);
  /* `bottom` 越大元素越靠上：顶边 = 视口高 − bottom − 元素高。要让顶边不低于
   * `topInset + 留白`（标题行下方的禁入区），`bottom` 的上限就得再减去 `topInset`。
   * 同样用 `Math.max` 兜住「可用高度比元素还小」的极端窗口。 */
  const maxBottom = Math.max(
    DRAG_EDGE_GAP_PX,
    viewport.height - box.height - topInset - DRAG_EDGE_GAP_PX,
  );
  return {
    right: clamp(offset.right, DRAG_EDGE_GAP_PX, maxRight),
    bottom: clamp(offset.bottom, DRAG_EDGE_GAP_PX, maxBottom),
  };
}

/**
 * 从当前渲染位置派生「最近边锚定」：横向比左右两条边距、纵向比上下两条边距，
 * 各自取更近的那条边并记下到该边的距离。贴边判定用于 resize 后仍贴着同一条边。
 */
function anchorFor(
  offset: DraggableOffset,
  box: Pick<DraggableBox, "width" | "height">,
  viewport: ViewportSize,
): AnchoredOffset {
  const leftGap = Math.max(DRAG_EDGE_GAP_PX, viewport.width - offset.right - box.width);
  const rightGap = Math.max(DRAG_EDGE_GAP_PX, offset.right);
  const anchorX = leftGap < rightGap ? "left" : "right";
  const gapX = anchorX === "left" ? leftGap : rightGap;
  const topGap = Math.max(DRAG_EDGE_GAP_PX, viewport.height - offset.bottom - box.height);
  const bottomGap = Math.max(DRAG_EDGE_GAP_PX, offset.bottom);
  const anchorY = topGap < bottomGap ? "top" : "bottom";
  const gapY = anchorY === "top" ? topGap : bottomGap;
  return { ...offset, anchorX, anchorY, gapX, gapY };
}

/**
 * 把锚定位置换算成当前视口的 `{ right, bottom }` 并夹进视口：
 * 贴左时 `right = 视口宽 − 元素宽 − gapX`，贴右时 `right = gapX`；纵向同理。
 * 旧存储没有锚定字段时退回 `right` / `bottom`（按右下锚定）。
 */
function resolveOffset(
  anchor: AnchoredOffset,
  box: Pick<DraggableBox, "width" | "height">,
  viewport: ViewportSize,
  topInset = 0,
): DraggableOffset {
  const right =
    anchor.anchorX === "left" && anchor.gapX !== undefined
      ? viewport.width - box.width - anchor.gapX
      : (anchor.gapX ?? anchor.right);
  const bottom =
    anchor.anchorY === "top" && anchor.gapY !== undefined
      ? viewport.height - box.height - anchor.gapY
      : (anchor.gapY ?? anchor.bottom);
  return clampOffset({ right, bottom }, box, viewport, topInset);
}

export function useDraggablePosition<T extends HTMLElement>({
  storageKey,
  defaultOffset,
  onClick,
  topInset = 0,
}: UseDraggablePositionOptions): DraggablePositionController<T> {
  /* 元素**是不是已经在 DOM 里**。由回调 ref 回答（React 调它的时候就说明
   * 挂了 / 卸了）—— 它的身份会变，所以能安全地进各种依赖；而 ref 对象的
   * 身份恒定，`ref.current` 被填上时依赖不会重跑（这一点是本 hook 第一版
   * 「记住的位置永远读不回来」的根因）。 */
  const [element, setElement] = useState<T | null>(null);
  /* 用户本次拖动后的落点（带最近边锚定）。`null` = 还没拖过，用派生出来的基线。 */
  const [manual, setManual] = useState<AnchoredOffset | null>(null);
  const [dragging, setDragging] = useState(false);

  /* 夹取边界要跟着视口走：窗口变窄后旧偏移会把元素推到视野外。视口尺寸走
   * 唯一出口 `useViewportSize`（不在渲染期读 `window`：SSR 拿不到、缩放也
   * 不会重渲染）。 */
  const viewport = useViewportSize();

  /* 拖动过程中的现场：按下时的指针位、按下时的偏移、以及「这次要判成拖动还
   * 是点击」。放 ref 而不是 state —— pointermove 每帧都写，走 state 会把
   * 整棵树按帧重渲染。 */
  const dragRef = useRef<{
    moved: boolean;
    pointerId: number;
    startOffset: DraggableOffset;
    startX: number;
    startY: number;
  } | null>(null);

  /* 拖拽期挂到 window 的三个指针监听器的退订句柄（ISSUE #3834）：正常由
   * `onUp` 摘除；组件在松手前被卸载（拖拽中切页签 / 条件渲染收起悬浮控件）
   * 时由下面的卸载清理兜底，否则监听器泄漏到页面生命周期、闭包里的
   * setState 打在已卸载组件上。 */
  const dragListenersRef = useRef<{ off: () => void } | null>(null);
  useEffect(() => {
    return () => {
      dragListenersRef.current?.off();
      dragListenersRef.current = null;
    };
  }, []);

  /* 点击回调放 ref 同步：`onClick` 是调用处每次渲染新造的箭头函数，
   * 进依赖就会让 pointerdown 的监听每帧重挂。 */
  const onClickRef = useRef(onClick);
  useEffect(() => {
    onClickRef.current = onClick;
  }, [onClick]);

  /* 视口尺寸同理放 ref：`pointermove` 每帧都要夹取，读 ref 比闭包捕获
   * 「按下那一刻」的尺寸更准（拖到一半把窗口拉窄，边界应当立刻跟上）。 */
  const viewportRef = useRef(viewport);
  useEffect(() => {
    viewportRef.current = viewport;
  }, [viewport]);

  /* 回调 ref：元素挂上 / 换一个 / 卸载时告诉 hook。
   * ⚠️ 必须判等 —— 内联回调会被 React 在**每次渲染**调一次，不判等就是
   * 「渲染 → setState → 渲染」的死循环（同 `ui/use-element-box` 的口径）。 */
  const elementCallbackRef = useCallback((next: T | null) => {
    setElement((prev) => (prev === next ? prev : next));
  }, []);

  /* 基线：读回记住的位置并夹进当前视口。渲染期派生而非 effect 里 setState（规范 08
     §8.6 写法一）：两个输入只有浏览器里才拿得到，effect 同步状态会被 lint 拦下。
     元素未挂上时用零尺寸占位先放出元素；`manual` 为真代表用户已拖过，是事实来源。 */
  const baseline = useMemo(
    () =>
      viewport === null
        ? null
        : resolveOffset(
            readStorageJson<AnchoredOffset>(storageKey, defaultOffset),
            element === null ? { width: 0, height: 0 } : measureBox(element),
            viewport,
            topInset,
          ),
    [defaultOffset, element, storageKey, topInset, viewport],
  );

  /* 用户拖过就听用户的；没拖过听基线。两者都按「最近边锚定」换算到当前视口：
   * 窗口尺寸变化时节拍由 `viewport` 驱动重算，贴左 / 贴顶的元素继续贴着那条边，
   * 不再只按右下偏移夹取。不清掉 `manual`（否则用户摆的位置会被 storage 里
   * 更旧的值顶掉），锚定信息随 `manual` 与 storage 一起保留。 */
  const offset =
    manual !== null && viewport !== null && element !== null
      ? resolveOffset(manual, measureBox(element), viewport, topInset)
      : baseline;

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      /* 只接主键：右键 / 中键留给上下文菜单与原生的中键行为。 */
      if (event.button !== 0) {
        return;
      }
      const dragged = element;
      if (!dragged || offset === null) {
        return;
      }

      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startOffset: offset,
        moved: false,
      };

      const onMove = (moveEvent: PointerEvent) => {
        const drag = dragRef.current;
        if (drag?.pointerId !== moveEvent.pointerId) {
          return;
        }
        const dx = moveEvent.clientX - drag.startX;
        const dy = moveEvent.clientY - drag.startY;
        if (!drag.moved) {
          if (Math.hypot(dx, dy) < DRAG_SLOP_PX) {
            return;
          }
          drag.moved = true;
          setDragging(true);
        }
        /* 指针右移 = 离右边更近 → `right` 变小，所以是减 `dx`；
         * 下移同理减 `dy`。夹取每一帧都做，元素不会跟出视口；
         * 再按当前视口派生最近边锚定，松手后 resize 就贴着同一条边。 */
        const nextViewport = viewportRef.current;
        if (nextViewport === null) {
          return;
        }
        const box = measureBox(dragged);
        const next = clampOffset(
          {
            right: drag.startOffset.right - dx,
            bottom: drag.startOffset.bottom - dy,
          },
          box,
          nextViewport,
          topInset,
        );
        setManual(anchorFor(next, box, nextViewport));
      };

      const onUp = (upEvent: PointerEvent) => {
        const drag = dragRef.current;
        dragRef.current = null;
        dragListenersRef.current?.off();
        dragListenersRef.current = null;
        if (drag?.pointerId !== upEvent.pointerId) {
          return;
        }
        setDragging(false);
        if (!drag.moved) {
          /* 位移没超阈值 = 点击：交回调用处（打开浮层 / 收起面板）。 */
          onClickRef.current?.();
          return;
        }
        /* 真的拖过：把新落点记住。写失败（隐私模式 / 配额满）静默 ——
         * 记忆是增强不是功能，本次会话内拖到哪仍然在哪。 */
        setManual((current) => {
          if (current !== null) {
            writeStorageJson(storageKey, current);
          }
          return current;
        });
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      /* 退订句柄交给 ref：卸载清理（上面的 effect）与 onUp 走同一份。 */
      dragListenersRef.current = {
        off: () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
        },
      };
    },
    [element, offset, storageKey, topInset],
  );

  return {
    offset,
    dragging,
    handleProps: { onPointerDown },
    elementCallbackRef,
  };
}
