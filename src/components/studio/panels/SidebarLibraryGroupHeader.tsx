"use client";

/* ── 侧栏「素材库」分组的组头行 ──────────────────────────────────────
 * 八个沉淀型库（资产 / 参考素材 / 角色 / 风格 / 脸 / 服饰 / 装饰 / 特效）在侧栏里
 * 收进一个分类，组头就是这一族的**唯一开关**：点整行展开 / 收起，状态记本机
 * （`useSidebarLibraryGroupStore`）。
 *
 * 与底部「项目」分组同形但**不是一个东西**：那一组的头行同时是 `works` 视图的导航
 * 项（两个点击点：标签位开视图、chevron 管折叠），而「素材库」不是一张屏 —— 它没有
 * 对应的视图，所以整行只有一个动作，用 `aria-expanded` 的 Disclosure 形态即可，
 * 不必拆两个按钮。
 *
 * 图标档（`collapsible=icon`）：chevron 换成组图标（`Library`）占同一格 32px，
 * 文字落 `sr-only` —— 折叠控制在窄轨上仍然点得到，与「项目」分组在窄轨上撤掉
 * 折叠钮的做法不同（那一组撤是因为 48px 方块里要塞下「打开视图 + 折叠」两个动作，
 * 这里只有一个动作，塞得下）。 */
import { ChevronRight } from "lucide-react";

import { SidebarMenuButton, SidebarMenuItem } from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";

import { SIDEBAR_LIBRARY_GROUP } from "./NavItems";

export const SidebarLibraryGroupHeader = ({
  open,
  onToggle,
}: {
  onToggle: () => void;
  /** 分组当前是否展开（判据来自持久化 store，不在这里另存一份）。 */
  open: boolean;
}) => {
  return (
    <SidebarMenuItem data-slot="library-group-header">
      <SidebarMenuButton
        aria-expanded={open}
        /* 组头读起来是「分区标题 + 开关」，不是又一个入口：字号小一档、弱化色，
           与组内那八行的常规导航行拉开一档（同 `configure` 组弱化的用色口径）。 */
        className={cn(
          "text-ink-soft hover:text-ink",
          "text-2xs font-medium tracking-wide group-data-[collapsible=icon]:text-2xs",
        )}
        onClick={onToggle}
        size="sm"
        tooltip={SIDEBAR_LIBRARY_GROUP.label}
      >
        {/* 展开态：chevron 在前（Disclosure 的通行位置）；图标档换成组图标占同一格
            32px —— 窄轨上只剩一个箭头会认不出这是哪一族。 */}
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 transition-transform group-data-[collapsible=icon]:hidden",
            open && "rotate-90",
          )}
        />
        <span className="hidden shrink-0 group-data-[collapsible=icon]:inline-flex">
          {SIDEBAR_LIBRARY_GROUP.icon}
        </span>
        <span className="group-data-[collapsible=icon]:sr-only">{SIDEBAR_LIBRARY_GROUP.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
};
