// 「画布」图标单一出处 + 图标体系档位回归（#6102）：
// 五处手写 <svg> 收成 `ui/canvas-glyph` 后，这几份视图里不再允许出现手写 svg；
// 线宽 1.8 与「字符当图标」也一并钉住，避免下一次从别处漂回来。
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

/** `src/components` 下全部非测试 .tsx（图标漂移的扫描面）。 */
function componentFiles(dir = path.join(ROOT, "src/components")): Array<string> {
  const out: Array<string> = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...componentFiles(full));
    } else if (entry.name.endsWith(".tsx") && !/\.(?:test|stories)\.tsx$/u.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("画布图标单一出处（#6102）", () => {
  it("导航 / 外壳 / 分区栏 / 项目列表都不再手写 <svg>，统一引用 CanvasGlyph", () => {
    /* 每一项是一**族**文件：拆件之后（#6444）同一处界面可能分居两份，判据问的是
     * 「这几处界面有没有手写 svg、有没有引用共享 CanvasGlyph」，不问它住哪个文件。 */
    for (const family of [
      ["src/components/studio/panels/NavItems.tsx"],
      [
        "src/components/studio/shell/AppShell.tsx",
        "src/components/studio/shell/AppShellSidebarProjects.tsx",
      ],
      ["src/components/studio/project-workspace/ProjectSectionRail.tsx"],
      ["src/components/studio/shell/WorksGallery.tsx"],
    ]) {
      const label = family.join(" + ");
      const source = family.map((rel) => read(rel)).join("\n");
      expect(source, `${label} 仍含手写 <svg>`).not.toContain("<svg");
      expect(source, `${label} 未引用共享 CanvasGlyph`).toContain("CanvasGlyph");
    }
  });

  it("共享件只有一份：CanvasGlyph 用 lucide 的 PanelsTopLeft，尺寸限 16 / 20 / 24", () => {
    const source = read("src/components/ui/canvas-glyph.tsx");
    expect(source).toContain("PanelsTopLeft");
    expect(source).toContain("16 | 20 | 24");
  });

  it("全仓不再有 strokeWidth={1.8}（线宽只留 lucide 默认一档）", () => {
    const offenders = componentFiles()
      .filter((file) => read(path.relative(ROOT, file)).includes("strokeWidth={1.8}"))
      .map((file) => path.relative(ROOT, file));
    expect(offenders).toEqual([]);
  });

  it("不再把 ⚙ / ✕ 字符单独当图标（整行只有一个字符的 JSX 文本）", () => {
    const offenders: Array<string> = [];
    for (const file of componentFiles()) {
      const rel = path.relative(ROOT, file);
      for (const [index, line] of read(rel).split("\n").entries()) {
        if (/^\s*[⚙✕]\s*$/u.test(line)) {
          offenders.push(`${rel}:${String(index + 1)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
