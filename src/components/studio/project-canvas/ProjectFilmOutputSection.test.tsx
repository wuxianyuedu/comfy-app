// 项目设置「成片规格」展示件：三个下拉 + 实际像素/帧率摘要；选择后回调保存补丁。
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProjectFilmOutputSection } from "./ProjectFilmOutputSection";

afterEach(cleanup);

function renderSection(
  output = { clarity: "1080p", fps: 24, ratio: "16:9 横屏" },
  save = vi.fn(() => Promise.resolve()),
) {
  render(
    <ProjectFilmOutputSection
      state={{
        error: null,
        isLoading: false,
        output,
        save,
        saving: false,
      }}
    />,
  );
  return save;
}

describe("ProjectFilmOutputSection", () => {
  it("渲染比例 / 清晰度 / 输出帧率，并显示实际输出尺寸与帧率", () => {
    renderSection();
    expect(screen.getByText("成片比例")).toBeTruthy();
    expect(screen.getByText("清晰度")).toBeTruthy();
    expect(screen.getByText("输出帧率")).toBeTruthy();
    expect(screen.getByText(/1920×1080 · 24 fps/)).toBeTruthy();
  });

  it("9:16 竖屏项目显示 1080×1920，逐镜按竖屏生成", () => {
    renderSection({ clarity: "1080p", fps: 30, ratio: "9:16 竖屏" });
    expect(screen.getByText(/1080×1920 · 30 fps/)).toBeTruthy();
    expect(screen.getByLabelText("成片比例")).toHaveTextContent("9:16 竖屏");
  });

  it("切换比例后保存补丁（只带改变的字段）", async () => {
    const user = userEvent.setup();
    const save = renderSection();
    await user.click(screen.getByLabelText("成片比例"));
    await user.click(screen.getByRole("option", { name: "9:16 竖屏" }));
    expect(save).toHaveBeenCalledWith({ ratio: "9:16 竖屏" });
  });

  it("读取失败时露出可读错误", () => {
    render(
      <ProjectFilmOutputSection
        state={{
          error: "读取失败",
          isLoading: false,
          output: { clarity: "1080p", fps: 24, ratio: "16:9 横屏" },
          save: vi.fn(() => Promise.resolve()),
          saving: false,
        }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("读取失败");
  });
});
