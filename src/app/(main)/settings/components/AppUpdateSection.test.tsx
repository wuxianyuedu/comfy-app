/**
 * 应用更新分区的主次、重启出口与状态读数（#5961）。
 * 判的是用户可见结果：有更新时「下载并更新」是唯一实心主操作，
 * 「重新检测」降为次要；「重启应用」只在安装完成待重启时出现。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReadySettingsPageController } from "../hooks/use-settings-page";

import { AppUpdateSection } from "./AppUpdateSection";

afterEach(cleanup);

type AppUpdateController = Pick<
  ReadySettingsPageController,
  | "appUpdate"
  | "checkAppUpdate"
  | "confirmInstallWithoutRollback"
  | "dismissRollbackConfirmation"
  | "dismissRollbackWarning"
  | "installAppUpdate"
  | "relaunchApp"
>;

function controller(
  overrides: Partial<AppUpdateController["appUpdate"]> = {},
): AppUpdateController {
  return {
    appUpdate: {
      available: false,
      busy: "idle",
      currentVersion: "0.1.0",
      inShell: true,
      installedPendingRestart: false,
      message: null,
      progress: null,
      rollbackConfirmationOpen: false,
      rollbackWarning: null,
      version: null,
      ...overrides,
    },
    checkAppUpdate: vi.fn(() => Promise.resolve()),
    confirmInstallWithoutRollback: vi.fn(() => Promise.resolve()),
    dismissRollbackConfirmation: vi.fn(),
    dismissRollbackWarning: vi.fn(),
    installAppUpdate: vi.fn(() => Promise.resolve()),
    relaunchApp: vi.fn(() => Promise.resolve()),
  };
}

describe("AppUpdateSection 的主操作（#5961）", () => {
  it("有更新时「下载并更新」是唯一 primary-solid，「重新检测」降为次要", () => {
    render(<AppUpdateSection c={controller({ available: true, version: "0.2.0" })} />);
    const install = screen.getByRole("button", { name: "下载并更新" });
    const recheck = screen.getByRole("button", { name: "重新检测" });
    expect(install.className).toContain("bg-primary-500");
    expect(recheck.className).not.toContain("bg-primary-500");
  });

  it("没有可用更新时「检测更新」保持 primary-solid", () => {
    render(<AppUpdateSection c={controller()} />);
    expect(screen.getByRole("button", { name: "检测更新" }).className).toContain("bg-primary-500");
    expect(screen.queryByRole("button", { name: "下载并更新" })).toBeNull();
  });

  it("「重启应用」只在已安装待重启时出现", () => {
    const { rerender } = render(<AppUpdateSection c={controller()} />);
    expect(screen.queryByRole("button", { name: "重启应用" })).toBeNull();
    rerender(<AppUpdateSection c={controller({ installedPendingRestart: true })} />);
    expect(screen.getByRole("button", { name: "重启应用" })).toBeInTheDocument();
  });

  it("更新通道未配置时把可读原因显示在分区里", () => {
    render(
      <AppUpdateSection
        c={controller({
          message: "更新通道未配置：缺少更新清单地址或签名公钥，请检查 plugins.updater 配置",
        })}
      />,
    );
    expect(screen.getByText(/更新通道未配置/)).toBeInTheDocument();
  });

  it("已是最新时显示已读取的当前版本，而不是「尚未读取」", () => {
    render(
      <AppUpdateSection
        c={controller({
          currentVersion: "0.2.4",
          message: "当前已是最新版本",
        })}
      />,
    );
    expect(screen.getByText("0.2.4")).toBeInTheDocument();
    expect(screen.queryByText(/尚未读取/)).toBeNull();
    expect(screen.getByText("当前已是最新版本")).toBeInTheDocument();
  });
});

describe("AppUpdateSection 无回滚点警告与确认", () => {
  it("安装完成待重启且回滚点失败时警告与完整结果都可见", () => {
    const warning = "更新 1.0.0 → 2.0.0 未能记录回滚点：disk full。当前版本没有自动回滚保护。";
    render(
      <AppUpdateSection
        c={controller({
          installedPendingRestart: true,
          message: `更新已安装，请点击「重启应用」完成重启（警告：${warning}）`,
          rollbackWarning: warning,
        })}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("当前版本没有自动回滚保护");
    expect(screen.getByText(/请点击「重启应用」完成重启/)).toHaveTextContent("disk full");
    expect(screen.getByRole("button", { name: "重启应用" })).toBeInTheDocument();
  });

  it("回滚点确认弹窗展示警告，确认后调用无回滚点继续动作", () => {
    const confirm = vi.fn(() => Promise.resolve());
    const warning = "更新 1.0.0 → 2.0.0 未能记录回滚点：disk full。当前版本没有自动回滚保护。";
    render(
      <AppUpdateSection
        c={{
          ...controller({
            message: "回滚点准备失败，已阻止安装",
            rollbackConfirmationOpen: true,
            rollbackWarning: warning,
          }),
          confirmInstallWithoutRollback: confirm,
        }}
      />,
    );

    expect(screen.getByText("未记录更新回滚点，仍要继续更新？")).toBeInTheDocument();
    expect(screen.getByText(/继续安装后如新版本无法启动/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "仍要继续" }));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("持久警告可通过「知道了」清除", () => {
    const dismiss = vi.fn();
    render(
      <AppUpdateSection
        c={{
          ...controller({ rollbackWarning: "上次更新未能记录回滚点" }),
          dismissRollbackWarning: dismiss,
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "知道了" }));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});
