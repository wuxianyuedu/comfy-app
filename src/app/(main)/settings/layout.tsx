import type { Metadata } from "next";
import type { ReactNode } from "react";

/**
 * `/settings` 的 server 壳：只声明本页标题并把 children 原样透传。
 *
 * 页面本体 `page.tsx` 是 `"use client"`（读 hash、调客户端状态），不能导出
 * `metadata`；App Router 的 metadata 只能由 server 文件给，所以在这一层补。
 * 品牌由根布局的 `title.template` 统一补成「设置 · Comfy-APP」，这里不写。
 */
export const metadata: Metadata = { title: "设置" };

export default function SettingsLayout({ children }: { children: ReactNode }): ReactNode {
  return children;
}
