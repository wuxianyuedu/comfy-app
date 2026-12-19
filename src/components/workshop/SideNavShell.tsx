"use client";

/**
 * `SideNavShell` — 工坊类屏左栏导航的统一外壳（ISSUE #6108）。
 *
 * 模型适配与模式契约两屏的注释互相说「同一套外壳」，但左栏一个画卡、一个不画：
 * 并排切换时底面与边界形态会跳变。同一个「左侧导航列」的形状写在一处，
 * 两屏只留各自的内容。
 */
import type { ReactNode } from "react";

export type SideNavShellProps = {
  children: ReactNode;
  /** 内容区标题行（不属于导航本身，放在列首）。 */
  heading?: ReactNode;
  /** 导航区块的可访问名（`<nav aria-label>`）。 */
  label: string;
};

export const SideNavShell = ({ children, heading, label }: SideNavShellProps) => {
  return (
    <nav
      aria-label={label}
      className="border-border-subtle bg-surface-1/60 custom-scrollbar w-56 shrink-0 overflow-y-auto rounded-xl border p-3"
    >
      {heading}
      {children}
    </nav>
  );
};
