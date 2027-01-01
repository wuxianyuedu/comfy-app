import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppUpdateCheckResult, AppUpdateInstallResult } from "~/lib/shell/app-update-client";
import { useSettingsAppUpdate } from "./use-settings-page-app-update";

const {
  checkAppUpdateClient,
  clearWarningMock,
  downloadAndInstallMock,
  readWarningMock,
  relaunchAppClient,
} = vi.hoisted(() => ({
  checkAppUpdateClient: vi.fn<() => Promise<AppUpdateCheckResult>>(),
  clearWarningMock: vi.fn<() => void>(),
  downloadAndInstallMock:
    vi.fn<(progress?: unknown, options?: unknown) => Promise<AppUpdateInstallResult>>(),
  readWarningMock: vi.fn<() => string | null>(),
  relaunchAppClient: vi.fn<() => Promise<{ detail: string; ok: boolean }>>(),
}));

vi.mock("~/lib/shell/desktop-shell-client", () => ({ isDesktopShell: () => true }));
vi.mock("~/lib/shell/app-update-client", () => ({
  checkAppUpdate: checkAppUpdateClient,
  clearAppUpdateRollbackWarning: clearWarningMock,
  downloadAndInstallUpdate: downloadAndInstallMock,
  readAppUpdateRollbackWarning: readWarningMock,
  relaunchApp: relaunchAppClient,
}));

beforeEach(() => {
  checkAppUpdateClient.mockReset().mockResolvedValue({
    ok: true,
    available: false,
    currentVersion: "0.2.4",
    detail: "当前已是最新版本",
  });
  clearWarningMock.mockReset();
  downloadAndInstallMock.mockReset().mockResolvedValue({
    ok: false,
    triggered: false,
    detail: "未发现可用更新",
  });
  readWarningMock.mockReset().mockReturnValue(null);
  relaunchAppClient.mockReset().mockResolvedValue({ ok: true, detail: "已触发重启" });
});

afterEach(() => {
  cleanup();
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

describe("useSettingsAppUpdate 回滚点确认与结果展示", () => {
  it("回滚点失败默认阻断并打开确认弹窗，确认后带允许标记重试并展示警告", async () => {
    const warning = "更新 1.0.0 → 2.0.0 未能记录回滚点：disk full。当前版本没有自动回滚保护。";
    const blocked: AppUpdateInstallResult = {
      ok: false,
      triggered: false,
      requiresRollbackConfirmation: true,
      rollbackWarning: warning,
      detail: `回滚点准备失败，已阻止安装：${warning}请确认后决定是否仍要继续。`,
    };
    const installed: AppUpdateInstallResult = {
      ok: true,
      triggered: true,
      rollbackWarning: warning,
      detail: `更新已安装，请点击「重启应用」完成重启（警告：${warning}）`,
    };
    downloadAndInstallMock.mockResolvedValueOnce(blocked).mockResolvedValueOnce(installed);

    const { result: hook } = renderHook(() => useSettingsAppUpdate());
    await act(async () => {
      await hook.current.installAppUpdate();
    });

    expect(downloadAndInstallMock).toHaveBeenCalledTimes(1);
    expect(downloadAndInstallMock.mock.calls[0]?.[1]).toBeUndefined();
    expect(hook.current.appUpdate.rollbackConfirmationOpen).toBe(true);
    expect(hook.current.appUpdate.rollbackWarning).toBe(warning);
    expect(hook.current.appUpdate.message).toBe(blocked.detail);
    expect(hook.current.appUpdate.installedPendingRestart).toBe(false);

    await act(async () => {
      await hook.current.confirmInstallWithoutRollback();
    });

    expect(downloadAndInstallMock).toHaveBeenCalledTimes(2);
    expect(downloadAndInstallMock).toHaveBeenLastCalledWith(expect.any(Function), {
      allowWithoutRollback: true,
    });
    expect(hook.current.appUpdate.rollbackConfirmationOpen).toBe(false);
    expect(hook.current.appUpdate.rollbackWarning).toBe(warning);
    expect(hook.current.appUpdate.installedPendingRestart).toBe(true);
    expect(hook.current.appUpdate.message).toBe(installed.detail);
  });

  it("取消回滚点确认弹窗不触发第二次安装", async () => {
    downloadAndInstallMock.mockResolvedValueOnce({
      ok: false,
      triggered: false,
      requiresRollbackConfirmation: true,
      rollbackWarning: "未能记录回滚点",
      detail: "已阻止安装",
    });
    const { result: hook } = renderHook(() => useSettingsAppUpdate());
    await act(async () => {
      await hook.current.installAppUpdate();
    });
    expect(hook.current.appUpdate.rollbackConfirmationOpen).toBe(true);

    act(() => {
      hook.current.dismissRollbackConfirmation();
    });

    expect(hook.current.appUpdate.rollbackConfirmationOpen).toBe(false);
    expect(hook.current.appUpdate.rollbackWarning).toBe("未能记录回滚点");
    expect(downloadAndInstallMock).toHaveBeenCalledTimes(1);
  });

  it("安装成功后展示客户端返回的完整 detail（含无回滚点警告）", async () => {
    const detail = "更新已安装，请点击「重启应用」完成重启（警告：未能记录回滚点）";
    downloadAndInstallMock.mockResolvedValueOnce({
      ok: true,
      triggered: true,
      rollbackWarning: "未能记录回滚点",
      detail,
    });
    const { result: hook } = renderHook(() => useSettingsAppUpdate());
    await act(async () => {
      await hook.current.installAppUpdate();
    });

    expect(hook.current.appUpdate.message).toBe(detail);
    expect(hook.current.appUpdate.installedPendingRestart).toBe(true);
  });

  it("启动时展示持久化的无回滚点警告，可手动清除", async () => {
    readWarningMock.mockReturnValue("上次更新未能记录回滚点，当前版本没有自动回滚保护。");
    const { result: hook } = renderHook(() => useSettingsAppUpdate());

    await waitFor(() => {
      expect(hook.current.appUpdate.rollbackWarning).toContain("上次更新未能记录回滚点");
    });

    act(() => {
      hook.current.dismissRollbackWarning();
    });

    expect(clearWarningMock).toHaveBeenCalledTimes(1);
    expect(hook.current.appUpdate.rollbackWarning).toBeNull();
  });

  it("连续点击重启只触发一次 relaunch", async () => {
    let resolveRelaunch: (value: { detail: string; ok: boolean }) => void = () => undefined;
    const pending = new Promise<{ detail: string; ok: boolean }>((resolve) => {
      resolveRelaunch = resolve;
    });
    relaunchAppClient.mockReturnValueOnce(pending);
    const { result: hook } = renderHook(() => useSettingsAppUpdate());

    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    act(() => {
      first = hook.current.relaunchApp();
      second = hook.current.relaunchApp();
    });
    expect(relaunchAppClient).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRelaunch({ ok: true, detail: "已触发重启" });
      await Promise.all([first, second]);
    });
    expect(relaunchAppClient).toHaveBeenCalledTimes(1);
  });
});
