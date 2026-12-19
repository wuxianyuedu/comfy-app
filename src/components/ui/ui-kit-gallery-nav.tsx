"use client";

import { UI_KIT_CATEGORIES, type UiKitCategoryId } from "~/components/ui/ui-kit-gallery-categories";
import { cn } from "~/lib/utils";

/**
 * UI 控件总览的左侧大类导航（ISSUE #4125 / #5946）—— 项多了以后一屏上下滚很难找，
 * 这一列把八个分区一次列全，点一下锚点跳到对应分区。
 *
 * 清单读 ui-kit-gallery-categories（与各分区 id 同一出处，改名不会点空）。
 * 锚点仍是 `<a href="#id">`（保留深链语义），点击交给页面里的
 * `useSectionScrollSpy` 滚到注册节点；滚动位置由观察器回报，当前分区加
 * `aria-current="location"` 与设置页目录同款的 `u-selection` 选中态。
 * sticky 只在这一列上 —— 右侧分区照常随页面滚，左侧清单始终在视野里。
 */
export const UiKitCategoryNav = ({
  activeId,
  onSelect,
}: {
  activeId: UiKitCategoryId;
  onSelect: (id: UiKitCategoryId) => void;
}) => {
  return (
    <nav aria-label="控件分类" className="shrink-0">
      <p className="text-ink-faint text-2xs mb-2 px-2 font-semibold tracking-wider uppercase">
        控件分类
      </p>
      <ul className="flex flex-col gap-0.5">
        {UI_KIT_CATEGORIES.map((category) => {
          const active = category.id === activeId;
          return (
            <li key={category.id}>
              <a
                aria-current={active ? "location" : undefined}
                className={cn(
                  "block rounded-md px-2 py-1.5 text-xs transition-colors",
                  active
                    ? "u-selection text-ink hover:bg-subtle"
                    : "text-ink-muted hover:bg-subtle hover:text-ink",
                )}
                href={`#${category.id}`}
                onClick={(event) => {
                  event.preventDefault();
                  onSelect(category.id);
                }}
              >
                {category.title}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};
