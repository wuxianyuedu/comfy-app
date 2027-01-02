"use client";

/**
 * 「缩放 + 平移」交互侧的唯一出口（数值侧仍是 `use-image-zoom`）。
 *
 * 图片查看器与视频查看器共用这一份：滚轮以光标为锚点、缩放后把滚动位置与缩放倍数
 * 对齐、拖拽期间只改 transform 松手才写滚动偏移 —— 这些不是两处可以各写一遍的
 * 「差不多」逻辑，任意一处漂移都会让一个查看器滚起来发飘、另一个贴光标。
 *
 * 与 `ui/image-viewer` / `ui/video-viewer` 的分工：本 hook 只给**状态与事件**，
 * 画布元素、`.cursor-grab`、双击切换与工具栏按钮的排版仍由各自视图决定。
 *
 * 拖拽只在「内容真的超出可视区」时接管指针（`dragEnabled`）；pointerdown 落在
 * 原生视频控件（`video[controls]`）上时一律不启动拖拽 / 不捕获指针，避免把播放 /
 * 进度 / 音量 / 全屏的点击与拖动序列抢走（放大前后、元数据未就绪时都保留）。
 */

import { useCallback, useEffect, useRef } from "react";

import { useElementBox } from "~/components/ui/use-element-box";
import {
  clampZoomScale,
  useImageZoom,
  ZOOM_STEP,
  type ImageZoom,
} from "~/components/ui/use-image-zoom";
import { readElementBox } from "~/lib/dom-rect";
import type { NaturalSize } from "~/lib/media/natural-size";
import { onNextFrame, type CancelNextFrame } from "~/lib/next-frame";

export type MediaZoomPan = {
  /** 内层内容（图片 / 视频元素）的 ref：拖拽期间只改它的 transform。 */
  contentRef: React.RefObject<HTMLDivElement | null>;
  /** 当前内容是否真的超出可视区 —— 决定是否接管指针与 `cursor-grab`。 */
  dragEnabled: boolean;
  handlePointerCancel: (event: React.PointerEvent<HTMLDivElement>) => void;
  handlePointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  handlePointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  handlePointerUp: (event: React.PointerEvent<HTMLDivElement>) => void;
  /** 滚动容器的 ref 回调（同时供 `useElementBox` 量可视区）。 */
  scrollerRef: (el: HTMLDivElement | null) => void;
  zoom: ImageZoom;
};

