"use client";

/* ── 封面媒体的实测宽高（历史卡片「尺寸」行）────────────────────────
 * 提交参数里只有比例 + 百万像素的工作流（MiniMax H3 那类）读不出实际像素，
 * 而产物行也不落宽高元数据 —— 卡片封面本来就是产物图 / 视频首帧，解码后
 * 的 naturalWidth / videoWidth 就是实际尺寸，探针与封面同 URL 走浏览器缓存，
 * 不新增网络请求（视频取 metadata，与封面 ViewableVideo 的 preload 同一笔）。 */

import { isVideo } from "~/lib/media/media";
import { readNaturalSize, type NaturalSize } from "~/lib/media/natural-size";

import { useEffect, useState } from "react";

/** 尺寸行文案：提交口径（比例 / 百万像素）叠上封面实测像素。实测读不到时原样
 *  回落；两段都有用「 · 」连 —— 实际像素是作者最关心的读数，放最后补足。 */
export function sizeLabelOf(sizeText: string | null, natural: NaturalSize | null): string | null {
  if (natural === null) {
    return sizeText;
  }
  const pixels = `${natural.width}×${natural.height}`;
  return sizeText === null ? pixels : `${sizeText} · ${pixels}`;
}

/** 卡片尺寸行的现成读数：提交口径 + 实际宽高一步到位。
 *
 * `known` 是给**权威读数**留的口子：产物行本来就落 `width` / `height`（执行收口时
 * 写库），有值时探针一次都不发（传 null 地址 ⇒ 直接空转）；老行 / 没记尺寸的任务
 * 才退回解码实测。 */
export function useSizeLabel(
  sizeText: string | null,
  src: string | null | undefined,
  known?: NaturalSize | null,
): string | null {
  /* hook 每轮都要调：有权威读数时给探针传 null 地址 ⇒ 它自己空转，一次解码都不发。 */
  const probed = useNaturalSize(
    known === undefined || known === null ? src : null,
    typeof src === "string" && isVideo(src),
  );
  return sizeLabelOf(sizeText, known ?? probed);
}

function readingSizeForSrc(
  reading: { size: NaturalSize | null; src: string } | null,
  src: string | null | undefined,
): NaturalSize | null {
  if (reading === null || src === null || src === undefined || reading.src !== src) {
    return null;
  }
  return reading.size;
}

/** 读一个媒体 URL 的实测宽高；读不到（加载失败 / 视频无画面流）保持 null。
 *  尺寸读数一律经 `readNaturalSize` 出口（0 / NaN / 负值压成 null 的语义在那边）。 */
export function useNaturalSize(src: string | null | undefined, video: boolean): NaturalSize | null {
  const [reading, setReading] = useState<{ size: NaturalSize | null; src: string } | null>(null);
  const size = readingSizeForSrc(reading, src);
  useEffect(() => {
    if (src === null || src === undefined || src === "") {
      return;
    }
    if (video) {
      const el = document.createElement("video");
      el.preload = "metadata";
      el.muted = true;
      const read = () => {
        setReading({ size: readNaturalSize(el), src });
      };
      const fail = () => {
        setReading({ size: null, src });
      };
      el.addEventListener("loadedmetadata", read, { once: true });
      el.addEventListener("error", fail, { once: true });
      el.src = src;
      return () => {
        el.removeEventListener("loadedmetadata", read);
        el.removeEventListener("error", fail);
        el.removeAttribute("src");
      };
    }
    const img = new Image();
    const read = () => {
      setReading({ size: readNaturalSize(img), src });
    };
    img.addEventListener("load", read, { once: true });
    img.addEventListener("error", read, { once: true });
    img.src = src;
    return () => {
      img.removeEventListener("load", read);
      img.removeEventListener("error", read);
      img.removeAttribute("src");
    };
  }, [src, video]);
  return size;
}
