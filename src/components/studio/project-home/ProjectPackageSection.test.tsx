/** FR-TM-02 项目主页评审包 / 项目包入口：按钮、文件选择、stale / notes / errors 与项目 id 展示。 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeFileList } from "../../../../tests/helpers/fake-file-list";
import { ProjectPackageSection } from "./ProjectPackageSection";
import type { ReviewPackageController } from "./hooks/use-review-package-actions";

const controller = vi.hoisted((): { current: ReviewPackageController } => ({
  current: {
    busy: false,
    busyAction: null,
    clearProjectExport: vi.fn(),
    clearProjectImport: vi.fn(),
    clearReviewExport: vi.fn(),
    clearReviewImport: vi.fn(),
    exportProject: vi.fn(() => Promise.resolve()),
    exportReview: vi.fn(() => Promise.resolve()),
    importProject: vi.fn(() => Promise.resolve()),
    importReview: vi.fn(() => Promise.resolve()),
    projectExport: null,
    projectImport: null,
    reviewExport: null,
    reviewImport: null,
  },
}));

vi.mock("./hooks/use-review-package-actions", () => ({
  useReviewPackageActions: () => controller.current,
}));

function idle(): ReviewPackageController {
  return {
    busy: false,
    busyAction: null,
    clearProjectExport: vi.fn(),
    clearProjectImport: vi.fn(),
    clearReviewExport: vi.fn(),
    clearReviewImport: vi.fn(),
    exportProject: vi.fn(() => Promise.resolve()),
    exportReview: vi.fn(() => Promise.resolve()),
    importProject: vi.fn(() => Promise.resolve()),
    importReview: vi.fn(() => Promise.resolve()),
    projectExport: null,
    projectImport: null,
    reviewExport: null,
    reviewImport: null,
  };
}

function pick(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, "files", { configurable: true, value: fakeFileList(file) });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

beforeEach(() => {
  controller.current = idle();
});

afterEach(cleanup);

describe("ProjectPackageSection", () => {
  it("四个入口齐全并接到 controller；导入按钮带 zip accept", () => {
    const { container } = render(<ProjectPackageSection projectId="proj-1" />);
    fireEvent.click(screen.getByRole("button", { name: "导出评审包" }));
    fireEvent.click(screen.getByRole("button", { name: "导出项目包" }));
    expect(controller.current.exportReview).toHaveBeenCalledTimes(1);
    expect(controller.current.exportProject).toHaveBeenCalledTimes(1);

    const inputs = [...container.querySelectorAll<HTMLInputElement>('input[type="file"]')];
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      expect(input.accept).toContain(".zip");
    }
    const [reviewInput, projectInput] = inputs;
    if (reviewInput === undefined || projectInput === undefined) {
      throw new Error("应有两个 zip 文件选择框");
    }
    const reviewFile = new File(["zip"], "review.zip", { type: "application/zip" });
    const projectFile = new File(["zip"], "project.zip", { type: "application/zip" });
    pick(reviewInput, reviewFile);
    pick(projectInput, projectFile);
    expect(controller.current.importReview).toHaveBeenCalledWith(reviewFile);
    expect(controller.current.importProject).toHaveBeenCalledWith(projectFile);
  });

  it("展示导出摘要、stale 旧版提示、notes、逐条 errors 与新项目 id", () => {
    controller.current = {
      ...idle(),
      projectExport: {
        assets: 3,
        fileName: "project-proj-1.zip",
        missingAssets: ["/api/generated/missing.mp4"],
        size: 2048,
      },
      projectImport: {
        assetsWritten: 3,
        missingAssets: [],
        name: "迁入项目",
        projectId: "proj_imported_1",
        warnings: ["导出时部分产物缺失"],
      },
      reviewExport: {
        fileName: "review-proj-1.zip",
        missingAssets: ["/api/generated/sketch.png"],
        size: 1024,
        summary: { characters: 1, frames: 2, shots: 4 },
      },
      reviewImport: {
        applied: { characterVerdicts: 1, script: true, shotRatings: 2, shotVerdicts: 3 },
        errors: [{ id: "shot-9", message: "镜头不存在", section: "shots" }],
        notes: ["剧本评分没有写入通道，已忽略"],
        stale: true,
        warning: "意见对应的是旧版（项目指纹已变化），请核对后再采用",
      },
    };
    render(<ProjectPackageSection projectId="proj-1" />);

    expect(screen.getByTestId("review-export-result").textContent).toContain("review-proj-1.zip");
    expect(screen.getByTestId("review-export-result").textContent).toContain("镜头 4");
    expect(screen.getByTestId("review-export-result").textContent).toContain(
      "/api/generated/sketch.png",
    );

    const importResult = screen.getByTestId("review-import-result").textContent;
    expect(screen.getByTestId("review-import-stale").textContent).toContain("旧版提示");
    expect(importResult).toContain("意见对应的是旧版");
    expect(screen.getByTestId("review-import-notes").textContent).toContain(
      "剧本评分没有写入通道，已忽略",
    );
    expect(screen.getByTestId("review-import-errors").textContent).toContain(
      "shots · shot-9：镜头不存在",
    );
    expect(importResult).toContain("镜头裁决 3 条");

    expect(screen.getByTestId("project-export-result").textContent).toContain("资产 3 个");
    const projectImport = screen.getByTestId("project-import-result").textContent;
    expect(projectImport).toContain("proj_imported_1");
    expect(projectImport).toContain("项目列表已刷新");
    expect(projectImport).toContain("导出时部分产物缺失");
  });

  it("项目导入结果提供打开项目与关闭通知入口", () => {
    const openProject = vi.fn();
    controller.current = {
      ...idle(),
      projectImport: {
        assetsWritten: 1,
        missingAssets: [],
        name: "迁入项目",
        projectId: "proj_imported_1",
        warnings: [],
      },
    };
    render(<ProjectPackageSection onOpenProject={openProject} projectId="proj-1" />);

    fireEvent.click(screen.getByRole("button", { name: "打开项目" }));
    expect(openProject).toHaveBeenCalledWith("proj_imported_1");
    fireEvent.click(screen.getByRole("button", { name: "关闭项目导入结果" }));
    expect(controller.current.clearProjectImport).toHaveBeenCalledTimes(1);
  });

  it("进行中禁用全部动作；无项目时禁用导出但保留导入项目包", () => {
    controller.current = { ...idle(), busy: true, busyAction: "exportReview" };
    const { rerender } = render(<ProjectPackageSection projectId="proj-1" />);
    for (const name of ["导出评审包", "导出项目包"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    expect(screen.getByRole("button", { name: "导入评审意见" })).toBeDisabled();

    controller.current = idle();
    rerender(<ProjectPackageSection projectId={undefined} />);
    expect(screen.getByRole("button", { name: "导出评审包" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "导入项目包" })).not.toBeDisabled();
    expect(screen.getByText(/导出评审包 \/ 项目包需要先打开一个项目/)).toBeTruthy();
  });
});
