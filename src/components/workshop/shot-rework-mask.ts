"use client";

import { clamp } from "~/lib/clamp";
import { readNaturalSize } from "~/lib/media/natural-size";
import { maskPixelRect, type ShotReworkRegion } from "~/lib/workshop/shot-rework";

/** 把归一区域画成黑白蒙版 PNG（白色为要重绘的区域，其余为黑色）。 */
function paintMask(width: number, height: number, region: ShotReworkRegion): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    throw new Error("浏览器不支持 Canvas，无法生成蒙版图");
  }
  /* 黑白是蒙版通道值（0 / 255），由 ComfyUI Inpaint 消费，不是界面表面色。 */
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, width, height);
  const rect = maskPixelRect(region, width, height);
  ctx.fillStyle = "white";
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  return canvas.toDataURL("image/png");
}

/** 读源图自然尺寸后生成蒙版；源图跨域 / 读不到尺寸时按 1024×1024 兜底。 */
export async function buildMaskPngDataUrl(
  sourceUrl: string,
  region: ShotReworkRegion,
): Promise<string> {
  const natural = await new Promise<{ height: number; width: number } | null>((resolve) => {
    const image = new Image();
    image.onload = () => {
      resolve(readNaturalSize(image));
    };
    image.onerror = () => {
      resolve(null);
    };
    image.src = sourceUrl;
  });
  const size = natural ?? { height: 1024, width: 1024 };
  const scale = clamp(2048 / Math.max(size.width, size.height), 0, 1);
  return paintMask(
    Math.max(1, Math.round(size.width * scale)),
    Math.max(1, Math.round(size.height * scale)),
    region,
  );
}
