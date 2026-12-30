/**
 * 系列组织者行内编辑与删除确认的交互判据：
 * - 改名输入有可访问名称，空名不提交并回滚，失败回滚并显示字段错误；
 * - 删除走二次确认，失败保留对话框并显示原因；
 * - 集元数据非法时长给出校验错误，保存失败回滚草稿。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { EpisodeMetaEditor } from "./EpisodeMetaEditor";
import { InlineRenameInput } from "./InlineRenameInput";
import { SeriesDeleteButton } from "./SeriesDeleteButton";

afterEach(cleanup);

function asInput(el: Element): HTMLInputElement {
  if (!(el instanceof HTMLInputElement)) {
    throw new Error("期望一个输入框");
  }
  return el;
}

describe("InlineRenameInput", () => {
  it("提供可访问名称；空名不提交并恢复原值且给出错误", async () => {
    const onRename = vi.fn(() => Promise.resolve());
    render(
      <InlineRenameInput ariaLabel="系列名称" className="x" onRename={onRename} value="旧名" />,
    );
    const input = asInput(screen.getByLabelText("系列名称"));
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.blur(input);

    expect(await screen.findByRole("alert")).toHaveTextContent("名称不能为空");
    expect(onRename).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(input.value).toBe("旧名");
    });
  });

  it("保存失败回滚到服务端值并显示字段错误", async () => {
    const onRename = vi.fn(() => Promise.reject(new Error("db busy")));
    render(<InlineRenameInput ariaLabel="季名称" className="x" onRename={onRename} value="旧季" />);
    const input = asInput(screen.getByLabelText("季名称"));
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "新季" } });
    fireEvent.blur(input);

    expect(onRename).toHaveBeenCalledWith("新季");
    expect(await screen.findByRole("alert")).toHaveTextContent("db busy");
    await waitFor(() => {
      expect(input.value).toBe("旧季");
    });
  });

  it("保存成功后保留提交的草稿", async () => {
    const onRename = vi.fn(() => Promise.resolve());
    render(<InlineRenameInput ariaLabel="集名称" className="x" onRename={onRename} value="旧集" />);
    const input = asInput(screen.getByLabelText("集名称"));
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "新集" } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(onRename).toHaveBeenCalledWith("新集");
    });
    expect(input.value).toBe("新集");
  });
});

describe("SeriesDeleteButton", () => {
  it("点击删除先弹二次确认，确认后才执行", async () => {
    const onDelete = vi.fn(() => Promise.resolve());
    render(
      <SeriesDeleteButton
        description="将删除该系列及其下内容"
        onDelete={onDelete}
        title="删除此系列？"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    expect(screen.getByText("删除此系列？")).toBeTruthy();
    expect(screen.getByText("将删除该系列及其下内容")).toBeTruthy();
    expect(onDelete).not.toHaveBeenCalled();

    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "删除" }));
    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.queryByText("删除此系列？")).toBeNull();
    });
  });

  it("删除失败保留确认框并显示原因", async () => {
    const onDelete = vi.fn(() => Promise.reject(new Error("网络中断")));
    render(<SeriesDeleteButton description="将删除该季" onDelete={onDelete} title="删除此季？" />);
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "删除" }));

    expect(await screen.findByText(/网络中断/)).toBeTruthy();
    expect(screen.getByText("删除此季？")).toBeTruthy();
  });
});

describe("EpisodeMetaEditor", () => {
  it("非法目标时长显示校验错误且不保存，保留输入供修正", async () => {
    const onSave = vi.fn(() => Promise.resolve());
    render(
      <EpisodeMetaEditor coverUrl={null} onSave={onSave} synopsis="简介" targetDurationSec={120} />,
    );
    const input = asInput(screen.getByLabelText("集目标时长（秒）"));
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.blur(input);

    expect(await screen.findByRole("alert")).toHaveTextContent("目标时长需为正整数");
    expect(onSave).not.toHaveBeenCalled();
    expect(input.value).toBe("0");
  });

  it("保存失败回滚草稿并显示原因", async () => {
    const onSave = vi.fn(() => Promise.reject(new Error("保存失败")));
    render(
      <EpisodeMetaEditor
        coverUrl={null}
        onSave={onSave}
        synopsis="旧简介"
        targetDurationSec={null}
      />,
    );
    const input = asInput(screen.getByLabelText("集简介"));
    fireEvent.change(input, { target: { value: "新简介" } });
    fireEvent.blur(input);

    expect(await screen.findByText(/保存失败/)).toBeTruthy();
    await waitFor(() => {
      expect(input.value).toBe("旧简介");
    });
  });

  it("合法目标时长保存成功", async () => {
    const onSave = vi.fn(() => Promise.resolve());
    render(
      <EpisodeMetaEditor coverUrl={null} onSave={onSave} synopsis="" targetDurationSec={null} />,
    );
    const input = asInput(screen.getByLabelText("集目标时长（秒）"));
    fireEvent.change(input, { target: { value: "90" } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({ targetDurationSec: 90 });
    });
  });
});
