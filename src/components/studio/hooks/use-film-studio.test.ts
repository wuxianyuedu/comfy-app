// @vitest-environment jsdom
// 成片工作室逻辑层单测：hook 只经由 vanillaApi 发请求，故整体替换该模块。
// 断言的是**编排行为**（轮询启停、脚本为空时短路、BGM 上传的错误通道），
// 而不是 tRPC 本身。

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { Mock } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchBgmLibrary, uploadBgm } from "~/lib/film/bgm-client";
import { vanillaApi } from "~/trpc/vanilla";

import { FILM_SIZE } from "../film/film-studio-config";
import { useFilmStudio } from "./use-film-studio";

const toast = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  toast: vi.fn(),
  loading: vi.fn(),
  update: vi.fn(),
  dismiss: vi.fn(),
};

vi.mock("../panels/ToastProvider", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory55(() => toast),
);

vi.mock("~/lib/film/bgm-client", () => ({
  fetchBgmLibrary: vi.fn(),
  uploadBgm: vi.fn(),
}));

/* Phase 5：hook 会读活跃项目镜头（getActiveId + fetchProduction）。默认无活跃项目
 * （回落剧本模式，既有 create() 用例行为不变）；来源相关用例在用例内改写返回值。 */
const getActiveIdMock = vi.hoisted(() => vi.fn<() => string | null>(() => null));
const fetchProductionMock = vi.hoisted(() =>
  vi.fn<(id: string) => Promise<unknown>>(() => Promise.resolve(null)),
);
vi.mock("~/lib/project-canvas/canvas-store", () => ({
  getActiveId: getActiveIdMock,
}));
vi.mock("~/lib/production/production-client", () => ({
  fetchProduction: fetchProductionMock,
}));

vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: {
    skill: { list: { query: vi.fn() } },
    film: {
      list: { query: vi.fn() },
      detail: { query: vi.fn() },
      lipSyncWorkflows: { query: vi.fn() },
      create: { mutate: vi.fn() },
      createFromProject: { mutate: vi.fn() },
      start: { mutate: vi.fn() },
      cancel: { mutate: vi.fn() },
      compose: { mutate: vi.fn() },
      subtitles: { query: vi.fn() },
      saveSubtitles: { mutate: vi.fn() },
      composeSubtitles: { mutate: vi.fn() },
    },
    workflow: { list: { query: vi.fn() } },
  },
}));

const mockedUpload = vi.mocked(uploadBgm);
const mockedLibrary = vi.mocked(fetchBgmLibrary);

/* tRPC 的 resolver 类型是 Resolver<...>（不是 vi.Mock），测试里按 Mock 取用。
 * 模块工厂已用 vi.fn() 替换该客户端；这里先按运行期判据确认拿到的是 mock，再收窄成 Mock。 */
function isMock(fn: unknown): fn is Mock {
  return typeof fn === "function" && "mock" in fn;
}

const mockOf = (fn: unknown): Mock => {
  if (!isMock(fn)) {
    throw new Error("vanillaApi 的出口应已被 vi.mock 替换成 vi mock");
  }
  return fn;
};

const vanilla = {
  skill: { list: { query: mockOf(vanillaApi.skill.list.query) } },
  workflow: { list: { query: mockOf(vanillaApi.workflow.list.query) } },
  film: {
    list: { query: mockOf(vanillaApi.film.list.query) },
    detail: { query: mockOf(vanillaApi.film.detail.query) },
    lipSyncWorkflows: { query: mockOf(vanillaApi.film.lipSyncWorkflows.query) },
    create: { mutate: mockOf(vanillaApi.film.create.mutate) },
    createFromProject: {
      mutate: mockOf(vanillaApi.film.createFromProject.mutate),
    },
    start: { mutate: mockOf(vanillaApi.film.start.mutate) },
    cancel: { mutate: mockOf(vanillaApi.film.cancel.mutate) },
    compose: { mutate: mockOf(vanillaApi.film.compose.mutate) },
    subtitles: { query: mockOf(vanillaApi.film.subtitles.query) },
    saveSubtitles: { mutate: mockOf(vanillaApi.film.saveSubtitles.mutate) },
    composeSubtitles: { mutate: mockOf(vanillaApi.film.composeSubtitles.mutate) },
  },
};

