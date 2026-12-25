/** 代码成片工作台：成片 / 本次合成视频不默认静音（带声成片可直接听到 aac 音轨）。 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CodeFilmWorkspace } from "~/components/studio/codefilm/CodeFilmWorkspace";
import type {
  CodeFilmDetail,
  CodeFilmWorkspaceController,
} from "~/components/studio/codefilm/hooks/use-codefilm-workspace";
import type { CodeFilm } from "~/server/db/schema";

const controllerRef = vi.hoisted<{ current: CodeFilmWorkspaceController | null }>(() => ({
  current: null,
}));

vi.mock("~/components/studio/codefilm/hooks/use-codefilm-workspace", () => ({
  useCodeFilmWorkspace: () => {
    if (controllerRef.current === null) {
      throw new Error("测试未初始化 CodeFilmWorkspace controller");
    }
    return controllerRef.current;
  },
}));

afterEach(cleanup);

function makeFilm(finalVideo: string | null): CodeFilm {
  return {
    contract: {},
    createdAt: new Date("2026-12-18T00:00:00Z"),
    finalVideo,
    id: "film-1",
    projectId: null,
    title: "配乐片",
    updatedAt: new Date("2026-12-18T00:00:00Z"),
    userId: "user-a",
    version: 1,
  };
}

function makeController(
  finalVideo: string | null = "/api/generated/films/current.mp4",
  overrides: Partial<CodeFilmWorkspaceController> = {},
): CodeFilmWorkspaceController {
  const detail: CodeFilmDetail = { film: makeFilm(finalVideo), renders: [] };
  return {
    adopt: () => Promise.resolve(),
    applyPatch: () => undefined,
    busy: false,
    cancel: () => Promise.resolve(),
    compose: () => Promise.resolve(),
    composed: null,
    createFilm: () => Promise.resolve(),
    detail,
    detailLoading: false,
    draft: "",
    films: [],
    filmsLoading: false,
    issues: [],
    notice: null,
    preview: null,
    quickPreview: () => Promise.resolve(),
    renderShot: () => Promise.resolve(),
    saveDraft: () => Promise.resolve(),
    season: {
      busy: false,
      enqueueEpisode: () => Promise.resolve(),
      enqueueSeason: () => Promise.resolve(),
      episodes: undefined,
      notice: null,
      preview: null,
      previewSeason: () => Promise.resolve(),
      progress: undefined,
      seasonDraft: "",
      seasonId: null,
      seasons: undefined,
      selectSeason: () => undefined,
      selectSeries: () => undefined,
      selectWorkflow: () => undefined,
      seriesId: null,
      seriesList: undefined,
      setSeasonDraft: () => undefined,
      workflowId: null,
      workflows: undefined,
    },
    select: () => undefined,
    selectedId: "film-1",
    setDraft: () => undefined,
    setTitle: () => undefined,
    streamFrames: {},
    title: "配乐片",
    validateDraft: () => Promise.resolve(),
    ...overrides,
  };
}

describe("CodeFilmWorkspace 带声成片播放", () => {
  beforeEach(() => {
    controllerRef.current = makeController();
  });

  it("当前成片 <video> 不带静音属性", () => {
    const { container } = render(<CodeFilmWorkspace />);
    const video = container.querySelector('video[aria-label="当前成片"]');
    expect(video).not.toBeNull();
    expect(video?.hasAttribute("muted")).toBe(false);
  });

  it("本次合成成片 <video> 同样不默认静音", () => {
    controllerRef.current = makeController(null, {
      composed: {
        durationSec: 2,
        outputUrl: "/api/generated/films/composed.mp4",
        path: "/tmp/composed.mp4",
      },
    });
    const { container } = render(<CodeFilmWorkspace />);
    const video = container.querySelector('video[aria-label="合成成片"]');
    expect(video).not.toBeNull();
    expect(video?.hasAttribute("muted")).toBe(false);
  });
});
