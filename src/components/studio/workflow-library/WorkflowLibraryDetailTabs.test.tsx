//
// 详情面板页签走 `ui/tabs` 基元的契约（ISSUE #672 / 规范 16 §16.2.4.6 第一档）。
// 此前自绘 `TabButton` 缺 role="tablist" / aria-selected / aria-controls 与键盘
// 导航；换成基元后这些语义由 base-ui 给，本文件钉住「接通了且没退回自绘」。

import { readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import {
  DEFAULT_DETAIL_TAB,
  DETAIL_TABS,
  hasReferenceSlots,
  visibleDetailTabs,
} from "./workflow-library-detail-config";

afterEach(cleanup);

const ROOT = path.resolve(__dirname);
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

/** 视图里那段页签栏的最小复刻（配置与类名逐字取自 WorkflowLibraryDetailView）。 */
const TabHarness = ({ onValueChange }: { onValueChange?: () => void }) => {
  return (
    <Tabs
      className="min-h-0 flex-1 gap-0"
      onValueChange={() => onValueChange?.()}
      value={DEFAULT_DETAIL_TAB}
    >
      <TabsList
        className="border-border-subtle line-tab-list w-full justify-start gap-1 rounded-none border-b px-4"
        variant="line"
      >
        {DETAIL_TABS.map((tab) => (
          <TabsTrigger
            className="detail-tab-trigger line-tab-trigger-on-rule flex-none rounded-none px-3 py-2.5 text-xs font-medium"
            key={tab.key}
            value={tab.key}
          >
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {DETAIL_TABS.map((tab) => (
        <TabsContent key={tab.key} value={tab.key}>
          面板：{tab.label}
        </TabsContent>
      ))}
    </Tabs>
  );
};

describe("详情面板页签走 ui/tabs", () => {
  it("全部页签都渲染成 role=tab，标签沿用 DETAIL_TABS", () => {
    render(<TabHarness />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(DETAIL_TABS.map((tab) => tab.label));
  });

  it("同一时刻只挂载当前页签的面板", () => {
    render(<TabHarness />);
    expect(screen.getByText("面板：编辑对外参数")).toBeInTheDocument();
    expect(screen.queryByText("面板：IO 预览")).toBeNull();
    expect(screen.queryByText("面板：源文件")).toBeNull();
  });

  it("默认页签是编辑对外参数（#5345：原默认「工坊封装」已删）", () => {
    /* 数组第一项即默认页签，判据钉在表首。原默认取最轻的工坊封装
     * （纯文字清单不牵画布引擎）；#5345 起该页签删除——流程测试走「测试模型」
     * 统一入口、必填 / 可选并入编辑对外参数卡片头——默认页签随之改为
     * 编辑对外参数（画布引擎懒分块，首次打开付一次下载）。 */
    expect(DEFAULT_DETAIL_TAB).toBe("canvas");
    expect(DETAIL_TABS[0]).toEqual({ key: "canvas", label: "编辑对外参数" });
    expect(DETAIL_TABS.map((tab) => tab.key)).not.toContain("params");
  });

  it("点击别的页签会把选中态交给基元（onValueChange 被调用）", () => {
    const onValueChange = vi.fn();
    render(<TabHarness onValueChange={onValueChange} />);
    /* 默认页签是「编辑对外参数」，所以这里点**别的**页签才产生一次切换。 */
    fireEvent.click(screen.getByRole("tab", { name: "IO 预览" }));
    expect(onValueChange).toHaveBeenCalled();
  });

  it("视图里不再有自绘页签按钮，页签栏走基元", () => {
    const view = read("WorkflowLibraryDetailView.tsx");
    expect(view).toMatch(/from "~\/components\/ui\/tabs"/);
    expect(view).toMatch(/<TabsList/);
    expect(view).toMatch(/<TabsTrigger/);
    expect(view).not.toMatch(/<TabButton/);
  });

  it("TabButton 已从 DetailControls 删除（不留平行实现）", () => {
    expect(read("sections/DetailControls.tsx")).not.toMatch(/export function TabButton/);
  });

  it("选中指示条的颜色只有一个出口（token 渐变，不写死调色板）", () => {
    const css = readFileSync(path.resolve(ROOT, "../../../app/globals.css"), "utf8");
    const block = /\.detail-tab-trigger::after \{[\s\S]*?\}/.exec(css);
    expect(block).not.toBeNull();
    expect(block?.[0]).toMatch(/var\(--color-primary\)/);
    expect(block?.[0]).toMatch(/var\(--color-accent\)/);
  });

  it("指示条压在页签条底线上，不溢出进滚动内容（选中态不与下方行重叠）", () => {
    /* 几何走四处共用的作者层出口（层序在 utilities 之后，才压得住基元组变体）：
     * `.line-tab-list { height: auto }` —— 视图的 `h-auto` 类被基元 `group-data…h-8`
     * 按排序压住是死类，触发器 py-2.5 撑破 32px 条高后下划线落点比标称更深；
     * `.line-tab-trigger-on-rule::after { bottom: -4px }` —— p-0.75 的 3px + border-b 的
     * 1px 恰为条的外缘，2px 指示条正压线；基元的 -5px 会画到条外、叠在滚动内容顶部。
     * 另三处同型用法的锁见 `src/components/ui/tabs-line-geometry.test.ts`。 */
    const css = readFileSync(path.resolve(ROOT, "../../../app/globals.css"), "utf8");
    const listBlock = /\.line-tab-list \{[^}]*\}/.exec(css);
    expect(listBlock?.[0]).toMatch(/height: auto;/);
    const onRuleBlock = /\.line-tab-trigger-on-rule::after \{[^}]*\}/.exec(css);
    expect(onRuleBlock?.[0]).toMatch(/bottom: -4px;/);
    /* 视图那排页签必须挂上钩子类，否则上面的几何钉不住真实渲染。 */
    const view = read("WorkflowLibraryDetailView.tsx");
    expect(view).toMatch(/line-tab-list/);
    expect(view).toMatch(/line-tab-trigger-on-rule/);
    /* 渐变色仍只从详情自己的出口出，几何与颜色分开。 */
    expect(/\.detail-tab-trigger::after \{[^}]*\}/.exec(css)?.[0]).not.toMatch(/bottom:/);
  });
});

describe("参考图装载页签按工作流启用显隐（ISSUE #4954）", () => {
  /* 生效契约口清单的最小形状（id 即判据所需）。 */
  const withReference = [{ id: "prompt" }, { id: "reference-image" }];
  const withReference2 = [{ id: "reference-image-2" }];
  const withoutReference = [{ id: "prompt" }, { id: "seed" }];

  it("契约口里存在参考图槽位（reference-image(-n)）才算启用", () => {
    expect(hasReferenceSlots(withReference)).toBe(true);
    expect(hasReferenceSlots(withReference2)).toBe(true);
    expect(hasReferenceSlots(withoutReference)).toBe(false);
    expect(hasReferenceSlots([])).toBe(false);
  });

  it("未启用的工作流不出现「参考图装载」页签，其余页签原样（#5666 无 App Mode 选引脚）", () => {
    const keys = visibleDetailTabs(withoutReference).map((tab) => tab.key);
    expect(keys).toEqual(["canvas", "io", "use", "notes", "diff", "versions", "source"]);
    expect(keys).not.toContain("reference");
    expect(keys).not.toContain("appMode");
  });

  it("启用后「参考图装载」按原顺序出现在编辑对外参数之后", () => {
    const keys = visibleDetailTabs(withReference).map((tab) => tab.key);
    expect(keys).toEqual([
      "canvas",
      "reference",
      "io",
      "use",
      "notes",
      "diff",
      "versions",
      "source",
    ]);
  });
});
