/**
 * 转本地同名冲突对比窗口（ISSUE #5659）：渲染差异、三分支触发、默认不覆盖。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LocalConflictDialog } from "./LocalConflictDialog";
import type { LocalConflict } from "../hooks/use-workflow-actions";

afterEach(cleanup);

function makeConflict(): LocalConflict {
  const template: LocalConflict["template"] = {
    id: "disk-1",
    userId: "user-a",
    name: "image_minimax_h3_image_t2i",
    taskType: "T2I",
    modes: "[]",
    defaultMode: null,
    promptDialect: null,
    origin: "cloud",
    paramMap: null,
    workflowIO: null,
    noteTranslations: null,
    rawJson: null,
    hasRaw: null,
    positions: null,
    sourcePath: "C:/wf/image_minimax_h3_image_t2i.json",
    sourceChecksum: null,
    sourceMtime: null,
    enabled: true,
    createdAt: new Date(0),
  };
  return {
    template,
    diff: {
      hasDifferences: true,
      summary: { taskType: 1, modes: 0, "io-param": 0, "io-wiring": 0, config: 1, raw: 0 },
      differences: [
        { category: "taskType", change: "changed", key: "taskType", left: "T2I", right: "I2I" },
        { category: "config", change: "changed", key: "width", left: "1024", right: "512" },
      ],
    },
  };
}

function renderDialog() {
  const onCancel = vi.fn();
  const onOverwrite = vi.fn();
  const onRename = vi.fn();
  render(
    <LocalConflictDialog
      conflicts={[makeConflict()]}
      name="image_minimax_h3_image_t2i"
      onCancel={onCancel}
      onOverwrite={onOverwrite}
      onRename={onRename}
      open
    />,
  );
  return { onCancel, onOverwrite, onRename };
}

describe("LocalConflictDialog（#5659）", () => {
  it("提示本地已有同名 + 不覆盖默认 + 展示差异表", () => {
    renderDialog();
    expect(screen.getByText("本地已存在同名工作流")).toBeTruthy();
    expect(screen.getByText(/默认不覆盖/)).toBeTruthy();
    expect(screen.getByText(/本地：image_minimax_h3_image_t2i/)).toBeTruthy();
    // 差异行：分类 + 位置 + 两侧值
    expect(screen.getByText("taskType")).toBeTruthy();
    expect(screen.getByText("width")).toBeTruthy();
    expect(screen.getByText("T2I")).toBeTruthy();
    expect(screen.getByText("512")).toBeTruthy();
  });

  it("三分支：取消 / 另存为新名 / 覆盖 各触发对应回调，且实心主按钮是「另存为新名」、覆盖走软底危险档（#5980 P1）", () => {
    const { onCancel, onOverwrite, onRename } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "另存为新名" }));
    expect(onRename).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /覆盖本地同名文件/ }));
    expect(onOverwrite).toHaveBeenCalledTimes(1);

    /* 唯一实心主按钮 = 另存为新名（primary-solid）；不可逆的覆盖是软底 danger，
       不再是这一屏里唯一的红色强调，也不再和主操作等距同行（见危险行分隔）。 */
    expect(screen.getByRole("button", { name: "另存为新名" }).className).toContain(
      "bg-primary-500",
    );
    expect(screen.getByRole("button", { name: /覆盖本地同名文件/ }).className).toContain(
      "bg-destructive/10",
    );
    /* 覆盖文案点明「不可撤销」。 */
    expect(screen.getByText(/覆盖会替换既有本地同名文件并丢失其原有配置/)).toBeTruthy();
  });

  it("无差异时说清「为什么还要选」：两句而非一行灰字（#5980 P2）", () => {
    render(
      <LocalConflictDialog
        conflicts={[]}
        name="image_minimax_h3_image_t2i"
        onCancel={vi.fn()}
        onOverwrite={vi.fn()}
        onRename={vi.fn()}
        open
      />,
    );
    expect(screen.getByText("两份配置一致，没有可对比的差异。")).toBeTruthy();
    expect(screen.getByText(/仍可选「另存为新名」保留两份，或「取消」退出/)).toBeTruthy();
  });
});
