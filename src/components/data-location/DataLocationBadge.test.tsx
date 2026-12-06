import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";

import {
  DATA_LOCATION_CATEGORIES,
  DATA_LOCATIONS,
  isDataLocationCategory,
  isDataLocationId,
  type DataLocationCategory,
  type DataLocationId,
} from "~/lib/data-location/data-locations";

import { TooltipProvider } from "../ui/tooltip";
import { DataLocationBadge } from "./DataLocationBadge";
import { DataLocationOverview } from "./DataLocationOverview";

/* 本文件里**没有** `useRuntimeFormat` 的桩了（ISSUE #5472 / 规范 17 §17.3.1）：
 * 徽标与总表都是展示件、不持有 IO，形态一律经 `format` prop 传进来。要形态的那一跳
 * （`useRuntimeFormat()`）在宿主容器 `app/(main)/settings/components/DataLocationSection`
 * 里，那一格由它自己的用例盖（`DataLocationSection.test.tsx`）。
 * 这也正是这些视图在模型标签 / 工作流库 / 尺寸预设里的真实处境：**不挂 tRPC Provider
 * 也要能画**（#5452 的 CI 现场就是没这条性质时整片抛
 * `useTRPC() can only be used inside of a <TRPCProvider>`）。 */

afterEach(cleanup);

/** `Hint` 的浮层要 `TooltipProvider`（应用里挂在根布局 `app/layout` 上）。 */
const wrap = (ui: ReactNode) => <TooltipProvider delay={0}>{ui}</TooltipProvider>;

/**
 * 「数据存放位置」徽标与总表（ISSUE #3625）。
 *
 * 这里钉的是**会静默失效**的那条：图标键取不到时 `~/components/ui/icon` 返回
 * `null` —— 徽标照样渲染，只是**没有图标**。没有用例时这一格永远绿，用户看到的
 * 却是「该有图标的地方空着」。所以逐个类别都断言「真的画出了 svg」。
 *
 * 悬停说明那两条（ISSUE #3672）钉的是另一件事：**说明走 Tooltip 而不是原生
 * `title=`** —— 原生 tooltip 由浏览器画，样式与主题都不归设计 token 管
 * （暗色下是一块白底气泡、长文案单行铺开）。判据是「`title` 属性没有了 +
 * 悬停后文案真的落在 `[data-slot=tooltip-content]` 里」。
 */

/** 每一类存放位置各取一份登记项（同一类别可能有多份，取第一份即可）。 */
function sampleIdOf(category: DataLocationCategory): DataLocationId {
  const found = Object.keys(DATA_LOCATIONS)
    .filter(isDataLocationId)
    .find((id) => DATA_LOCATIONS[id].category === category);
  expect(found, `${category} 没有登记项`).toBeDefined();
  return found ?? "app-database";
}

describe("DataLocationBadge", () => {
  it("每一类存放位置都画得出图标（图标键取不到时 Icon 会静默返回 null）", () => {
    for (const category of Object.keys(DATA_LOCATION_CATEGORIES).filter(isDataLocationCategory)) {
      const { container, unmount } = render(<DataLocationBadge id={sampleIdOf(category)} />);
      expect(container.querySelector("svg"), `${category} 这一类没画出图标`).not.toBeNull();
      unmount();
    }
  });

  it("徽标上写的是**存放位置类别**，不是数据种类名", () => {
    render(<DataLocationBadge id="model-adapter" />);
    expect(screen.getByText("数据库")).toBeTruthy();
  });

  it("悬浮说明只说落点（ISSUE #3724：种类名 / 类别名 / 迁移话术都不再重复）", async () => {
    const user = userEvent.setup();
    render(wrap(<DataLocationBadge id="model-adapter" />));
    const badge = screen.getByText("数据库");
    /* 原生 `title=` 撤干净：它不由主题控制（ISSUE #3672 的现场就是暗色下一块白底气泡）。 */
    expect(badge).not.toHaveAttribute("title");
    await user.hover(badge);
    /* 浮层走 portal 挂在 body 上；等的是「浮层出现」这个 DOM 状态，
     * 按 §11.14.3 的口径用 jest-dom 匹配器认等待条件（本例只许 waitFor，
     * 不可换成 expect.poll —— poll 的 matcher 与 jest-dom 类型不兼容）。 */
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeInTheDocument();
    });
    const popup = document.querySelector('[data-slot="tooltip-content"]');
    expect(popup?.textContent).toContain("remoteModel");
    expect(popup?.textContent).not.toContain("迁移");
    expect(popup?.textContent).not.toContain("模型适配");
  });

  it("徽标可键盘聚焦，并可用焦点唤出气泡（#5967）", async () => {
    render(wrap(<DataLocationBadge id="model-adapter" />));
    const badge = screen.getByText("数据库");
    expect(badge).toHaveAttribute("tabindex", "0");
    expect(badge.className).toContain("focus-visible:ring-3");
    badge.focus();
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeInTheDocument();
    });
  });

  it("悬停时同色系加深（ISSUE #3724：不再只剩描边）", () => {
    const { container } = render(<DataLocationBadge id="model-adapter" />);
    const badge =
      container.querySelector('[data-slot="tooltip-trigger"]') ?? container.firstElementChild;
    expect(badge?.className).toContain("hover:bg-primary-500/20");
  });

  it("徽标不再带「存放位置」引导字（ISSUE #3625 reopen：说明走悬浮气泡，界面不留额外描述）", () => {
    const { container } = render(wrap(<DataLocationBadge id="model-adapter" />));
    expect(container.textContent).not.toContain("存放位置");
    /* 类别名（「数据库」）仍在：它是徽标自己的语义，不是引导语。 */
    expect(container.textContent).toContain("数据库");
  });
});

