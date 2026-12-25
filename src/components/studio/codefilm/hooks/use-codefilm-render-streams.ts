"use client";

/** 代码成片渲染进度流（P4-C）：一个工作台内可能有多镜在跑，按 renderId 各开一条
 *  EventSource，终态 / NOT_FOUND 即关。传输在 `codefilm-client`，这里只管状态。 */
import { useCallback, useEffect, useRef, useState } from "react";

import { watchCodeFilmRender } from "~/lib/codefilm/codefilm-client";
import {
  isTerminalRenderStatus,
  RENDER_STREAM_STATUS_NOT_FOUND,
  type CodeFilmRenderFrame,
} from "~/lib/codefilm/render-status";

export type CodeFilmRenderStreams = {
  frames: Record<string, CodeFilmRenderFrame>;
  /** 订阅一次渲染进度流；返回退订句柄（终态 / 卸载时释放）。 */
  trackRender: (renderId: string) => () => void;
};

export function useCodeFilmRenderStreams(): CodeFilmRenderStreams {
  const [frames, setFrames] = useState<Record<string, CodeFilmRenderFrame>>({});
  const closers = useRef(new Map<string, () => void>());

  const trackRender = useCallback((renderId: string): (() => void) => {
    const existing = closers.current.get(renderId);
    if (existing !== undefined) {
      return existing;
    }
    const close = watchCodeFilmRender(renderId, (frame) => {
      setFrames((prev) => ({ ...prev, [renderId]: frame }));
      if (isTerminalRenderStatus(frame.status) || frame.status === RENDER_STREAM_STATUS_NOT_FOUND) {
        closers.current.delete(renderId);
      }
    });
    closers.current.set(renderId, close);
    return close;
  }, []);

  useEffect(
    () => () => {
      for (const close of closers.current.values()) {
        close();
      }
      closers.current.clear();
    },
    [],
  );

  return { frames, trackRender };
}