export function useMediaZoomPan({
  naturalSize,
  padding,
}: {
  naturalSize: NaturalSize | null;
  /** 算「适应窗口」时从可视区里扣掉的单边内边距（px）。 */
  padding: number;
}): MediaZoomPan {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [boxRef, box] = useElementBox();
  const setScroller = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef.current = el;
      boxRef(el);
    },
    [boxRef],
  );
  const scrollerReady = box !== null;

  /* 可视区取矩形（`box.width` / `box.height`）而不是 `clientWidth` / `clientHeight`：
   * 后者不含滚动条，会与「适应窗口」构成正反馈环（算尺寸 → 溢出 → 出现滚动条 →
   * 视口变小 → …抖动）。矩形是布局尺寸，滚动条出现与否都不改它。 */
  const zoom = useImageZoom({
    naturalSize,
    viewportWidth: box ? box.width : null,
    viewportHeight: box ? box.height : null,
    padding,
  });
  const naturalWidth = naturalSize?.width ?? null;
  const naturalHeight = naturalSize?.height ?? null;
  /* 内容是否超出可视区：尺寸未知时保守放行（那时也没有「没超出」的证据）。 */
  const dragEnabled =
    naturalSize === null || zoom.fitScale === null || zoom.scale > zoom.fitScale + Number.EPSILON;

  /* 缩放后要落到的滚动位置。**不能在 setState 之后立刻写** —— 那一刻 DOM
   * 里还是旧尺寸，写进去会被旧的内容范围夹掉。存下来、等这一轮渲染提交完
   * 再由 effect 应用（`scale` 表示它属于哪一轮，避免残留值被下一轮误用）。 */
  const pendingScrollRef = useRef<{
    left: number;
    scale: number;
    top: number;
  } | null>(null);

  /* 滚轮处理挂在原生监听上（而不是 React 的 `onWheel`）：React 对 wheel
   * 用 passive 监听，`preventDefault` 会被忽略（缩放的同时容器还在滚）。
   * 回调里读的值一律走 ref —— 监听只挂一次，不能闭包住首帧的 state。 */
  const zoomRef = useRef(zoom);
  const scaleRef = useRef(zoom.scale);
  useEffect(() => {
    zoomRef.current = zoom;
    scaleRef.current = zoom.scale;
  });

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || naturalWidth === null || naturalHeight === null) {
      return;
    }

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = scaleRef.current;
      const next = clampNext(current, event.deltaY < 0);
      if (next === current) {
        return;
      }
      const rect = readElementBox(el);
      if (!rect) {
        return;
      }
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;
      /* 光标下的**内容坐标**保持不变：新滚动位置 = 该内容坐标 × 缩放比 − 光标在视口里的偏移。 */
      const ratio = next / current;
      pendingScrollRef.current = {
        scale: next,
        left: (el.scrollLeft + offsetX) * ratio - offsetX,
        top: (el.scrollTop + offsetY) * ratio - offsetY,
      };
      scaleRef.current = next;
      zoomRef.current.scaleTo(next);
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
    };
  }, [scrollerReady, naturalWidth, naturalHeight]);

  useEffect(() => {
    const el = scrollerRef.current;
    const pending = pendingScrollRef.current;
    if (!el || pending?.scale !== zoom.scale) {
      return;
    }
    pendingScrollRef.current = null;
    el.scrollLeft = pending.left;
    el.scrollTop = pending.top;
  }, [scrollerReady, zoom.scale]);

  /* 拖拽平移：拖动期间只改内层 transform，松手才落到滚动偏移。逐帧写
   * `scrollLeft` / `scrollTop` 是主线程滚动（每帧重新布局 + 绘制，大图 /
   * 4K 视频 120Hz 下卡顿）；拖拽实质只是把已画好的内容挪位置，交给合成器即可。
   * 松手一次性写回，滚动条仍如实反映位置；指针捕获保证移出容器后仍收到事件。 */
  const contentRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    dx: number;
    dy: number;
    pointerId: number;
    scrollLeft: number;
    scrollTop: number;
    startX: number;
    startY: number;
  } | null>(null);
  /* 本帧是否已排过一次写入（同一帧内的多个 pointermove 合并成一次）。 */
  const panFrameRef = useRef<CancelNextFrame | null>(null);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollerRef.current;
    if (!dragEnabled || event.button !== 0 || !el || isVideoControlsTarget(event.target)) {
      return;
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      dx: 0,
      dy: 0,
    };
    /* 拖拽期间把内层提为合成层（松手即撤），免得每帧重新栅格化整张图 / 整帧视频。 */
    if (contentRef.current) {
      contentRef.current.style.willChange = "transform";
    }
    if (typeof el.setPointerCapture === "function") {
      el.setPointerCapture(event.pointerId);
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    drag.dx = event.clientX - drag.startX;
    drag.dy = event.clientY - drag.startY;
    if (panFrameRef.current) {
      return;
    }
    panFrameRef.current = onNextFrame(() => {
      panFrameRef.current = null;
      const inner = contentRef.current;
      const current = dragRef.current;
      if (!inner || !current) {
        return;
      }
      inner.style.transform = `translate3d(${current.dx}px, ${current.dy}px, 0)`;
    });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollerRef.current;
    const drag = dragRef.current;
    /* 先撤 transform 再写滚动偏移：两件事在同一帧里完成，浏览器只重绘一次；
     * 反过来会先看到「内容弹回原位」再「滚到位」的闪动。 */
    if (contentRef.current) {
      contentRef.current.style.transform = "";
      contentRef.current.style.willChange = "";
    }
    if (el && drag) {
      el.scrollLeft = drag.scrollLeft - drag.dx;
      el.scrollTop = drag.scrollTop - drag.dy;
    }
    if (drag && el && typeof el.releasePointerCapture === "function") {
      el.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
  };

  /* 卸载时撤掉可能还排着的那一帧（弹窗在拖拽中被关掉）。 */
  useEffect(() => () => panFrameRef.current?.(), []);

  return {
    contentRef,
    dragEnabled,
    handlePointerCancel: handlePointerUp,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    scrollerRef: setScroller,
    zoom,
  };
}

/** pointerdown 的目标是否落在原生视频控件区域内（含视频元素本身）。 */
function isVideoControlsTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("video[controls]") !== null;
}

/** 按滚轮方向算下一个倍数（夹取口径与 hook 内同一份）。 */
function clampNext(current: number, zoomIn: boolean): number {
  const factor = zoomIn ? ZOOM_STEP : 1 / ZOOM_STEP;
  return clampZoomScale(current * factor);
}