/** 一条处于生成中的成片（触发轮询） */
function runningFilm(id = "f-1") {
  return {
    id,
    title: "未命名成片",
    script: "s",
    type: "short_video",
    styleSlug: null,
    size: "1280x720",
    fps: 16,
    framesPerShot: 49,
    subtitleOn: true,
    bgmName: null,
    /* SAFETY: 类型断言已复核 */
    status: "GENERATING" as const,
    progress: 10,
    finalVideo: null,
    error: null,
    logs: null,
    shots: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.clearAllTimers();
  // 默认无活跃项目 → 回落剧本模式（既有 create() 用例不受来源逻辑影响）。
  getActiveIdMock.mockReturnValue(null);
  fetchProductionMock.mockResolvedValue(null);
  vanilla.skill.list.query.mockResolvedValue({ skills: [] });
  vanilla.workflow.list.query.mockResolvedValue([]);
  vanilla.film.list.query.mockResolvedValue({
    films: [],
    ffmpegAvailable: true,
  });
  vanilla.film.detail.query.mockResolvedValue({ film: runningFilm() });
  vanilla.film.lipSyncWorkflows.query.mockResolvedValue({
    workflows: [{ id: "wf-lip", name: "口型工作流" }],
  });
  vanilla.film.create.mutate.mockResolvedValue({ id: "f-1" });
  vanilla.film.createFromProject.mutate.mockResolvedValue({ id: "f-1" });
  vanilla.film.start.mutate.mockResolvedValue({ ok: true });
  vanilla.film.cancel.mutate.mockResolvedValue({ ok: true });
  vanilla.film.compose.mutate.mockResolvedValue({ ok: true });
  vanilla.film.subtitles.query.mockResolvedValue({
    items: [],
    styleId: "anime-outline",
    saved: false,
    burnError: null,
  });
  vanilla.film.saveSubtitles.mutate.mockResolvedValue({ ok: true });
  vanilla.film.composeSubtitles.mutate.mockResolvedValue({ ok: true, error: null });
  mockedLibrary.mockResolvedValue([]);
});

afterEach(cleanup);

