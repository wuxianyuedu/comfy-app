import type { Metadata } from "next";
import type { ReactNode } from "react";

/**
 * `/workspace` 的 server 壳：只声明本页标题并透传 children。
 * 页面本体是 `"use client"`（应用外壳与工作台状态都在客户端），metadata 只能
 * 在这一层给；品牌由根布局的 `title.template` 统一补成「工作台 · Comfy-APP」。
 * （`/` 是 `workspace/page.tsx` 的 re-export，不经过本 layout，标题仍是根默认。）
 */
export const metadata: Metadata = { title: "工作台" };

export default function WorkspaceLayout({ children }: { children: ReactNode }): ReactNode {
  return children;
}
