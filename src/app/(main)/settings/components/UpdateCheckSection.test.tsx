/**
 * 本地更新检测分区的触控目标、图标与失败原因（#5961）。
 */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useUpdateCheckStore } from "~/components/update-check/update-check-store";

import { UpdateCheckSection } from "./UpdateCheckSection";

beforeEach(() => {
  useUpdateCheckStore.getState().registerManual(null);
  useUpdateCheckStore.getState().clearDirty();
  useUpdateCheckStore.setState({ checked: false, enabled: true });
});

afterEach(() => {
  cleanup();
  useUpdateCheckStore.getState().registerManual(null);
  useUpdateCheckStore.getState().clearDirty();
});

describe("UpdateCheckSection 的手动检测（#5961）", () => {
  it("手动检测是至少 28px 的独立按钮，并用刷新图标", () => {
    render(<UpdateCheckSection />);
    const button = screen.getByRole("button", { name: "立即检测本地更新" });
    expect(button.className).toContain("h-7");
    expect(button.querySelector(".lucide-refresh-cw")).not.toBeNull();
  });

  it("检测服务未注册时说清原因", async () => {
    const user = userEvent.setup();
    render(<UpdateCheckSection />);
    await user.click(screen.getByRole("button", { name: "立即检测本地更新" }));
    expect(await screen.findByText(/检测服务未注册/)).toBeInTheDocument();
  });

  it("检测返回未就绪时说明基线/请求条件", async () => {
    const user = userEvent.setup();
    useUpdateCheckStore.getState().registerManual(() => Promise.resolve(false));
    render(<UpdateCheckSection />);
    await user.click(screen.getByRole("button", { name: "立即检测本地更新" }));
    expect(await screen.findByText(/尚未建立基线或请求失败/)).toBeInTheDocument();
  });

  it("从未检测过显示「尚未检测」，不冒充「未检测到需重启的改动」（#6116）", () => {
    render(<UpdateCheckSection />);
    expect(screen.getByText("尚未检测")).toBeInTheDocument();
    expect(screen.queryByText("未检测到需重启的改动")).toBeNull();
  });

  it("检测中显示「检测中…」", () => {
    useUpdateCheckStore.setState({ checking: true, checked: false });
    render(<UpdateCheckSection />);
    expect(screen.getByText("检测中…")).toBeInTheDocument();
    useUpdateCheckStore.setState({ checking: false });
  });

  it("检测过一次且无改动后才显示「未检测到需重启的改动」", () => {
    useUpdateCheckStore.getState().applyResult([], false);
    render(<UpdateCheckSection />);
    expect(screen.getByText("未检测到需重启的改动")).toBeInTheDocument();
  });

  it("关闭运行期检测后单独一档，不继续显示检测结论（#6116）", () => {
    useUpdateCheckStore.getState().applyResult([], false);
    useUpdateCheckStore.getState().setEnabled(false);
    render(<UpdateCheckSection />);
    expect(screen.getByText("已关闭运行期检测")).toBeInTheDocument();
    expect(screen.queryByText("未检测到需重启的改动")).toBeNull();
    useUpdateCheckStore.getState().setEnabled(true);
  });

  it("检测成功时显示脏态结果", async () => {
    const user = userEvent.setup();
    useUpdateCheckStore.getState().registerManual(() => {
      useUpdateCheckStore.getState().applyResult([], true);
      return Promise.resolve(true);
    });
    render(<UpdateCheckSection />);
    await user.click(screen.getByRole("button", { name: "立即检测本地更新" }));
    expect(await screen.findByText("存在需重启的改动")).toBeInTheDocument();
  });
});
