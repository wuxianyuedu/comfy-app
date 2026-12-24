"use client";

import { Moon, Sun } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";

import { PageHeader } from "~/components/ui/page-header";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import {
  CATEGORY_IDS,
  UI_KIT_CATEGORIES,
  type UiKitCategoryId,
} from "~/components/ui/ui-kit-gallery-categories";
import { useSectionScrollSpy } from "~/components/settings/use-section-scroll-spy";
import { ActionsSection } from "~/components/ui/ui-kit-gallery-actions";
import { DataSection } from "~/components/ui/ui-kit-gallery-data";
import { FormsSection } from "~/components/ui/ui-kit-gallery-forms";
import { NavigationSection } from "~/components/ui/ui-kit-gallery-navigation";
import { UiKitCategoryNav } from "~/components/ui/ui-kit-gallery-nav";
import { OverlaysSection } from "~/components/ui/ui-kit-gallery-overlays";
import { PrimitivesOverviewSection } from "~/components/ui/ui-kit-gallery-primitives";
import { StatusSection } from "~/components/ui/ui-kit-gallery-status";
import { TokenWall } from "~/components/ui/ui-kit-gallery-tokens";
import { DocumentFrame } from "~/components/studio/shell/ViewContainer.tsx";

/**
 * UI 控件总览（`/ui-kit`，ISSUE #3525）—— 把项目里全部可视化基元摆到同一屏。
 *
 * 目的只有一个：让「控件颜色 / 背景色错档」在明暗两态下都一眼可见。
 * 版式（ISSUE #4110 / #4125）：左侧 sticky 大类导航（八个分区锚点）+ 右侧内容列
 * （token 墙 → 「基元 UI 速览」→ 六个功能分区）。速览与明细是同一批基元的两档视图，
 * 不是重复冗余。页头标题走 srTitle（顶栏已显示屏名，可见 h1 会重复一遍）。
 * 主题开关走 `next-themes`（与设置页同一出口），切的是**应用全局**主题 ——
 * 这正是本页要的：同一屏在真实主题链路下翻面，而不是复制品。
 * 逐 prop 的形态矩阵不在这页（Storybook 的量程）；基元的取值事实以
 * `globals.css` 为准，`docs/DESIGN.md` 是从它反推的评审基准。
 *
 * 滚动容器（ISSUE #3798）：这一屏挂在两个地方 —— 工作区视图页签（外层内容列是
 * `overflow-hidden`）与独立路由 `/ui-kit`。两处都不会「由父级替它滚」，所以根节点
 * 必须是自己那根滚动条；否则基元一多就被外层裁掉，滚轮无处可滚、下半屏永远看不到。
 * #6108 起交给 `DocumentFrame`（文档型视图统一容器）：页签里外层给 `h-full`，
 * 独立路由在页面里套 `APP_VIEWPORT_HEIGHT_CLASS` —— 一份实现，两个挂载点各只负责「多高」。
 */

/** 主题开关：明暗两态一键翻面。 */
const ThemeToggle = () => {
  const { setTheme, theme } = useTheme();
  const current = theme === "light" ? "light" : "dark";
  return (
    <ToggleGroup
      aria-label="预览主题"
      multiple={false}
      onValueChange={(values) => {
        /* base-ui 的值是数组；单选组取第一项，点已选项发空数组即不动作。 */
        const next = values[0];
        if (next === "light" || next === "dark") {
          setTheme(next);
        }
      }}
      spacing={2}
      value={[current]}
      variant="outline"
    >
      <ToggleGroupItem aria-label="浅色" value="light">
        <Sun aria-hidden className="size-4" />
        浅色
      </ToggleGroupItem>
      <ToggleGroupItem aria-label="深色" value="dark">
        <Moon aria-hidden className="size-4" />
        深色
      </ToggleGroupItem>
    </ToggleGroup>
  );
};

export const UIKitGallery = () => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [activeId, setActiveId] = useState<UiKitCategoryId>(CATEGORY_IDS.tokens);
  const sectionIds = useMemo(() => UI_KIT_CATEGORIES.map((category) => category.id), []);
  const { registerSection, scrollToSection } = useSectionScrollSpy({
    containerRef: scrollRef,
    sectionIds,
    activeId,
    onActiveChange: setActiveId,
  });
  /* 文档型视图的统一容器（#6108）：宽度档与滚动锚由 `DocumentView` 给，
   * 不再自己写 `max-w-6xl` + 视口高度字面量。 */
  return (
    <DocumentFrame
      className="flex flex-col gap-6 px-6 py-6"
      scrollClassName="custom-scrollbar"
      scrollRef={scrollRef}
      width="wide"
    >
      {/* ISSUE #4125：大标题去掉 —— 顶栏（工作区页签 / 独立路由面包屑）已经在说
          「UI 控件总览」，页头再摆一个可见 h1 就是同一屏名两遍。改为 srTitle：
          h1 以 sr-only 留在 DOM（读屏跳转与屏名判据的前提），视觉上不占行。 */}
      <PageHeader
        actions={<ThemeToggle />}
        help="右上角开关切的是应用全局主题（与设置页同源、会记住选择）。逐 prop 的形态矩阵看 Storybook（pnpm storybook）。"
        srTitle="UI 控件总览"
      />
      <div className="flex gap-8">
        <aside className="hidden md:block">
          <div className="sticky top-0">
            <UiKitCategoryNav
              activeId={activeId}
              onSelect={(id) => {
                scrollToSection(id);
              }}
            />
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col gap-10">
          <div className="scroll-mt-6" ref={registerSection(CATEGORY_IDS.tokens)}>
            <TokenWall />
          </div>
          <div className="scroll-mt-6" ref={registerSection(CATEGORY_IDS.primitives)}>
            <PrimitivesOverviewSection />
          </div>
          <div className="scroll-mt-6" ref={registerSection(CATEGORY_IDS.actions)}>
            <ActionsSection />
          </div>
          <div className="scroll-mt-6" ref={registerSection(CATEGORY_IDS.forms)}>
            <FormsSection />
          </div>
          <div className="scroll-mt-6" ref={registerSection(CATEGORY_IDS.overlays)}>
            <OverlaysSection />
          </div>
          <div className="scroll-mt-6" ref={registerSection(CATEGORY_IDS.navigation)}>
            <NavigationSection />
          </div>
          <div className="scroll-mt-6" ref={registerSection(CATEGORY_IDS.status)}>
            <StatusSection />
          </div>
          <div className="scroll-mt-6" ref={registerSection(CATEGORY_IDS.data)}>
            <DataSection />
          </div>
        </div>
      </div>
    </DocumentFrame>
  );
};
