/**
 * 应用更新分区的主次、重启出口与状态读数（#5961）。
 * 判的是用户可见结果：有更新时「下载并更新」是唯一实心主操作，
 * 「重新检测」降为次要；「重启应用」只在安装完成待重启时出现。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReadySettingsPageController } from "../hooks/use-settings-page";

import { AppUpdateSection } from "./AppUpdateSection";

afterEach(cleanup);

type AppUpdateController = Pick<
  ReadySettingsPageController,
  "appUpdate" | "checkAppUpdate" | "installAppUpdate" | "relaunchApp"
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
      version: null,
      ...overrides,
    },
    checkAppUpdate: vi.fn(() => Promise.resolve()),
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
