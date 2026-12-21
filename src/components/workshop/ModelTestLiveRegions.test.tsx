import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { ModelTestInputCard } from "./ModelTestInputCard";

type Controller = Parameters<typeof ModelTestInputCard>[0]["c"];

afterEach(cleanup);

/** 原始桩（测试里可写读数）+ 交给组件的 Controller 视图（只做结构断言）。 */
function makeController() {
  const raw = {
    adapters: [],
    cancelGenerate: vi.fn(),
    candidateLabels: {},
    selectedCandidate: null,
    error: null as string | null,
    generate: vi.fn(() => Promise.resolve()),
    generating: false,
    generatingSince: null,
    inputRows: [],
    kind: "image",
    mode: "T2I",
    notice: null as { kind: "ok" | "err"; text: string } | null,
    randomizePrompt: vi.fn(),
    selectedWorkflow: null,
    setInputFromFile: vi.fn(() => Promise.resolve()),
    showNotice: vi.fn(),
    values: {},
    workflowProgress: null,
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 测试桩只提供被测分支用到的字段
  return { controller: raw as unknown as Controller, raw };
}

function renderCard(controller: Controller, cancelled = false) {
  return render(
    <ModelTestInputCard
      c={controller}
      cancelled={cancelled}
      inputMode="unified"
      jsonText=""
      setInputMode={vi.fn()}
      setJsonText={vi.fn()}
      sizeFromReference={false}
    />,
  );
}

describe("ModelTestInputCard 的异步反馈实时区域（#5711）", () => {
  it("生成失败是 alert（assertive）：读屏立即播报", () => {
    const { controller, raw } = makeController();
    raw.error = "生成失败：上游返回 500";
    renderCard(controller);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveAttribute("aria-live", "assertive");
    expect(alert.textContent).toContain("生成失败");
  });

  it("「已取消」走 status（polite），不冒充错误抢读", () => {
    const { controller, raw } = makeController();
    raw.error = "已取消生成";
    renderCard(controller, true);

    expect(screen.queryByRole("alert")).toBeNull();
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status.textContent).toContain("已取消");
  });

  it("成功 / 一般通知是 status，错误通知是 alert", () => {
    const { controller, raw } = makeController();
    raw.notice = { kind: "ok", text: "已复制参数" };
    const view = renderCard(controller);
    const okStatus = screen.getByRole("status");
    expect(okStatus).toHaveAttribute("aria-live", "polite");
    expect(okStatus.textContent).toContain("已复制参数");

    raw.notice = { kind: "err", text: "剪贴板不可用" };
    view.rerender(
      <ModelTestInputCard
        c={controller}
        cancelled={false}
        inputMode="unified"
        jsonText=""
        setInputMode={vi.fn()}
        setJsonText={vi.fn()}
        sizeFromReference={false}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveAttribute("aria-live", "assertive");
    expect(alert.textContent).toContain("剪贴板不可用");
  });
});
