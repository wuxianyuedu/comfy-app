import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { confirmMock } = vi.hoisted(() => ({
  confirmMock: vi.fn(() => Promise.resolve({ ok: true, detail: "ok", pendingCleared: true })),
}));

vi.mock("~/lib/shell/app-update-client", () => ({
  confirmAppUpdateHealthy: confirmMock,
}));

import { ToastProvider } from "~/components/studio/panels/ToastProvider";

import { UpdateCheckProvider } from "./UpdateCheckProvider";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ ok: true, armed: false, dirty: false, groups: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    ),
  );
});

afterEach(() => {
  cleanup();
  confirmMock.mockClear();
  vi.unstubAllGlobals();
});

function renderProvider() {
  return render(
    <ToastProvider>
      <UpdateCheckProvider />
    </ToastProvider>,
  );
}

describe("UpdateCheckProvider 更新健康确认", () => {
  it("挂载后走核心健康确认，而不是直接标记健康", async () => {
    renderProvider();

    await vi.waitFor(() => {
      expect(confirmMock).toHaveBeenCalledTimes(1);
    });
  });

  it("健康确认失败时给出可读提示，不抛错阻断挂载", async () => {
    confirmMock.mockResolvedValueOnce({
      ok: false,
      detail: "核心服务在 120000ms 内未就绪，保留更新回滚状态",
      pendingCleared: false,
    });

    renderProvider();

    expect(await screen.findByText("更新健康确认未完成")).toBeInTheDocument();
    expect(screen.getByText("核心服务在 120000ms 内未就绪，保留更新回滚状态")).toBeInTheDocument();
  });
});
