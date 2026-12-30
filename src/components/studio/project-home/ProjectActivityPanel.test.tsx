/** 活动流视图（ ）：加载 / 失败重试 / 空记录三态、本地时间与未知事件兜底。 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { formatLocalStamp } from "~/lib/time-format";

const mocks = vi.hoisted(() => ({ fetchProjectActivity: vi.fn() }));
vi.mock("~/lib/production/activity-client", () => ({
  fetchProjectActivity: mocks.fetchProjectActivity,
}));

import { ProjectActivityPanel } from "./ProjectActivityPanel";

afterEach(() => {
  cleanup();
  mocks.fetchProjectActivity.mockReset();
});

describe("ProjectActivityPanel", () => {
  it("无项目不渲染；有项目显示保存事件与本地时间", async () => {
    const { container, rerender } = render(<ProjectActivityPanel />);
    expect(container.firstChild).toBeNull();

    const createdAt = "2026-11-27T10:00:00.000Z";
    mocks.fetchProjectActivity.mockResolvedValue({
      error: null,
      items: [
        {
          event: "project_content_saved",
          id: "a1",
          createdAt,
          source: "d-win",
        },
      ],
      ok: true,
    });
    rerender(<ProjectActivityPanel projectId="proj_1" />);
    expect(await screen.findByText("保存了剧本 / 角色 / 分镜")).toBeTruthy();
    expect(screen.getByText(formatLocalStamp(createdAt).slice(0, 16))).toBeTruthy();
    expect(screen.getByText("来源 d-win")).toBeTruthy();
  });

  it("加载中显示骨架，不冒充没有记录", () => {
    mocks.fetchProjectActivity.mockReturnValue(new Promise<void>(() => undefined));
    const { container } = render(<ProjectActivityPanel projectId="proj_1" />);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText("还没有保存记录。")).toBeNull();
  });

  it("读取失败显示原因并可重试，成功后清掉错误", async () => {
    mocks.fetchProjectActivity.mockResolvedValueOnce({
      error: "活动流读取失败（HTTP 500）。",
      items: [],
      ok: false,
    });
    mocks.fetchProjectActivity.mockResolvedValueOnce({
      error: null,
      items: [],
      ok: true,
    });
    render(<ProjectActivityPanel projectId="proj_1" />);

    expect(await screen.findByText("活动流读取失败（HTTP 500）。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("还没有保存记录。")).toBeTruthy();
    expect(mocks.fetchProjectActivity).toHaveBeenCalledTimes(2);
  });

  it("空记录显示空态；未知事件用中文兜底", async () => {
    mocks.fetchProjectActivity.mockResolvedValueOnce({ error: null, items: [], ok: true });
    const { rerender } = render(<ProjectActivityPanel projectId="proj_1" />);
    expect(await screen.findByText("还没有保存记录。")).toBeTruthy();

    mocks.fetchProjectActivity.mockResolvedValueOnce({
      error: null,
      items: [
        {
          createdAt: "2026-11-27T10:00:00.000Z",
          event: "unknown_event",
          id: "a2",
        },
      ],
      ok: true,
    });
    rerender(<ProjectActivityPanel projectId="proj_2" />);
    expect(await screen.findByText("其他活动")).toBeTruthy();
  });
});