describe("useFilmStudio", () => {
  it("挂载即拉取技能与近期成片，并带上 ffmpeg 可用性", async () => {
    renderHook(() => useFilmStudio());
    await expect.poll(() => vanilla.skill.list.query).toHaveBeenCalled();
    expect(vanilla.film.list.query).toHaveBeenCalled();
  });

  it("元信息拉取失败不影响成片生成（静默，不弹错误）", async () => {
    vanilla.film.list.query.mockRejectedValue(new Error("500"));
    renderHook(() => useFilmStudio());
    await expect.poll(() => vanilla.skill.list.query).toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("脚本为空时直接短路：不发请求、提示请先输入剧本", async () => {
    const { result } = renderHook(() => useFilmStudio());
    act(() => {
      result.current.setScript("   ");
    });
    await act(async () => {
      await result.current.create();
    });
    expect(vanilla.film.create.mutate).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("请先输入剧本或创意");
  });

  it("一键成片：create → start → 拉详情 → 成功提示", async () => {
    const { result } = renderHook(() => useFilmStudio());
    await act(async () => {
      await result.current.create();
    });
    expect(vanilla.film.create.mutate).toHaveBeenCalledWith(
      /* 尺寸下发的是尺寸表达（比例 + 分辨率），不再是 "WxH" 字符串。 */
      expect.objectContaining({
        title: "未命名成片",
        size: FILM_SIZE,
        fps: 24,
        framesPerShot: 49,
      }),
    );
    expect(vanilla.film.start.mutate).toHaveBeenCalledWith({ id: "f-1" });
    expect(vanilla.film.detail.query).toHaveBeenCalledWith({ id: "f-1" });
    expect(toast.success).toHaveBeenCalledWith("已启动一键成片，正在逐镜生成…");
    // 生成中 → running 为真（决定进度条与「取消」按钮）
    expect(result.current.running).toBe(true);
  });

  it("workflow.list 返回 { workflows } 对象时仍填充视频 / 图类工作流下拉", async () => {
    vanilla.workflow.list.query.mockResolvedValue({
      workflows: [
        { id: "wf-v", name: "视频工作流", typeCategory: "video" },
        { id: "wf-i", name: "图类工作流", typeCategory: "image" },
      ],
    });
    const { result } = renderHook(() => useFilmStudio());
    await expect.poll(() => result.current.videoWorkflows.length).toBe(1);
    expect(result.current.videoWorkflows[0]).toEqual({ id: "wf-v", name: "视频工作流" });
    expect(result.current.imageWorkflows[0]).toEqual({ id: "wf-i", name: "图类工作流" });
  });

  it("选择口型工作流后随 create / createFromProject 下发", async () => {
    const { result } = renderHook(() => useFilmStudio());
    await expect.poll(() => result.current.lipSyncWorkflows.length).toBe(1);
    act(() => {
      result.current.setLipSyncWorkflowId("wf-lip");
    });
    await act(async () => {
      await result.current.create();
    });
    expect(vanilla.film.create.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ lipSyncWorkflowId: "wf-lip" }),
    );
    getActiveIdMock.mockReturnValue("proj_9");
    fetchProductionMock.mockResolvedValue({ shots: [{ id: "a" }] });
    const second = renderHook(() => useFilmStudio());
    await expect.poll(() => second.result.current.shotSource).toBe("project");
    act(() => {
      second.result.current.setLipSyncWorkflowId("wf-lip");
    });
    await act(async () => {
      await second.result.current.createFromProject();
    });
    expect(vanilla.film.createFromProject.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ lipSyncWorkflowId: "wf-lip" }),
    );
  });

  it("create 失败：错误走 toast，loading 收敛回 false", async () => {
    vanilla.film.create.mutate.mockRejectedValue(new Error("配额不足"));
    const { result } = renderHook(() => useFilmStudio());
    await act(async () => {
      await result.current.create();
    });
    expect(toast.error).toHaveBeenCalledWith("配额不足");
    expect(result.current.loading).toBe(false);
  });

  it("create 抛非 Error 时用兜底文案（失败路径必须有可读出口）", async () => {
    vanilla.film.create.mutate.mockRejectedValue("boom");
    const { result } = renderHook(() => useFilmStudio());
    await act(async () => {
      await result.current.create();
    });
    expect(toast.error).toHaveBeenCalledWith("启动失败");
  });

  it("生成中进行中时启动轮询，完成后停止（不泄漏 interval）", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vanilla.film.detail.query.mockResolvedValueOnce({ film: runningFilm() }).mockResolvedValue({
        film: { ...runningFilm(), status: "DONE", finalVideo: "/v.mp4" },
      });
      const { result } = renderHook(() => useFilmStudio());
      await act(async () => {
        await result.current.create();
      });
      expect(result.current.running).toBe(true);

      // 推进一次轮询周期：详情回包变成 DONE → 停止轮询
      act(() => {
        vi.advanceTimersByTime(3100);
      });
      await waitFor(() => {
        expect(result.current.running).toBe(false);
      });

      const callsAfterDone = vanilla.film.detail.query.mock.calls.length;
      act(() => {
        vi.advanceTimersByTime(9000);
      });
      // 停止后不再继续拉详情
      expect(vanilla.film.detail.query.mock.calls.length).toBe(callsAfterDone);
    } finally {
      vi.useRealTimers();
    }
  });

  it("取消：先 cancel 再拉详情，并给出「已取消」提示", async () => {
    const { result } = renderHook(() => useFilmStudio());
    await act(async () => {
      await result.current.create();
    });
    await act(async () => {
      await result.current.cancel();
    });
    expect(vanilla.film.cancel.mutate).toHaveBeenCalledWith({ id: "f-1" });
    expect(toast.info).toHaveBeenCalledWith("已取消");
  });

  it("BGM 上传成功：写入文件名 + 成功提示", async () => {
    mockedUpload.mockResolvedValue("bgm.mp3");
    const { result } = renderHook(() => useFilmStudio());
    await act(async () => {
      await result.current.uploadBgmFile(new File(["x"], "bgm.mp3"));
    });
    expect(result.current.bgmName).toBe("bgm.mp3");
    expect(toast.success).toHaveBeenCalledWith("背景音乐已上传");
  });

  it("BGM 上传失败：错误走 toast，不把 bgmName 写成 undefined", async () => {
    mockedUpload.mockRejectedValue(new Error("音频大小不能超过 100MB"));
    const { result } = renderHook(() => useFilmStudio());
    await act(async () => {
      await result.current.uploadBgmFile(new File(["x"], "x.wav"));
    });
    expect(toast.error).toHaveBeenCalledWith("音频大小不能超过 100MB");
    expect(result.current.bgmName).toBeNull();
  });

  it("未启动成片时 cancel / recompose 是空操作（不发请求）", async () => {
    const { result } = renderHook(() => useFilmStudio());
    await act(async () => {
      await result.current.cancel();
      await result.current.recompose();
    });
    expect(vanilla.film.cancel.mutate).not.toHaveBeenCalled();
    expect(vanilla.film.compose.mutate).not.toHaveBeenCalled();
  });

  it("有活跃项目镜头时默认切到「项目镜头」来源", async () => {
    getActiveIdMock.mockReturnValue("proj_1");
    fetchProductionMock.mockResolvedValue({
      shots: [{ id: "a" }, { id: "b" }],
    });
    const { result } = renderHook(() => useFilmStudio());
    await expect.poll(() => result.current.shotSource).toBe("project");
    expect(result.current.projectShotCount).toBe(2);
  });

  it("显式 projectId 优先于全局活跃项目（隐藏页签不串项目）", async () => {
    getActiveIdMock.mockReturnValue("proj_global");
    fetchProductionMock.mockResolvedValue({ shots: [{ id: "a" }] });
    const { result } = renderHook(() => useFilmStudio("proj_tab"));
    await expect.poll(() => fetchProductionMock).toHaveBeenCalledWith("proj_tab");
    await expect.poll(() => result.current.projectShotCount).toBe(1);
    expect(fetchProductionMock).not.toHaveBeenCalledWith("proj_global");
  });

  it("无活跃项目 / 无镜头时回落剧本模式", async () => {
    const { result } = renderHook(() => useFilmStudio());
    await expect.poll(() => vanilla.skill.list.query).toHaveBeenCalled();
    expect(result.current.shotSource).toBe("script");
    expect(result.current.projectShotCount).toBe(0);
  });

  it("createFromProject：用项目镜头 create→start→拉详情 + 成功提示", async () => {
    getActiveIdMock.mockReturnValue("proj_9");
    fetchProductionMock.mockResolvedValue({ shots: [{ id: "a" }] });
    const { result } = renderHook(() => useFilmStudio());
    await expect.poll(() => result.current.shotSource).toBe("project");

    await act(async () => {
      await result.current.createFromProject();
    });

    const called: unknown = vanilla.film.createFromProject.mutate.mock.calls[0]?.[0];
    expect(called).toMatchObject({ projectId: "proj_9" });
    expect(called).not.toHaveProperty("size");
    expect(called).not.toHaveProperty("fps");
    expect(called).not.toHaveProperty("framesPerShot");
    expect(vanilla.film.create.mutate).not.toHaveBeenCalled();
    expect(vanilla.film.start.mutate).toHaveBeenCalledWith({ id: "f-1" });
    expect(vanilla.film.detail.query).toHaveBeenCalledWith({ id: "f-1" });
    expect(toast.success).toHaveBeenCalledWith("已用项目镜头启动成片，正在逐镜生成…");
  });

  it("createFromProject 无镜头时短路：不发请求、提示回工坊产镜头", async () => {
    // 默认无活跃项目（beforeEach）→ projectShotCount 0。
    const { result } = renderHook(() => useFilmStudio());
    await act(async () => {
      await result.current.createFromProject();
    });
    expect(vanilla.film.createFromProject.mutate).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("当前项目还没有镜头，请先在工坊产出镜头");
  });
});

