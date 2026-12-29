import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppUpdateCheckResult } from "~/lib/shell/app-update-client";
import { useSettingsAppUpdate } from "./use-settings-page-app-update";

const checkAppUpdateClient = vi.hoisted(() =>
  vi.fn<() => Promise<AppUpdateCheckResult>>(() =>
    Promise.resolve({
      ok: true,
      available: false,
      currentVersion: "0.2.4",
      detail: "当前已是最新版本",
    }),
  ),
);

vi.mock("~/lib/shell/desktop-shell-client", () => ({ isDesktopShell: () => true }));
vi.mock("~/lib/shell/app-update-client", () => ({
  checkAppUpdate: checkAppUpdateClient,
  downloadAndInstallUpdate: vi.fn(() =>
    Promise.resolve({ ok: false, triggered: false, detail: "未发现可用更新" }),
  ),
  relaunchApp: vi.fn(() => Promise.resolve({ ok: true, detail: "已触发重启" })),
}));

afterEach(() => {
  cleanup();
  checkAppUpdateClient.mockReset();
});

async function checkWith(result: AppUpdateCheckResult) {
  checkAppUpdateClient.mockResolvedValueOnce(result);
  const { result: hook } = renderHook(() => useSettingsAppUpdate());
  await act(async () => {
    await hook.current.checkAppUpdate();
  });
  return hook.current.appUpdate;
}

describe("useSettingsAppUpdate 当前版本展示", () => {
  it("有可用更新时展示当前版本与远端版本", async () => {
    const view = await checkWith({
      ok: true,
      available: true,
      currentVersion: "0.2.3",
      detail: "发现新版本 0.2.4（当前 0.2.3）",
      update: { currentVersion: "0.2.3", version: "0.2.4" },
    });
    expect(view.available).toBe(true);
    expect(view.currentVersion).toBe("0.2.3");
    expect(view.version).toBe("0.2.4");
  });

  it("已是最新时仍保留当前版本，不再重置为 null", async () => {
    const view = await checkWith({
      ok: true,
      available: false,
      currentVersion: "0.2.4",
      detail: "当前已是最新版本",
    });
    expect(view.available).toBe(false);
    expect(view.currentVersion).toBe("0.2.4");
    expect(view.version).toBeNull();
    expect(view.message).toBe("当前已是最新版本");
  });

  it("检测失败时仍展示本机读取到的当前版本", async () => {
    const view = await checkWith({
      ok: false,
      available: false,
      currentVersion: "0.2.4",
      detail: "检测更新失败。请确认已配置更新源与签名公钥。",
    });
    expect(view.available).toBe(false);
    expect(view.currentVersion).toBe("0.2.4");
    expect(view.message).toContain("检测更新失败");
  });
});
