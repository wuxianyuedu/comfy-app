import { describe, expect, it } from "vitest";

import { CanvasProgressIndicator, stageProgressPct } from "./CanvasProgressIndicator";

// 单测在纯函数（stageProgressPct）与纯展示组件上，render 由 testing-library。

describe("stageProgressPct", () => {
  it("rendered=true 恒满格", () => {
    expect(stageProgressPct({ stage: "script", rendered: true })).toBe(100);
  });

  it("未合成时按阶段序递增；末段 render 记满", () => {
    const script = stageProgressPct({ stage: "script", rendered: false });
    const shots = stageProgressPct({ stage: "shots", rendered: false });
    const render = stageProgressPct({ stage: "render", rendered: false });
    expect(script).toBeGreaterThan(0);
    expect(shots).toBeGreaterThan(script);
    expect(shots).toBeLessThan(100);
    expect(render).toBe(100);
  });
});

describe("CanvasProgressIndicator", () => {
  it("渲染进度条与文案", async () => {
    const { render } = await import("@testing-library/react");
    const { getByRole } = render(
      <CanvasProgressIndicator progress={{ stage: "storyboard", rendered: false }} />,
    );
    expect(getByRole("progressbar")).toBeTruthy();
  });

  /* ISSUE #6164：progress bar 的可见 `label` 不构成可访问名，只传 label 时读屏落到
   * `aria-progressbar-name` 空名报错。钉住 role=progressbar 的可访问名含「生产进度」
   * 与百分比；rendered 态另断言。 */
  it("进度条带可访问名（含可见文案与百分比），不再触发 aria-progressbar-name（#6164）", async () => {
    const { render } = await import("@testing-library/react");
    const pct = stageProgressPct({ stage: "storyboard", rendered: false });
    const { getByRole } = render(
      <CanvasProgressIndicator progress={{ stage: "storyboard", rendered: false }} />,
    );
    const bar = getByRole("progressbar");
    const name = bar.getAttribute("aria-label") ?? "";
    expect(name).toContain("生产进度");
    expect(name).toContain(`${String(pct)}%`);
  });

  it("已合成态的可访问名保留「已合成」措辞", async () => {
    const { render } = await import("@testing-library/react");
    const { getByRole } = render(
      <CanvasProgressIndicator progress={{ stage: "render", rendered: true }} />,
    );
    expect(getByRole("progressbar").getAttribute("aria-label")).toContain("生产进度 · 已合成");
  });
});