describe("useFilmStudio · 字幕校对", () => {
  it("成片就绪后拉取字幕；保存与重新烧录分别走 saveSubtitles / composeSubtitles", async () => {
    vanilla.film.detail.query.mockResolvedValue({
      film: { ...runningFilm(), status: "DONE", finalVideo: "/v.mp4" },
    });
    vanilla.film.subtitles.query.mockResolvedValue({
      items: [{ end: 2, start: 0, text: "第一句。" }],
      styleId: "anime-outline",
      saved: false,
      burnError: null,
    });
    const { result } = renderHook(() => useFilmStudio());
    await act(async () => {
      await result.current.create();
    });
    await expect.poll(() => result.current.subtitleItems.length).toBe(1);
    expect(result.current.subtitleItems[0]?.text).toBe("第一句。");

    act(() => {
      result.current.updateSubtitleItem(0, { text: "改过的台词" });
    });
    await act(async () => {
      await result.current.saveSubtitles();
    });
    expect(vanilla.film.saveSubtitles.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "f-1",
        items: [{ end: 2, start: 0, text: "改过的台词" }],
        styleId: "anime-outline",
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("字幕已保存");

    await act(async () => {
      await result.current.recomposeSubtitles();
    });
    expect(vanilla.film.composeSubtitles.mutate).toHaveBeenCalledWith({ id: "f-1" });
    expect(toast.info).toHaveBeenCalledWith("字幕已重新烧录");
  });
});

describe("useFilmStudio · BGM 曲库与参数", () => {
  it("选曲 / 音量 / 淡入淡出 / 循环随 create 下发，上传后刷新曲库", async () => {
    mockedUpload.mockResolvedValue("bgm-1_主题.mp3");
    mockedLibrary.mockResolvedValue([
      {
        id: "preset:dusk",
        ref: "preset:dusk",
        name: "dusk",
        label: "程序化配乐 · 黄昏",
        source: "preset",
        durationSec: 12,
        tags: ["程序化"],
        loop: true,
        loopStartSec: 0,
        loopEndSec: 12,
      },
    ]);
    const { result } = renderHook(() => useFilmStudio());
    await expect.poll(() => mockedLibrary).toHaveBeenCalled();
    act(() => {
      result.current.setBgmName("preset:dusk");
      result.current.setBgmVolume(0.6);
      result.current.setBgmFadeIn(1.5);
      result.current.setBgmFadeOut(2);
      result.current.setBgmLoop(false);
    });
    await act(async () => {
      await result.current.create();
    });
    expect(vanilla.film.create.mutate).toHaveBeenCalledWith(
      expect.objectContaining({
        bgmName: "preset:dusk",
        bgmVolume: 0.6,
        bgmFadeIn: 1.5,
        bgmFadeOut: 2,
        bgmLoop: false,
      }),
    );
    await act(async () => {
      await result.current.uploadBgmFile(new File(["x"], "主题.mp3"));
    });
    expect(result.current.bgmName).toBe("bgm-1_主题.mp3");
    expect(mockedLibrary).toHaveBeenCalledTimes(2);
  });
});
