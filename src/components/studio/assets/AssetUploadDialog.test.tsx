/**
 * AssetUploadDialog — 手工上传归属弹窗（FR-AL-04）：
 * 公共 / 项目两档、项目档必须选所属项目、分类与子目录随上传参数提交；
 * 失败文件保留弹窗并给「重试失败项」，非法子目录提交前拦截。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import type { AssetUploadResult } from "./hooks/use-asset-library";

let projects: Array<{ id: string; name: string }> = [];
vi.mock("~/components/studio/hooks/use-sidebar-projects", () => ({
  useSidebarProjects: () => projects,
}));

import { AssetUploadDialog } from "./AssetUploadDialog";

afterEach(() => {
  cleanup();
  projects = [];
});

const FILES = [new File(["x"], "a.png", { type: "image/png" })];
const OK_RESULT: AssetUploadResult = { failed: [], ok: 1 };

function renderDialog(over: Partial<Parameters<typeof AssetUploadDialog>[0]> = {}) {
  const onClose = vi.fn();
  const onConfirm = vi.fn((_options: unknown, _files: Array<File>): Promise<AssetUploadResult> =>
    Promise.resolve(OK_RESULT),
  );
  render(
    <AssetUploadDialog
      category="reference"
      files={FILES}
      onClose={onClose}
      onConfirm={onConfirm}
      scope="public"
      subdir={null}
      uploading={false}
      {...over}
    />,
  );
  return { onClose, onConfirm };
}

describe("AssetUploadDialog — 项目档上传（FR-AL-04）", () => {
  it("切到项目档未选项目时主按钮禁用；选定项目后带 scope/projectId/category/subdir 提交", () => {
    projects = [{ id: "proj-a", name: "项目 A" }];
    const { onConfirm } = renderDialog({ scope: "project" });
    const submit = screen.getByRole("button", { name: /上传 1 个文件/ });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText("选择所属项目"), { target: { value: "proj-a" } });
    fireEvent.change(screen.getByLabelText("子目录（可选）"), { target: { value: "主角" } });
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(
      {
        category: "reference",
        projectId: "proj-a",
        scope: "project",
        subdir: "主角",
      },
      FILES,
    );
  });

  it("项目档没有可选项目时给出原因与改选公共资产出口", () => {
    projects = [];
    renderDialog({ scope: "project" });
    expect(screen.getByText(/当前没有可选项目/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "改选公共资产" }));
    expect(screen.queryByText(/当前没有可选项目/)).toBeNull();
  });

  it("公共档直接提交公共归属，分类可切换；上传中禁用提交", async () => {
    const { onClose, onConfirm } = renderDialog();
    fireEvent.click(screen.getByRole("radio", { name: /公共资产/ }));
    fireEvent.click(screen.getByRole("button", { name: /上传 1 个文件/ }));
    expect(onConfirm).toHaveBeenCalledWith(
      {
        category: "reference",
        scope: "public",
        subdir: null,
      },
      FILES,
    );
    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    cleanup();
    renderDialog({ uploading: true });
    expect(screen.getByRole("button", { name: /上传中/ })).toBeDisabled();
  });
});

describe("AssetUploadDialog — 失败反馈与重试", () => {
  it("全部失败时保留弹窗、逐条列出失败文件并只重试失败项；重试成功后关窗", async () => {
    const onClose = vi.fn();
    const onConfirm = vi
      .fn()
      .mockResolvedValueOnce({
        failed: [{ index: 0, message: "文件过大", name: "a.png" }],
        ok: 0,
      })
      .mockResolvedValueOnce(OK_RESULT);
    render(
      <AssetUploadDialog
        category="reference"
        files={FILES}
        onClose={onClose}
        onConfirm={onConfirm}
        scope="public"
        subdir={null}
        uploading={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /上传 1 个文件/ }));
    const failures = await screen.findByTestId("asset-upload-failures");
    expect(failures.textContent).toContain("a.png");
    expect(failures.textContent).toContain("文件过大");
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "重试失败项（1 个）" }));
    await vi.waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(2);
    });
    expect(onConfirm.mock.calls[1]?.[1]).toEqual(FILES);
    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("同名文件一个成功一个失败：重试只重发失败下标那一项，不重复上传已成功的同名文件", async () => {
    const first = new File(["a"], "cover.png", { type: "image/png" });
    const second = new File(["b"], "cover.png", { type: "image/png" });
    const onConfirm = vi
      .fn<(_options: unknown, _files: Array<File>) => Promise<AssetUploadResult>>()
      .mockResolvedValueOnce({
        failed: [{ index: 1, message: "文件过大", name: "cover.png" }],
        ok: 1,
      })
      .mockResolvedValueOnce({ failed: [], ok: 1 });
    render(
      <AssetUploadDialog
        category="reference"
        files={[first, second]}
        onClose={vi.fn()}
        onConfirm={onConfirm}
        scope="public"
        subdir={null}
        uploading={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /上传 2 个文件/ }));
    await screen.findByTestId("asset-upload-failures");
    fireEvent.click(screen.getByRole("button", { name: "重试失败项（1 个）" }));
    await vi.waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(2);
    });
    const retried = onConfirm.mock.calls[1]?.[1];
    expect(retried).toHaveLength(1);
    expect(retried?.[0]).toBe(second);
  });

  it("非法子目录在提交前禁用按钮并给出错误提示", () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText("子目录（可选）"), { target: { value: "../逃逸" } });
    expect(screen.getByRole("alert").textContent).toContain("子目录路径不合法");
    expect(screen.getByRole("button", { name: /上传 1 个文件/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("子目录（可选）"), { target: { value: "角色 / 主角" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: /上传 1 个文件/ })).not.toBeDisabled();
  });
});
