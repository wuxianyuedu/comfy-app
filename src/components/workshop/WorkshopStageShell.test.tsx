import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { stripComments } from "../../../tests/helpers/strip-comments";
import { WORKSHOP_STAGE_BODY_FAMILY } from "../../../tests/helpers/stage-body-family";
import { StageShell } from "./StageShell";

function readSource(name: string): string {
  return readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");
}

function branchUsesStageShell(code: string, branch: string): boolean {
  if (branch.includes("<StageShell")) {
    return true;
  }
  // 分支抽成 *StageView 子组件时，外壳在组件定义里（同文件），分支切片只剩组件调用。
  const viewMatch = /<(?<name>[A-Z][A-Za-z0-9]*StageView)\b/.exec(branch);
  const name = viewMatch?.groups?.["name"];
  if (!name) {
    return false;
  }
  const defAnchor = code.search(new RegExp(`(?:const|function)\\s+${name}\\b`));
  if (defAnchor < 0) {
    return false;
  }
  // 组件定义到下一个同级 stage-view/导出/文件尾之间应包含 StageShell。
  const rest = code.slice(defAnchor);
  const nextDef = rest.slice(1).search(/\n(?:const|function|export)\s+[A-Z]/);
  const defBlock = nextDef === -1 ? rest : rest.slice(0, nextDef + 1);
  return defBlock.includes("<StageShell");
}

describe("六个 stage 走同一个外壳件（ISSUE #6139）", () => {
  /* 拆件后按族读（#6444）：六段分支住视图件，判据仍要求「族里不再出现容器类名」。 */
  const code = WORKSHOP_STAGE_BODY_FAMILY.map((file) => stripComments(readSource(file))).join("\n");

  it("六个互斥 stage 分支全部渲染 `<StageShell`", () => {
    /* 按分支锚点逐段数：每个 `tab === "…"` 的 JSX 里都应有一次 `<StageShell`
     * 的用点。逐个锚点判而不是总数判 —— 总数对不上时说不清漏的是哪一段。 */
    for (const tab of ["script", "character", "storyboard", "shots", "video", "render"]) {
      /* 认的是**互斥分支**那个形态（`{tab === "…" && (`），不是宿主里按同一个
       * 值做的三元（`tab === "storyboard" ? …`）—— #6444 拆件后两者分居两份文件，
       * 按裸串找会先撞上三元那处。 */
      const anchor = code.indexOf(`{tab === "${tab}"`);
      expect(anchor, `stage ${tab} 的分支没找到`).toBeGreaterThan(-1);
      /* 分支的 JSX 到下一个 `tab ===`（或文件尾）为止 —— 从**本锚点之后**找，
       * 不是从文件里某个偏移找（#6444 拆件后按族拼文本，偏移量不再是常量）。 */
      const next = code.indexOf('{tab === "', anchor + 1);
      const end = next === -1 ? code.length : next;
      const branch = code.slice(anchor, end);
      expect(branchUsesStageShell(code, branch), `stage ${tab} 没走 StageShell`).toBe(true);
    }
  });

  it("容器类名只活在 StageShell.tsx 一处（WorkshopStageBody 不再自写容器）", () => {
    /* 这两段 JSX 字面量就是三套写法里的两套（无卡 div / 有卡 section）。它们搬进
     * StageShell 之后，宿主里再出现就是有人绕开外壳件又写了一遍。
     * 注意不能拿松散子串判 —— `StageFallback` 的骨架与剧本页内的内容卡
     * 合法地用 `rounded-2xl border p-5` 这档形状，它们不是 stage 容器。 */
    expect(code).not.toContain('<div className="mt-4 min-w-0">');
    expect(code).not.toContain(
      '<section className="border-border bg-surface mt-4 rounded-2xl border p-5">',
    );
    const shell = stripComments(readSource("StageShell.tsx"));
    expect(shell).toContain('"mt-4 flex min-h-0 min-w-0 flex-1 flex-col"');
    expect(shell).toContain("rounded-2xl border p-5");
  });

  it("剧本编辑器（isScriptEditorOpen）不套壳：它替换的是整屏，不是阶段区的一段", () => {
    /* 全屏编辑器不属「六个 stage 的容器」这一族 —— 壳的 mt-4 对它没有意义。
     * 钉住它不在 StageShell 里，防止有人顺手「统一」把它也包进去。 */
    const anchor = code.indexOf("isScriptEditorOpen &&");
    const tail = code.slice(anchor);
    expect(tail.slice(0, tail.indexOf(")")).includes("<StageShell")).toBe(false);
  });
});

describe("StageShell 渲染契约", () => {
  afterEach(() => {
    cleanup();
  });

  it("缺省不包卡：容器是吃满剩余高度的 div，无标题行", () => {
    const { container } = render(
      <StageShell>
        <p>内容</p>
      </StageShell>,
    );
    const wrapper = container.firstElementChild;
    expect(wrapper?.tagName).toBe("DIV");
    expect(wrapper?.className).toContain("mt-4");
    expect(wrapper?.className).toContain("min-w-0");
    /* `flex-1` + `min-h-0`：段内「贴到窗口底部」的区块靠这条高度链拿确定高度
     * （ISSUE #6218）。缺了它本件退成内容高度，下游 `flex-1` 全变成按内容撑开。 */
    expect(wrapper?.className).toContain("flex-1");
    expect(wrapper?.className).toContain("min-h-0");
    expect(wrapper?.className).not.toContain("rounded-2xl");
    expect(screen.getByText("内容")).toBeTruthy();
  });

  it("card=true 包卡：section + 圆角边框 + 内距，标题行仍在卡内", () => {
    const { container } = render(
      <StageShell card title="视频工具">
        <p>内容</p>
      </StageShell>,
    );
    const wrapper = container.firstElementChild;
    expect(wrapper?.tagName).toBe("SECTION");
    expect(wrapper?.className).toContain("rounded-2xl");
    expect(wrapper?.className).toContain("p-5");
    expect(screen.getByText("视频工具").tagName).toBe("H3");
    expect(screen.getByText("视频工具").className).toContain("u-title");
  });

  it("标题位 + 计数位同行：标题左、计数右（计数位由壳统一承）", () => {
    render(
      <StageShell count={<span data-testid="count">3 段</span>} title="成片合成">
        <p>内容</p>
      </StageShell>,
    );
    const headingRow = screen.getByText("成片合成").parentElement;
    expect(headingRow?.className).toContain("justify-between");
    expect(screen.getByTestId("count")).toBeTruthy();
  });

  it("无标题无计数时不渲染标题行，children 照常", () => {
    render(
      <StageShell card>
        <p>内容</p>
      </StageShell>,
    );
    expect(document.querySelector("h3")).toBeNull();
    expect(screen.getByText("内容")).toBeTruthy();
  });
});
