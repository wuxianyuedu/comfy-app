import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { ExtractLogEntry } from "~/lib/workshop/extraction-log";
import { ExtractToolbar } from "./ExtractToolbar";
import { formatClock } from "~/lib/time-format";

/* 计数桩：判「时刻走统一出口」+「同一组 props 重渲染不重复逐行格式化」。 */
const clockMock = vi.hoisted(() => vi.fn((value: string | number) => `T${String(value)}`));
vi.mock("~/lib/time-format", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory40(clockMock),
);

const historyClient = vi.hoisted(() => ({
  fetch: vi.fn<(stage: string, limit: number) => Promise<{ entries: []; ok: boolean }>>(),
}));
vi.mock("~/lib/workshop/generation-log-client", () => ({
  fetchGenerationLogs: (stage: string, limit: number) => historyClient.fetch(stage, limit),
}));

vi.mock("~/components/workshop/hooks/use-model-catalog", () => ({
  useModelCatalog: () => ({ resolveCandidate: () => ({ label: "m" }) }),
}));
vi.mock("~/components/ui/file-picker", () => ({
  useFilePicker: () => ({ inputProps: {}, open: vi.fn() }),
  FilePicker: () => null,
}));
/* 级联选择器与本用例无关，换成空壳，免得为它铺一层 catalog 依赖。 */
vi.mock("./ModelCascadeSelect", () => ({
  ModelCascadeSelect: () => null,
}));

const log = (ts: string, kind: ExtractLogEntry["kind"], summary: string): ExtractLogEntry => ({
  ts,
  kind,
  summary,
});

function renderToolbar(executionLog: Array<ExtractLogEntry>, busy = false) {
  return render(
    <ExtractToolbar
      busy={busy}
      channelValue=""
      executionLog={executionLog}
      logStage="character"
      onChannelValueChange={vi.fn()}
      onExtract={vi.fn()}
      onImportFile={vi.fn()}
      title="提取"
    />,
  );
}

afterEach(() => {
  cleanup();
  clockMock.mockClear();
  historyClient.fetch.mockReset();
});

describe("ExtractToolbar 执行日志时刻（#5317）", () => {
  it("逐行时刻经 formatClock 统一出口输出", () => {
    renderToolbar([log("2026-01-01T00:00:00Z", "init", "开始")]);
    expect(formatClock).toHaveBeenCalledWith("2026-01-01T00:00:00Z");
    expect(screen.getByText("T2026-01-01T00:00:00Z")).toBeTruthy();
  });

  it("同一组 props 重渲染不重复逐行格式化（行时刻纳入 useMemo 派生）", () => {
    const logs = [log("t1", "init", "开始"), log("t2", "result", "完成")];
    const view = renderToolbar(logs);
    expect(clockMock).toHaveBeenCalledTimes(2);
    view.rerender(
      <ExtractToolbar
        busy={false}
        channelValue=""
        executionLog={logs}
        logStage="character"
        onChannelValueChange={vi.fn()}
        onExtract={vi.fn()}
        onImportFile={vi.fn()}
        title="提取"
      />,
    );
    expect(clockMock).toHaveBeenCalledTimes(2);
  });
});

describe("ExtractToolbar 的进行中与历史出口（#5950）", () => {
  it("提取中给出 primary 的进行中文案", () => {
    renderToolbar([], true);
    expect(screen.getByText("正在调用模型提取角色…")).toHaveClass("text-primary-strong");
  });

  it("「历史」有 24px 命中区；失败后可重试并恢复", async () => {
    historyClient.fetch
      .mockResolvedValueOnce({ entries: [], ok: false })
      .mockResolvedValueOnce({ entries: [], ok: true });
    renderToolbar([log("t1", "init", "开始")]);

    const history = screen.getByRole("button", { name: "历史" });
    expect(history.className).toContain("h-6");
    expect(history.className).not.toContain("p-0");

    fireEvent.click(history);
    expect(await screen.findByText(/历史日志拉取失败/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("还没有落盘的历史日志。")).toBeTruthy();
    expect(historyClient.fetch).toHaveBeenCalledTimes(2);
  });
});