describe("DataLocationOverview", () => {
  it("每一类数据都有一节，节里列着它的落点与迁移办法", () => {
    render(<DataLocationOverview />);
    for (const entry of Object.values(DATA_LOCATIONS)) {
      expect(
        screen.getAllByText(entry.kindLabel).length,
        `${entry.kindLabel} 这一节没渲染`,
      ).toBeGreaterThan(0);
      expect(screen.getAllByText(entry.target).length, `${entry.target} 没渲染`).toBeGreaterThan(0);
    }
  });

  it("数据类别标题是 h3（h1→h2→h3 不跳级，#6198 修 axe heading-order）", () => {
    render(<DataLocationOverview />);
    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings.length).toBeGreaterThan(0);
    expect(screen.queryAllByRole("heading", { level: 4 })).toHaveLength(0);
  });

  it("迁移正文升到与落点同档的 12px，只把「迁移：」做成微标签（#5967）", () => {
    render(<DataLocationOverview />);
    const labels = screen.getAllByText("迁移：");
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      expect(label.className).toContain("text-2xs");
      expect(label.parentElement?.className).toContain("text-xs");
    }
  });

  it("每一行都带着那枚「存放位置」徽标", () => {
    const { container } = render(wrap(<DataLocationOverview />));
    /* 徽标 = `Hint` 接管后的 trigger（`data-slot="tooltip-trigger"`；`Hint` 的
     * 副作用之一就是把子元素的 `data-slot` 改成它，见 `ui/hint` 头注）。 */
    expect(container.querySelectorAll('[data-slot="tooltip-trigger"]').length).toBe(
      Object.keys(DATA_LOCATIONS).length,
    );
  });

  it("分发形态（standalone）下总表里没有项目代码库那一类（ISSUE #5450）", () => {
    /* 形态由调用方传（ISSUE #5472 / §17.3.1）：总表是展示件、自己不取数，
     * 所以这里直接把形态给进去 —— 取数那一跳在宿主容器里。 */
    const { container } = render(wrap(<DataLocationOverview format="standalone" />));
    expect(container.textContent).not.toContain(DATA_LOCATION_CATEGORIES["repo-file"].label);
    for (const id of Object.keys(DATA_LOCATIONS).filter(isDataLocationId)) {
      if (DATA_LOCATIONS[id].category !== "repo-file") {
        continue;
      }
      expect(screen.queryByText(DATA_LOCATIONS[id].target), `${id} 落在了总表里`).toBeNull();
    }
  });
});

describe("DataLocationBadge 的运行形态（ISSUE #5450）", () => {
  it("分发形态下不画「项目代码库」那枚徽标 —— 用户手上那份包里没有代码库", () => {
    const { container } = render(
      <DataLocationBadge format="standalone" id="size-presets-project" />,
    );
    expect(container.firstElementChild).toBeNull();
    expect(screen.queryByText(DATA_LOCATION_CATEGORIES["repo-file"].label)).toBeNull();
  });

  it("检出形态下照常画（`pnpm dev` 里 src/ 就在盘上）", () => {
    render(<DataLocationBadge format="dev-checkout" id="size-presets-project" />);
    expect(screen.getByText(DATA_LOCATION_CATEGORIES["repo-file"].label)).toBeTruthy();
  });

  it("调用方不问形态（不传 format）时照常画 —— 散在各视图里的徽标走这条", () => {
    render(<DataLocationBadge id="mode-contract-project" />);
    expect(screen.getByText(DATA_LOCATION_CATEGORIES["repo-file"].label)).toBeTruthy();
  });

  it("与形态无关的落点在两种形态下都在", () => {
    for (const format of ["dev-checkout", "standalone"] as const) {
      const { unmount } = render(<DataLocationBadge format={format} id="app-database" />);
      expect(screen.getByText(DATA_LOCATION_CATEGORIES.database.label)).toBeTruthy();
      unmount();
    }
  });
});

describe("DataLocationBadge 不持有 IO（ISSUE #5452 的回归判据）", () => {
  /* 徽标嵌在模型标签 / 模型适配 / 工作流库 / 模式契约 / 尺寸预设这些视图里，那些用例
   * **不挂 `TRPCProvider`**。上一版在这里同步调 `useTRPC()`，五份用例全挂在
   * `useTRPC() can only be used inside of a <TRPCProvider>` 上（GA pr-gate 的
   * `test-gates` 红了 50 条）。这条用例就钉「没有 Provider 也能画」——
   * 它红的方式是**抛错**，不是断言不符。 */
  it("没有 TRPCProvider 也能渲染（提示级徽标不该要求整页挂 Provider）", () => {
    expect(() => render(<DataLocationBadge id="model-adapter" />)).not.toThrow();
    expect(screen.getByText(DATA_LOCATION_CATEGORIES.database.label)).toBeTruthy();
  });
});
