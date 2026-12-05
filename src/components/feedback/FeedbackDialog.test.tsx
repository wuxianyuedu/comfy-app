/**
 * 反馈弹窗的两步形态（#6107，规范 03 §3.16.2 第 6 条）：第一步只问元信息，
 * 自由文本 + 截图在第二步；元信息缺失时不得进入第二步。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { FeedbackController } from "./hooks/use-feedback-dialog";
import { FeedbackDialog } from "./FeedbackDialog";

function controller(overrides: Partial<FeedbackController> = {}): FeedbackController {
  return {
    addImage: vi.fn(),
    canAddImage: true,
    cli: null,
    close: vi.fn(),
    copyIssueBody: vi.fn(),
    description: "",
    images: [],
    includeDiagnostics: true,
    meta: { area: "", kind: "功能异常", reproducibility: "必现", severity: "一般" },
    openIssuePage: vi.fn(),
    openPublishedIssue: vi.fn(),
    publish: vi.fn(),
    published: null,
    publishing: false,
    removeImage: vi.fn(),
    result: null,
    setDescription: vi.fn(),
    setIncludeDiagnostics: vi.fn(),
    setMeta: vi.fn(),
    submit: vi.fn(),
    submitting: false,
    ...overrides,
  };
}

afterEach(cleanup);

describe("FeedbackDialog 两步：先元信息再自由文本（#6107）", () => {
  it("第一步只有元信息四题，没有描述框；没选界面不能进第二步", () => {
    render(<FeedbackDialog controller={controller()} onClose={vi.fn()} open />);

    for (const label of ["问题发生在哪个界面", "哪类问题", "严重度", "能不能复现"]) {
      expect(screen.getByRole("radiogroup", { name: label })).toBeTruthy();
    }
    expect(screen.queryByLabelText("问题描述")).toBeNull();
    expect(screen.queryByText("截图")).toBeNull();

    const next = screen.getByRole("button", { name: "下一步：填写描述" });
    expect(next.hasAttribute("disabled")).toBe(true);
  });

  it("选了界面后进入第二步：描述 / 截图 / 诊断都在；上一步能回去", () => {
    render(
      <FeedbackDialog
        controller={controller({
          meta: { area: "画布", kind: "功能异常", reproducibility: "必现", severity: "一般" },
        })}
        onClose={vi.fn()}
        open
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "下一步：填写描述" }));
    expect(screen.getByLabelText("问题描述")).toBeTruthy();
    expect(screen.getByText("截图")).toBeTruthy();
    expect(screen.getByText(/附带运行日志诊断包/)).toBeTruthy();
    expect(screen.queryByRole("radiogroup", { name: "问题发生在哪个界面" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "上一步" }));
    expect(screen.getByRole("radiogroup", { name: "问题发生在哪个界面" })).toBeTruthy();
  });

  it("点选元信息把值交给 controller", () => {
    const c = controller();
    render(<FeedbackDialog controller={c} onClose={vi.fn()} open />);

    fireEvent.click(screen.getByRole("radio", { name: "成片" }));
    expect(c.setMeta).toHaveBeenCalledWith({ area: "成片" });
    fireEvent.click(screen.getByRole("radio", { name: "性能卡顿" }));
    expect(c.setMeta).toHaveBeenCalledWith({ kind: "性能卡顿" });
  });
});
