/**
 * line 变体页签条的几何出口契约（四处同型用法共用）。
 *
 * 症状：页签选中下划线画到页签条之外，下方滚动区一滚，行就从彩色下划线下面穿过
 * （重叠）。成因两条都在基元侧——视图写的 `h-auto` 排在组变体 `group-data-horizontal/tabs:h-8`
 * 之前是死类（条被钉死 32px，`pb-2.5` 的触发器撑破它），指示条又按 `after:bottom-[-5px]`
 * 画到条外。修法是作者层（`@layer components`，声明晚于 utilities）给一处共用出口，
 * 本文件锁的就是「出口在 + 四处都挂上了钩子」。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../..");
const read = (relative: string) => readFileSync(path.join(SRC, relative), "utf8");
const css = read("app/globals.css");

/** 从源码里抠出某个 JSX 元素自己的 className（避开同文件其它元素的类名）。 */
function classNamesOf(source: string, tag: string): Array<string> {
  const pattern = new RegExp(`<${tag}[\\s\\S]{0,260}?className="([^"]*)"`, "g");
  return [...source.matchAll(pattern)].map((match) => match[1] ?? "");
}

describe("line 变体页签条的几何出口", () => {
  it("作者层三条都在：条高自适应 + 两档指示条落点", () => {
    expect(/\.line-tab-list \{[^}]*\}/.exec(css)?.[0]).toMatch(/height: auto;/);
    /* 带 border-b 的用法：p-0.75(3px) + border(1px) = 4px 外缘，指示条压线。 */
    expect(/\.line-tab-trigger-on-rule::after \{[^}]*\}/.exec(css)?.[0]).toMatch(/bottom: -4px;/);
    /* 不带 border 的用法：外缘就是 3px padding。 */
    expect(/\.line-tab-trigger-flush::after \{[^}]*\}/.exec(css)?.[0]).toMatch(/bottom: -3px;/);
  });

  const consumers = [
    { file: "components/studio/library/ResourceLibrary.tsx", hook: "line-tab-trigger-flush" },
    {
      file: "components/studio/project-canvas/HistoryPanelParts.tsx",
      hook: "line-tab-trigger-on-rule",
    },
    {
      file: "components/studio/project-canvas/MaterialLibraryPanel.tsx",
      hook: "line-tab-trigger-on-rule",
    },
    {
      file: "components/studio/workflow-library/WorkflowLibraryDetailView.tsx",
      hook: "line-tab-trigger-on-rule",
    },
  ] as const;

  for (const { file, hook } of consumers) {
    it(`${file} 挂上钩子类，触发器不再留死类 h-auto`, () => {
      const source = read(file);
      const lists = classNamesOf(source, "TabsList");
      expect(lists.length).toBeGreaterThan(0);
      expect(lists.some((value) => value.includes("line-tab-list"))).toBe(true);
      const triggers = classNamesOf(source, "TabsTrigger");
      expect(triggers.length).toBeGreaterThan(0);
      expect(triggers.some((value) => value.includes(hook))).toBe(true);
      expect(triggers.some((value) => /\bh-auto\b/.test(value))).toBe(false);
    });
  }
});
