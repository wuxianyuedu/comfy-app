import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CopyTextButton } from "./CopyTextButton";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CopyTextButton", () => {
  it("复制成功给可读反馈", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<CopyTextButton label="复制回复" text="你好" />);
    fireEvent.click(screen.getByRole("button", { name: "复制回复" }));
    expect(await screen.findByText("已复制")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("你好");
  });

  it("剪贴板失败给可读提示，不伪装已复制", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    render(<CopyTextButton label="复制请求" text="{}" />);
    fireEvent.click(screen.getByRole("button", { name: "复制请求" }));
    expect(await screen.findByText("复制失败")).toBeTruthy();
    expect(screen.queryByText("已复制")).toBeNull();
  });
});
