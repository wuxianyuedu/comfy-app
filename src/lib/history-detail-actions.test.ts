import { beforeEach, describe, expect, it, vi } from "vitest";

const { taskOpenFolderMutate, revealPathMutate } = vi.hoisted(() => ({
  taskOpenFolderMutate: vi.fn(),
  revealPathMutate: vi.fn(),
}));

vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: {
    task: { openFolder: { mutate: taskOpenFolderMutate } },
    setting: { revealPath: { mutate: revealPathMutate } },
  },
}));

import { revealTaskFolder } from "./history-detail-actions";

describe("revealTaskFolder", () => {
  beforeEach(() => {
    taskOpenFolderMutate.mockReset();
    revealPathMutate.mockReset();
  });

  it("目录不存在时返回 reason", async () => {
    taskOpenFolderMutate.mockResolvedValue({
      opened: false,
      reason: "该任务尚未生成文件目录",
      absolutePath: null,
    });
    const res = await revealTaskFolder("t1");
    expect(res).toEqual({ ok: false, detail: "该任务尚未生成文件目录" });
    expect(revealPathMutate).not.toHaveBeenCalled();
  });

  it("目录存在时调用 revealPath", async () => {
    taskOpenFolderMutate.mockResolvedValue({ opened: true, absolutePath: "D:/out/task1" });
    revealPathMutate.mockResolvedValue({ ok: true, detail: "已打开" });
    const res = await revealTaskFolder("t1");
    expect(revealPathMutate).toHaveBeenCalledWith({ path: "D:/out/task1" });
    expect(res).toEqual({ ok: true, detail: "已打开" });
  });

  it("异常时返回失败文案", async () => {
    taskOpenFolderMutate.mockRejectedValue(new Error("boom"));
    const res = await revealTaskFolder("t1");
    expect(res).toEqual({ ok: false, detail: "boom" });
  });
});
