import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ModelTestInputCard } from "./ModelTestInputCard";

type Controller = Parameters<typeof ModelTestInputCard>[0]["c"];

afterEach(cleanup);

const PARTIAL_JSON = JSON.stringify({ inputs: { prompt: "p", seede: "123" } });

function makeController() {
  const controller = {
    adapters: [],
    applyJsonValues: vi.fn(),
    candidateLabels: {},
    selectedCandidate: null,
    cancelGenerate: vi.fn(),
    error: null,
    generate: vi.fn(() => Promise.resolve()),
    generating: false,
    generatingSince: null,
    kind: "image",
    mode: "T2I",
    notice: null,
    selectedWorkflow: null,
    values: {},
    workflowProgress: null,
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 测试桩只提供被测分支用到的字段
  return controller as unknown as Controller;
}

function renderCard(
  controller: Controller,
  jsonMode: boolean,
  jsonText: string,
  setJsonMode = vi.fn(),
) {
  return render(
    <ModelTestInputCard
      c={controller}
      cancelled={false}
      jsonMode={jsonMode}
      jsonText={jsonText}
      setJsonMode={setJsonMode}
      setJsonText={vi.fn()}
      sizeFromReference={false}
    />,
  );
}

describe("ModelTestInputCard：JSON 部分丢弃的生成闸（#5710）", () => {
  it("点「生成」只丢一部分：不发起生成，先列出被忽略键；确认后才生成", () => {
    const controller = makeController();
    const apply = vi.mocked(controller.applyJsonValues);
    apply
      .mockReturnValueOnce({
        issues: [{ key: "seede", reason: "unknown" }],
        ok: false,
        values: { prompt: "p" },
      })
      .mockReturnValueOnce({ ok: true, values: { prompt: "p" } });

    renderCard(controller, true, PARTIAL_JSON);
    fireEvent.click(screen.getByRole("button", { name: "生成" }));

    expect(controller.generate).not.toHaveBeenCalled();
    expect(screen.getByText("1 个键不会生效")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "仍按已识别参数生成" }));
    expect(apply).toHaveBeenLastCalledWith(PARTIAL_JSON, { allowPartial: true });
    expect(controller.generate).toHaveBeenCalledWith(undefined, { prompt: "p" });
  });

  it("切回统一输入只丢一部分：不切走，确认「应用」后才落表单", () => {
    const controller = makeController();
    const apply = vi.mocked(controller.applyJsonValues);
    const setJsonMode = vi.fn();
    apply
      .mockReturnValueOnce({
        issues: [{ key: "seede", reason: "unknown" }],
        ok: false,
        values: { prompt: "p" },
      })
      .mockReturnValueOnce({ ok: true, values: { prompt: "p" } });

    renderCard(controller, true, PARTIAL_JSON, setJsonMode);
    fireEvent.click(screen.getByRole("radio", { name: "统一输入" }));

    expect(setJsonMode).not.toHaveBeenCalledWith(false);
    expect(screen.getByText("1 个键不会生效")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "仍按已识别参数应用" }));
    expect(setJsonMode).toHaveBeenCalledWith(false);
    expect(controller.generate).not.toHaveBeenCalled();
  });

  it("载荷完全有效：直接应用并生成，不弹确认", () => {
    const controller = makeController();
    vi.mocked(controller.applyJsonValues).mockReturnValue({
      ok: true,
      values: { prompt: "p" },
    });

    renderCard(controller, true, JSON.stringify({ inputs: { prompt: "p" } }));
    fireEvent.click(screen.getByRole("button", { name: "生成" }));

    expect(controller.generate).toHaveBeenCalledWith(undefined, { prompt: "p" });
    expect(screen.queryByText(/个键不会生效/)).toBeNull();
  });
});
