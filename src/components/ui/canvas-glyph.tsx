"use client";

/**
 * `CanvasGlyph` — 「画布」图标的唯一出处（#6102）。
 *
 * 此前同一枚图标在导航注册表 / 应用外壳 / 项目分区栏 / 项目卡片 / 空态里
 * 各手写一份 `<svg>`，尺寸与线宽各写一遍（16/22 + 1.8/2）。这里收成一份
 * lucide `PanelsTopLeft`：尺寸只收 16 / 20 / 24 三档，线宽固定 2（lucide 默认）。
 */
import { PanelsTopLeft } from "lucide-react";

export type CanvasGlyphSize = 16 | 20 | 24;

export const CanvasGlyph = ({
  className,
  size = 20,
}: {
  className?: string;
  size?: CanvasGlyphSize;
}) => {
  return <PanelsTopLeft aria-hidden className={className} size={size} strokeWidth={2} />;
};
