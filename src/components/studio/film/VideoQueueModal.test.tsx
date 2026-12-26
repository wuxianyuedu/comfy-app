/**
 * `VideoQueueModal` —— 队列只读视图的判据（ISSUE #2169，业主拍板）：「批量提交」草稿页签整格撤掉，
 * 因那条通路（每条草稿只有提示词、没有必填 `workflow`）**从来没成功过**，新视频唯一入口是创作台
 * 「视频」模式。这里钉撤掉后的形态：弹窗里不再有该入口（radiogroup / 草稿行 / 提交按钮都没有），队列照常渲染。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { VideoQueueModal } from "../VideoQueueModal";
import type { VideoTask } from "~/lib/media/video-queue-client";

const fetchVideoTasksMock = vi.fn<() => Promise<Array<VideoTask>>>(() => Promise.resolve([]));
vi.mock("~/lib/media/video-queue-client", () => ({
  fetchVideoTasks: () => fetchVideoTasksMock(),
}));

afterEach(cleanup);

function renderModal(onOpenCreateVideo?: () => void) {
  render(<VideoQueueModal onClose={() => undefined} onOpenCreateVideo={onOpenCreateVideo} open />);
}

const oneTask: VideoTask = {
  id: "t1",
  status: "SUCCEEDED",
  prompt: "让镜头慢慢推进",
  workflowName: "t2v-animated",
  video: null,
  error: null,
};

describe("VideoQueueModal：队列只读视图（批量提交已整格撤掉，#2169）", () => {
  it("弹窗里不再有「批量提交」入口 —— 无 radiogroup、无草稿行、无提交按钮", async () => {
    renderModal();
    // 等首轮加载落地，避免「还没渲染完」被误读成「不存在」。
    await expect.poll(() => fetchVideoTasksMock.mock.calls.length).toBeGreaterThan(0);
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByRole("radio", { name: /批量提交/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /开始生成/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /添加一行/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /导入/ })).toBeNull();
  });

  it("队列任务照常渲染（只读视图本身不受撤页签影响）", async () => {
    fetchVideoTasksMock.mockResolvedValueOnce([oneTask]);
    renderModal();
    expect(await screen.findByText("让镜头慢慢推进")).toBeVisible();
    expect(screen.getByText("t2v-animated")).toBeVisible();
    // 详情入口还在（打开片段详情是本弹窗的另一半职责）。
    expect(screen.getByRole("button", { name: "详情" })).toBeVisible();
  });

  it("空队列走 EmptyState：title + description + 可点的「去创作台生成视频」（#6104）", async () => {
    const onOpenCreateVideo = vi.fn();
    renderModal(onOpenCreateVideo);
    expect(await screen.findByText("暂无视频生成任务")).toBeVisible();
    expect(screen.getByText("本队列只显示已提交的 VIDEO 任务。")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "去创作台生成视频" }));
    expect(onOpenCreateVideo).toHaveBeenCalledTimes(1);
  });

  it("「刷新」是 24px 命中区的图标按钮（WCAG 2.5.8，§3.16.2 第 10 条），点击直连 loadTasks", async () => {
    const user = userEvent.setup();
    renderModal();
    await expect.poll(() => fetchVideoTasksMock.mock.calls.length).toBeGreaterThan(0);
    const refresh = screen.getByRole("button", { name: "刷新" });
    // `size="icon-xs"` 档 = size-6 = 24px；不再 `h-auto p-0` 把命中区压成一行文字
    expect(refresh.className).toContain("size-6");
    expect(refresh.className).not.toContain("p-0");
    const callsBefore = fetchVideoTasksMock.mock.calls.length;
    await user.click(refresh);
    await expect.poll(() => fetchVideoTasksMock.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it("TIMEOUT 任务显示「超时」而不是兜底「排队中」，并把超时原因写成错误条", async () => {
    fetchVideoTasksMock.mockResolvedValueOnce([
      { ...oneTask, status: "TIMEOUT", error: "等待首帧超出时限" },
    ]);
    renderModal();
    expect(await screen.findByText("等待首帧超出时限")).toBeVisible();
    expect(screen.getByText("超时")).toBeVisible();
    expect(screen.queryByText("排队中")).toBeNull();
  });

  it("加载失败：说清发生了什么 + 为什么 + 怎么重试，且重试直连 loadTasks", async () => {
    const user = userEvent.setup();
    fetchVideoTasksMock.mockRejectedValueOnce(new Error("连接被拒绝或中断，应用服务可能尚未就绪"));
    renderModal();
    expect(await screen.findByText("读取队列失败")).toBeVisible();
    expect(screen.getByText(/可能原因：应用服务未启动 \/ 网络中断/)).toBeVisible();
    const retry = screen.getByRole("button", { name: "重试" });
    // 重试成功后错误提示被清掉（成功分支 `setError("")`）
    await user.click(retry);
    await expect.poll(() => screen.queryByText("读取队列失败")).toBeNull();
  });
});
