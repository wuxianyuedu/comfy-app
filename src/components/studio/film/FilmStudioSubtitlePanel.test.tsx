import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { FilmStudioSubtitlePanel } from "./FilmStudioSubtitlePanel";
import type { FilmStudioController } from "../hooks/use-film-studio.ts";

type PanelController = Parameters<typeof FilmStudioSubtitlePanel>[0]["c"];

function controllerWith(overrides: Partial<PanelController> = {}): PanelController {
  return {
    film: null,
    subtitleItems: [{ end: 2.5, start: 0.5, text: "第一句台词。" }],
    subtitleStyleId: "anime-outline",
    subtitlesLoading: false,
    subtitlesSaved: false,
    subtitlesSaving: false,
    addSubtitleItem: vi.fn(),
    removeSubtitleItem: vi.fn(),
    setSubtitleStyleId: vi.fn(),
    updateSubtitleItem: vi.fn(),
    saveSubtitles: vi.fn(() => Promise.resolve(true)),
    recomposeSubtitles: vi.fn(() => Promise.resolve()),
    realignSubtitles: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
}

afterEach(cleanup);

describe("FilmStudioSubtitlePanel", () => {
  it("可编辑文本与起止时间、增删条目并触发保存 / 重新烧录 / 对齐", () => {
    const c = controllerWith({
      film: {
        bgmName: null,
        error: null,
        finalVideo: "/v.mp4",
        fps: 16,
        framesPerShot: 49,
        id: "f1",
        logs: [],
        progress: 100,
        script: "",
        shots: [],
        size: "1280x720",
        status: "DONE",
        styleSlug: null,
        subtitleOn: true,
        title: "片",
        type: "short_video",
      },
    });
    render(<FilmStudioSubtitlePanel c={c} />);

    expect(screen.getByText(/字幕只来自台词/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("字幕 1 文本"), {
      target: { value: "改后的台词。" },
    });
    expect(c.updateSubtitleItem).toHaveBeenCalledWith(0, { text: "改后的台词。" });
    fireEvent.change(screen.getByLabelText("字幕 1 开始（秒）"), { target: { value: "1.2" } });
    expect(c.updateSubtitleItem).toHaveBeenCalledWith(0, { start: 1.2 });
    fireEvent.change(screen.getByLabelText("字幕 1 结束（秒）"), { target: { value: "3.4" } });
    expect(c.updateSubtitleItem).toHaveBeenCalledWith(0, { end: 3.4 });

    fireEvent.click(screen.getByRole("button", { name: "新增字幕" }));
    expect(c.addSubtitleItem).toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("删除字幕 1"));
    expect(c.removeSubtitleItem).toHaveBeenCalledWith(0);
    fireEvent.click(screen.getByRole("button", { name: "按配音对齐" }));
    expect(c.realignSubtitles).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "保存字幕" }));
    expect(c.saveSubtitles).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "重新烧录字幕" }));
    expect(c.recomposeSubtitles).toHaveBeenCalled();
  });

  it("烧录失败时露出「字幕未烧录」，无字幕时给出空态", () => {
    const c = controllerWith({
      film: {
        bgmName: null,
        error: null,
        finalVideo: "/v.mp4",
        fps: 16,
        framesPerShot: 49,
        id: "f1",
        logs: [],
        progress: 100,
        script: "",
        shots: [],
        size: "1280x720",
        status: "FAILED",
        styleSlug: null,
        subtitleBurnError: "No such filter",
        subtitleOn: true,
        title: "片",
        type: "short_video",
      } satisfies NonNullable<FilmStudioController["film"]>,
      subtitleItems: [],
      subtitlesSaved: true,
    });
    render(<FilmStudioSubtitlePanel c={c} />);
    expect(screen.getByRole("alert")).toHaveTextContent("字幕未烧录：No such filter");
    expect(screen.getByText("暂无字幕：镜头还没有台词。")).toBeInTheDocument();
  });

  it("没有成片时按钮禁用（不能保存空目标）", () => {
    const c = controllerWith({ film: null });
    render(<FilmStudioSubtitlePanel c={c} />);
    expect(screen.getByRole("button", { name: "保存字幕" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "重新烧录字幕" })).toBeDisabled();
  });
});
