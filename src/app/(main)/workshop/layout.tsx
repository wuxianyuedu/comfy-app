import type { Metadata } from "next";
import type { ReactNode } from "react";

/**
 * `/workshop` 的 server 壳：只声明本页标题并透传 children。
 * 页面本体是 `"use client"`（工坊状态与画布交互），metadata 只能在这一层给；
 * 品牌由根布局的 `title.template` 统一补成「工坊 · Comfy-APP」。
 */
export const metadata: Metadata = { title: "工坊" };

export default function WorkshopLayout({ children }: { children: ReactNode }): ReactNode {
  return children;
}
