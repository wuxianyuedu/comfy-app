/** seed 行 / 开关行 / 上传行的**排版契约**（ISSUE #5665）。
 *
 * 用户现场（工作流库 IO 预览）：seed 行里「`＋` 按钮位置偏右」、右边那颗
 * 「控件后行为 · CONTROL AFTER GENERATE」chip 高度偏小、固定值文本几乎贴边。
 *
 * 逐条落到 DOM 上就是三件事：步进器所在的那一格**不许再写死下限**
 * （`min-w-30` = 120px 与 `NumberField` 自己的 `min-w-9` 叠起来会顶破整行，
 * 把 `＋` 挤出圆角）；chip 与步进器**同高**；开关行 / 上传行**有刻度**、
 * 不再让 `h-auto` 把 11px 字自己撑成 14~17px。
 *
 * jsdom 不做布局 ⇒ 这里钉类名契约，真实像素读数走 `pnpm screenshot`（§13.12）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { WidgetControl } from "./WidgetControl";
import type { EnrichedWidget } from "../../../workflow/workflow-io.ts";

afterEach(cleanup);

/** 本档只验渲染，变更回调无副作用。 */
function noop(): void {
  /* 故意留空 */
}

function seedPin(over: Partial<EnrichedWidget> = {}): EnrichedWidget {
  return {
    direction: "input",
    kind: "widget",
    nodeId: "9",
    name: "seed",
    label: "seed",
    type: "INT",
    control: "int",
    ioKey: "9::widget::seed",
    ...over,
  };
}

function renderWidget(entry: EnrichedWidget, compact = true) {
  const onValueChange = vi.fn();
  render(
    <WidgetControl
      compact={compact}
      disabled={false}
      entry={entry}
      label={entry.label ?? entry.name}
      onPickFile={noop}
      onSeedModeChange={noop}
      onValueChange={onValueChange}
      uploading={false}
      value={7}
    />,
  );
  return { onValueChange };
}

/** 步进器外面那一格 —— `NumberField` 的直接父节点。 */
function stepperSlot(): HTMLElement {
  const input = document.querySelector("input");
  if (!(input instanceof HTMLInputElement)) {
    throw new Error("没有找到步进器的输入框");
  }
  const stepper = input.parentElement;
  const slot = stepper?.parentElement;
  if (!(slot instanceof HTMLElement)) {
    throw new Error("没有找到步进器所在的槽位");
  }
  return slot;
}

describe("WidgetControl · seed 行", () => {
  it("步进器那一格不再写死下限（min-w-30），只允许被压缩", () => {
    renderWidget(seedPin());
    const slot = stepperSlot();
    /* `min-w-30`（120px）与 `NumberField` 的 `min-w-9`（36px）是两处下限叠加：
       整行宽度不够时 flex 谁都不让，`＋` 就被挤出容器右缘 —— #5665 的现场。 */
    expect(slot.className).not.toMatch(/\bmin-w-(?!0\b)/);
    expect(slot.className).toMatch(/\bmin-w-0\b/);
  });

  it("chip 与步进器之间留 8px，不再是 6px 的「几乎贴上」", () => {
    renderWidget(seedPin());
    const row = stepperSlot().parentElement;
    if (!(row instanceof HTMLElement)) {
      throw new Error("没有找到 seed 行容器");
    }
    expect(row.className).toMatch(/\bgap-2\b/);
    expect(row.className).not.toMatch(/\bgap-1\.5\b/);
  });

  it("chip 与步进器同高（28px 刻度）", () => {
    renderWidget(seedPin());
    /* 未带 seedMode 的 pin 上 chip 如实显示「未设定」（显示与下发同口径）。 */
    const chip = screen.getByRole("button", { name: "未设定" });
    expect(chip.className).toMatch(/\bh-7\b/);
  });

  it("宽版（非 compact）同样让步进器可压缩", () => {
    renderWidget(seedPin(), false);
    expect(stepperSlot().className).toMatch(/\bmin-w-0\b/);
  });

  it("宽版普通数值行同样可压缩：不再出现「seed 行能缩、别的数值行死宽 180px」", () => {
    renderWidget(seedPin({ name: "steps", label: "steps" }), false);
    const slot = stepperSlot();
    expect(slot.className).toMatch(/\bmin-w-0\b/);
    /* 非 seed 没有 chip，行里只该有步进器这一列。 */
    expect(screen.queryByTitle(/控件后行为/)).toBeNull();
  });
});

describe("WidgetControl · 开关 / 上传行的刻度", () => {
  it("开关行钉 32px，不再比同列的下拉 / 输入矮一截", () => {
    renderWidget(seedPin({ type: "BOOLEAN", control: "switch", name: "enable_PE" }));
    const button = screen.getByRole("switch");
    expect(button.className).toMatch(/\bh-8\b/);
    expect(button.className).not.toMatch(/\bh-auto\b/);
  });

  it("上传行钉 32px（此前宽版 `h-auto + py-1.5` 只撑到 ~30px）", () => {
    renderWidget(
      seedPin({ name: "upload", control: "image", type: "IMAGEUPLOAD", label: "首帧" }),
      false,
    );
    const button = screen.getByRole("button", { name: /上传 首帧/ });
    expect(button.className).toMatch(/\bh-8\b/);
    expect(button.className).not.toMatch(/\bh-auto\b/);
  });
});
