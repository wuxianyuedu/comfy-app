"use client";

// ── 侧栏行上的「关闭页签」按钮（ISSUE #3740 引入，#4981 起折叠态也弹出）──────
// 三处同形（全局导航项 / 项目分组行 / 临时页签组）共用这一份：展开态挂在行右缘
// 居中、悬停 / 聚焦浮现；折叠成图标轨时不再隐藏（基元 menu-action 的默认行为是
// 折叠即藏，此前关页签必须先展开侧栏）—— 收成图标右侧的一枚实底小圆徽
// （#5040：此前压在图标右上角会盖住图标），#5059 再收回轨内、落进悬浮拉宽的打开态胶片。
// 关闭交互走 pointerdown（ISSUE #3789）：行级 tooltip
// 收起引发的重渲染会让 click 落到行 <li> 上关不掉页签，pointerdown 阶段目标
// 稳定是这枚按钮本身。

import { X } from "lucide-react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

/** 悬停组名：默认 `menu-item`（行自身就是普通侧栏行）。项目分组里的行要传
 *  `row` —— 那个面板嵌在外层「项目」行（也是一个 menu-item）里，Tailwind 命名
 *  组变体是「任一祖先命中」，不吃独立组名会让悬停串到别的行（ISSUE #4812）。 */
export type SidebarRowCloseGroup = "menu-item" | "row";

export const SidebarRowClose = ({
  className,
  group = "menu-item",
  label,
  onClose,
}: {
  className?: string;
  group?: SidebarRowCloseGroup | undefined;
  label: string;
  onClose: () => void;
}) => {
  /* 悬停组类名必须写字面量（Tailwind 按字面扫描，动态拼串不会被编译进去）。
   *
   * **只认本行**（ISSUE #6753）：`group-hover/menu-item` 是行级组，指针落在行上才成立。
   * 曾经还挂过一条**列级** `group-hover/menu-column:opacity-100`（ISSUE #6282 的修法），
   * 它表达的是「指针在这一列里」⇒ 悬停任意一行会让**整列**每行的 ✕ 一起亮，用户看到
   * 两三个 ✕ 同时出现。撤掉它之后「指针从行移向 ✕」那一段靠两件事撑住：
   *   ① ✕ 落在行右缘外（`translate-x-full`），但仍是本行 `li` 的**后代** ⇒ 指针在 ✕ 上时
   *      祖先 `:hover` 成立，行级组不会断；
   *   ② ✕ 自己的 `hover:opacity-100` 兜底（`opacity-0` 不影响命中测试，`pointer-events`
   *      一直开着），即使将来 ✕ 被挪出行、或那一档改成 portal，指针落在它上面也不会
   *      「刚亮就被自己关掉」。
   * 层级那一半（轨右缘热区 `z-0` < ✕ `z-base`）由 `ui/sidebar` 负责，所以指针落在 ✕
   * 命中区里命中的是 ✕ 本身，不会被热区抢走（#6282 ③，见 `tests/sidebar-icon-rail-close-reachability.test.tsx`）。
   * **不能**为了「不断悬停」把列级组加回来 —— 那正是 #6753 的现场。 */
  const hover =
    group === "row"
      ? "group-hover/row:opacity-100 group-focus-within/row:opacity-100 hover:opacity-100"
      : "group-hover/menu-item:opacity-100 group-focus-within/menu-item:opacity-100 hover:opacity-100";
  return (
    <Button
      aria-label={`关闭 ${label} 页签`}
      className={cn(
        "absolute top-1/2 right-2 -translate-y-1/2",
        "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        "opacity-0 transition-opacity",
        hover,
        "focus-visible:opacity-100",
        /* 折叠态（图标轨）：关闭按钮垂直居中、贴着底片右缘（#5059）——底片悬浮时
         * **只向右**长 8px（左缘不动，不挡左侧「当前打开页签」指示条）。
         * #5566：折叠档的底不铺满按钮了（见 `OPEN_TAB_GLYPH_CLASS`），它是居中的那一枚
         * 方形、悬停再向右长 8px。方形与按钮同宽 ⇒ 拉宽后的右缘正好是按钮右缘，所以取
         * `right-0`＋`translate-x-full`（跟着关闭钮自己那 -50% 的居中位移走），不再用
         * 写死的负偏移去猜底有多宽；按钮宽与胶片尺寸任一改动都不会让它落空。 */
        "group-data-[collapsible=icon]:top-1/2 group-data-[collapsible=icon]:right-0",
        "group-data-[collapsible=icon]:translate-x-full",
        "group-data-[collapsible=icon]:-translate-y-1/2",
        /* #5059：折叠态先让底片拉宽（150ms），关闭按钮再淡入（延迟 100ms），
         * 视觉上是「底片展开出一块位置，然后关闭按钮落进去」。 */
        "group-data-[collapsible=icon]:delay-100",
        "group-data-[collapsible=icon]:rounded-full",
        "group-data-[collapsible=icon]:bg-sidebar group-data-[collapsible=icon]:text-sidebar-foreground",
        "group-data-[collapsible=icon]:ring-1 group-data-[collapsible=icon]:ring-sidebar-border",
        /* 局部叠层取刻度表下限（§16.2.5：z-base，不写裸数字）。 */
        "z-base",
        className,
      )}
      data-sidebar="menu-action"
      onPointerDown={(event) => {
        event.stopPropagation();
        onClose();
      }}
      size="icon-xs"
      type="button"
      variant="ghost"
    >
      <X data-icon="inline-start" size={12} />
    </Button>
  );
};
