/**
 * AssetUploadDialog — 手工上传归属弹窗（FR-AL-04）：
 * 公共 / 项目两档、项目档必须选所属项目、分类与子目录随上传参数提交。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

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

function renderDialog(over: Partial<Parameters<typeof AssetUploadDialog>[0]> = {}) {
  const onClose = vi.fn();
  const onConfirm = vi.fn(() => Promise.resolve());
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
    expect(onConfirm).toHaveBeenCalledWith({
      category: "reference",
      projectId: "proj-a",
      scope: "project",
      subdir: "主角",
    });
  });

  it("项目档没有可选项目时给出原因与改选公共资产出口", () => {
    projects = [];
    renderDialog({ scope: "project" });
    expect(screen.getByText(/当前没有可选项目/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "改选公共资产" }));
    expect(screen.queryByText(/当前没有可选项目/)).toBeNull();
  });

  it("公共档直接提交公共归属，分类可切换；上传中禁用提交", () => {
    const { onConfirm } = renderDialog();
    fireEvent.click(screen.getByRole("radio", { name: /公共资产/ }));
    fireEvent.click(screen.getByRole("button", { name: /上传 1 个文件/ }));
    expect(onConfirm).toHaveBeenCalledWith({
      category: "reference",
      scope: "public",
      subdir: null,
    });
    cleanup();
    renderDialog({ uploading: true });
    expect(screen.getByRole("button", { name: /上传中/ })).toBeDisabled();
  });
});
