// @vitest-environment jsdom
/** 步进器的**刻度**回归（ISSUE #5665）。
 *
 * 用户现场：seed 那一行「`＋` 按钮位置偏右」。根因不是 `＋` 自己跑偏，是两条布局
 * 缺陷叠在一起 ——
 *   ① 输入框写 `min-w-9`：flex 子项的最小宽度是 `auto`，`min-width: 36px` 把
 *      15 位 seed（等宽字体实测 108px）撑破 180px 的步进器，`＋` 被挤出圆角；
 *   ② 步进器**不写高度**、`±` 按钮写 `size-6`：整盒只有 26px，画布节点用
 *      `h-[28px]` 撑高后两侧按钮居中，与同行的 chip 各错开 1px。
 *
 * jsdom / happy-dom 都不做布局，量不出像素 —— 所以这里钉的是**类名契约**（和
 * `button.test.tsx` 钉变体口径同一档）：谁把 `min-w-9`、`size-6` 加回来，这里
 * 先失败。真实像素读数走 `pnpm screenshot`（§13.12）。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { NumberField } from "./number-field";

afterEach(cleanup);

/** 本用例只验渲染，值变更无副作用。 */
function noop(): void {
  /* 故意留空 */
}

function parts() {
  const input = document.querySelector("input");
  if (!(input instanceof HTMLInputElement)) {
    throw new Error("步进器里没有 input");
  }
  const container = input.parentElement;
  if (!(container instanceof HTMLDivElement)) {
    throw new Error("input 的父节点不是步进器容器");
  }
  const stepperButtons = [...container.querySelectorAll("button")];
  return { container, input, stepperButtons };
}

describe("NumberField 刻度", () => {
  it("数值输入框支持无可见标签时的可访问名", () => {
    render(<NumberField ariaLabel="16:9 1K 宽度" onChange={noop} value={1280} />);
    const { input } = parts();
    expect(input.getAttribute("aria-label")).toBe("16:9 1K 宽度");
  });

  it("输入框不允许把容器撑破（min-w-0 口径），长 seed 仍留在框内", () => {
    render(<NumberField onChange={noop} value={731_030_653_625_918} />);
    const { input } = parts();
    /* `min-w-*` 是**下限**，它与 flex 的 `auto` 最小宽度叠加后会顶破容器 ——
       这正是 `＋` 跑到圆角外面的原因。 */
    /* 只认 `min-w-[1ch]` 这一档：任何用**长度刻度**当下限（`min-w-9` = 36px）
       的写法都会重新顶破容器。 */
    const minWidths = input.className.match(/\bmin-w-\S+/g) ?? [];
    expect(minWidths).toEqual(["min-w-[1ch]"]);
  });

  it("步进器是有刻度的整高一行（h-7 = 28px），不再是「内容撑多高就多高」", () => {
    render(<NumberField onChange={noop} value={1} />);
    const { container } = parts();
    expect(container.className).toMatch(/\bh-7\b/);
    /* `box-border` 必须在：content-box 宿主里 h-7 会变成 28px 内容 + 2px 边框，
       两侧按钮就压不住容器右缘。 */
    expect(container.className).toMatch(/\bbox-border\b/);
  });

  it("± 两颗按钮定宽吃满行高，不再用 size-6 把高度也钉死", () => {
    render(<NumberField onChange={noop} value={1} />);
    const { stepperButtons } = parts();
    expect(stepperButtons).toHaveLength(2);
    for (const button of stepperButtons) {
      expect(button.className).toMatch(/\bw-6\b/);
      expect(button.className).toMatch(/\bh-full\b/);
      expect(button.className).not.toMatch(/\bsize-6\b/);
    }
  });
});
