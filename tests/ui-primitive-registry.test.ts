/**
 * `ui/` 基元登记与现场的双向对账（规范 16 §16.1 / §16.7）。
 *
 * 登记表 `scripts/gates/.ui-primitive-registry.json` 有两条用处：① 说清 `ui/` 里
 * 哪些是 shadcn 原件、哪些是本项目自写的基元 / 钩子 / 总览页组件；② 给
 * `check-code-duplication.cjs --candidates` 当判定输入 —— shadcn 原件之间的天然相似
 * 不算重复债，候选清单按 `shadcn` 列把它们排除。
 *
 * 判据是**双向**的：磁盘上 `src/components/ui/*.ts(x)`（不含 `.test` / `.stories`）
 * 必须逐份落在两列之一，且两列里不许有磁盘上不存在的名字（登记过期 = 排除规则
 * 静默失效；漏登记 = ui/ 里悄悄多出一份没人认领的文件）。
 */
// 本用例运行期用 readdir 遍历下列仓库子树做全树断言（不是 import）——显式登记给
// 「受影响用例」增量面（规范 13 章 §13.5.8 声明机制；判据 scripts/gates/check-affected-readdir.cjs）：
// @affected-source src/
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const UI_DIR = path.join(ROOT, "src", "components", "ui");
const REGISTRY = path.join(ROOT, "scripts", "gates", ".ui-primitive-registry.json");

type Registry = { local: Array<string>; shadcn: Array<string> };

/** 从 parsed 里取一份字符串数组（形状不对就退回空数组，由用例自己判红）。 */
function stringsOf(value: unknown): Array<string> {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function readRegistry(): Registry {
  const parsed: unknown = JSON.parse(readFileSync(REGISTRY, "utf8"));
  const record = typeof parsed === "object" && parsed !== null ? parsed : {};
  return {
    local: stringsOf(Reflect.get(record, "local")),
    shadcn: stringsOf(Reflect.get(record, "shadcn")),
  };
}

/** 磁盘上 ui/ 的基元名（去扩展名；不含用例与 story）。 */
function uiFileNames(): Array<string> {
  return readdirSync(UI_DIR)
    .filter((name) => /\.(?:tsx|ts)$/.test(name))
    .filter((name) => !/\.(?:test|stories)\./.test(name))
    .map((name) => name.replace(/\.(?:tsx|ts)$/, ""))
    .sort();
}

describe("ui/ 基元登记", () => {
  it("登记 ⇄ 磁盘双向一致（ui/ 下每个文件都在两列之一，登记里也没有幽灵项）", () => {
    const registry = readRegistry();
    const listed = [...registry.shadcn, ...registry.local].sort();
    expect(listed).toEqual(uiFileNames());
    /* 两列不许重叠：一个文件不能既是 shadcn 原件又是自写基元。 */
    const overlap = registry.shadcn.filter((name) => registry.local.includes(name));
    expect(overlap).toEqual([]);
  });

  it("两列的形状边界：shadcn 列里不混钩子 / 总览页，定制过的原件仍在 shadcn 列", () => {
    const registry = readRegistry();
    /* 钩子（`use-*`）与 UI 控件总览页（`ui-kit-gallery*`）是纯自写件，绝不可能在原件里。 */
    const wrong = registry.shadcn.filter(
      (name) => name.startsWith("use-") || name.startsWith("ui-kit-gallery"),
    );
    expect(wrong).toEqual([]);
    /* 本仓在 shadcn 官方版之上改过的那些（文件头带 `ui-customized:`）仍归原件（口径见
     * 规范 16 §16.8：它们是上游件加定制，不是自写件）。`select-menu` 是自写件（不在
     * shadcn 官方 registry 里），它带着定制标记但归 local 列 —— 所以这里判「登记里」。 */
    const registered = new Set([...registry.shadcn, ...registry.local]);
    const customized = readdirSync(UI_DIR)
      .filter((name) => /\.[tj]sx?$/.test(name))
      .filter((name) => {
        const text = readFileSync(path.join(UI_DIR, name), "utf8");
        return text
          .split("\n")
          .slice(0, 3)
          .some((line) => line.includes("ui-customized:"));
      })
      .map((name) => name.replace(/\.(?:tsx|ts)$/, ""));
    expect(customized.length).toBeGreaterThan(3);
    for (const name of customized) {
      expect(registered.has(name)).toBe(true);
    }
  });

  it("候选工具的排除面读的就是这份登记（shadcn 列非空、且含原件对两侧）", () => {
    const registry = readRegistry();
    expect(registry.shadcn.length).toBeGreaterThan(20);
    /* 那几对「天然相似」的原件必须登记在册 —— 否则排除不生效、候选清单又会被它们占位。 */
    for (const name of [
      "dropdown-menu",
      "context-menu",
      "menubar",
      "hover-card",
      "popover",
      "tooltip",
    ]) {
      expect(registry.shadcn).toContain(name);
    }
  });
});
