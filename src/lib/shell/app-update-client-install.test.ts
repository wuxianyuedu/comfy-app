// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { checkMock, getVersionMock, invokeMock, relaunchMock } = vi.hoisted(() => ({
  checkMock: vi.fn(),
  getVersionMock: vi.fn(),
  invokeMock: vi.fn(),
  relaunchMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: getVersionMock }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: checkMock }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: relaunchMock }));

import {
  clearAppUpdateRollbackWarning,
  downloadAndInstallUpdate,
  readAppUpdateRollbackWarning,
} from "./app-update-client";

const ROLLBACK_WARNING_KEY = "comfyapp.update.rollbackMissing";

function enterShell() {
  Reflect.set(window, "__TAURI_INTERNALS__", {});
}

function seedWarning() {
  localStorage.setItem(
    ROLLBACK_WARNING_KEY,
    JSON.stringify({
      detail: "disk full",
      previousVersion: "1.0.0",
      targetVersion: "2.0.0",
    }),
  );
}

function installFailsWith() {
  invokeMock.mockImplementation((command: string) => {
    if (command === "prepare_app_update") {
      return Promise.reject(new Error("disk full"));
    }
    return Promise.resolve(undefined);
  });
}

function mockUpdate(downloadAndInstall: ReturnType<typeof vi.fn>) {
  checkMock.mockResolvedValue({
    version: "2.0.0",
    currentVersion: "1.0.0",
    downloadAndInstall,
  });
}

beforeEach(() => {
  enterShell();
  localStorage.clear();
});

afterEach(() => {
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  localStorage.clear();
  checkMock.mockReset();
  getVersionMock.mockReset();
  invokeMock.mockReset();
  relaunchMock.mockReset();
});

describe("downloadAndInstallUpdate 回滚点失败与安装结果", () => {
  it("回滚点准备失败时默认阻断安装，不发下载请求", async () => {
    installFailsWith();
    const download = vi.fn(() => Promise.resolve());
    mockUpdate(download);

    const result = await downloadAndInstallUpdate();

    expect(result.ok).toBe(false);
    expect(result.triggered).toBe(false);
    expect(result.requiresRollbackConfirmation).toBe(true);
    expect(result.rollbackWarning).toContain("disk full");
    expect(result.detail).toContain("已阻止安装");
    expect(download).not.toHaveBeenCalled();
    expect(readAppUpdateRollbackWarning()).toBeNull();
  });

  it("用户确认继续后安装成功，提示保留警告并持久化到下次启动", async () => {
    installFailsWith();
    const download = vi.fn(() => Promise.resolve());
    mockUpdate(download);

    const result = await downloadAndInstallUpdate(undefined, {
      allowWithoutRollback: true,
    });

    expect(result.ok).toBe(true);
    expect(result.triggered).toBe(true);
    expect(result.rollbackWarning).toContain("disk full");
    expect(result.detail).toContain("请点击「重启应用」");
    expect(result.detail).toContain("警告");
    expect(download).toHaveBeenCalledTimes(1);
    expect(relaunchMock).not.toHaveBeenCalled();
    const persisted = readAppUpdateRollbackWarning();
    expect(persisted).toContain("disk full");
    expect(persisted).toContain("没有自动回滚保护");
  });

  it("回滚点记录成功并完成安装后清除旧的持久警告", async () => {
    seedWarning();
    invokeMock.mockResolvedValue(undefined);
    const download = vi.fn(() => Promise.resolve());
    mockUpdate(download);

    const result = await downloadAndInstallUpdate();

    expect(result.ok).toBe(true);
    expect(result.rollbackWarning).toBeNull();
    expect(readAppUpdateRollbackWarning()).toBeNull();
  });

  it("安装失败且仍为旧版本时清除 pending 与无回滚点警告", async () => {
    seedWarning();
    invokeMock.mockResolvedValue(undefined);
    const download = vi.fn(() => Promise.reject(new Error("installer failed")));
    mockUpdate(download);
    getVersionMock.mockResolvedValue("1.0.0");

    const result = await downloadAndInstallUpdate();

    expect(result.ok).toBe(false);
    expect(result.detail).toContain("installer failed");
    expect(invokeMock).toHaveBeenCalledWith("mark_app_update_healthy");
    expect(readAppUpdateRollbackWarning()).toBeNull();
  });

  it("安装失败但版本已变化时不清除 pending 回滚状态", async () => {
    seedWarning();
    invokeMock.mockResolvedValue(undefined);
    const download = vi.fn(() => Promise.reject(new Error("installer failed")));
    mockUpdate(download);
    getVersionMock.mockResolvedValue("2.0.0");

    const result = await downloadAndInstallUpdate();

    expect(result.ok).toBe(false);
    expect(invokeMock).not.toHaveBeenCalledWith("mark_app_update_healthy");
    expect(readAppUpdateRollbackWarning()).toContain("disk full");
  });

  it("安装失败且读不到当前版本时保守保留 pending", async () => {
    invokeMock.mockResolvedValue(undefined);
    const download = vi.fn(() => Promise.reject(new Error("installer failed")));
    mockUpdate(download);
    getVersionMock.mockRejectedValue(new Error("version unavailable"));

    const result = await downloadAndInstallUpdate();

    expect(result.ok).toBe(false);
    expect(invokeMock).not.toHaveBeenCalledWith("mark_app_update_healthy");
  });

  it("丢失或损坏的持久警告不会抛错", () => {
    localStorage.setItem(ROLLBACK_WARNING_KEY, "not-json");
    expect(readAppUpdateRollbackWarning()).toBeNull();
    seedWarning();
    clearAppUpdateRollbackWarning();
    expect(readAppUpdateRollbackWarning()).toBeNull();
  });
});
