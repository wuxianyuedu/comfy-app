/** 代码成片工作台顶部读数（FR-CF-07）：整片预计与队列读数可见，且随渲染进度变化。 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CodeFilmWorkspace } from "~/components/studio/codefilm/CodeFilmWorkspace";
import type {
  CodeFilmDetail,
  CodeFilmWorkspaceController,
} from "~/components/studio/codefilm/hooks/use-codefilm-workspace";
import { starterCodeFilmContract } from "~/lib/codefilm/starter-contract";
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

function makeFilm(): CodeFilm {
  return {
    contract: {},
    createdAt: new Date("2026-12-26T00:00:00Z"),
    finalVideo: null,
    id: "film-1",
    projectId: null,
    title: "预算片",
    updatedAt: new Date("2026-12-26T00:00:00Z"),
    userId: "user-a",
    version: 1,
  };
}

function renderRow(input: {
  createdAt: Date;
  id: string;
  progress: number;
  shotId: string;
  status: string;
}): CodeFilmDetail["renders"][number] {
  return {
    adoptedAt: null,
    backend: "blender",
    contractHash: "contract-hash",
    createdAt: input.createdAt,
    durationMs: null,
    error: null,
    filmId: "film-1",
    finishedAt: null,
    id: input.id,
    logs: [],
    outputUrl: null,
    progress: input.progress,
    shotId: input.shotId,
    startedAt: null,
    status: input.status,
  };
}

function makeController(
  renders: CodeFilmDetail["renders"],
  streamFrames: CodeFilmWorkspaceController["streamFrames"] = {},
): CodeFilmWorkspaceController {
  const detail: CodeFilmDetail = { film: makeFilm(), renders };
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
    draft: JSON.stringify(starterCodeFilmContract()),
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
    streamFrames,
    title: "预算片",
    validateDraft: () => Promise.resolve(),
  };
}

const RENDERS = [
  renderRow({
    createdAt: new Date("2026-12-26T00:00:01Z"),
    id: "r1",
    progress: 100,
    shotId: "s1",
    status: "DONE",
  }),
  renderRow({
    createdAt: new Date("2026-12-26T00:00:02Z"),
    id: "r2",
    progress: 20,
    shotId: "s2",
    status: "RUNNING",
  }),
];

beforeEach(() => {
  controllerRef.current = makeController(RENDERS);
});

describe("CodeFilmWorkspace 成本与队列读数", () => {
  it("顶部显示整片预计分钟数与队列读数，并随渲染流进度更新", () => {
    const { container, rerender } = render(<CodeFilmWorkspace />);
    const estimate = container.querySelector('[data-testid="codefilm-film-estimate"]');
    const queue = container.querySelector('[data-testid="codefilm-render-queue"]');
    expect(estimate?.textContent).toContain("本片预计");
    expect(estimate?.textContent).toContain("分钟");
    expect(queue?.textContent).toContain("已完成 24 帧");
    expect(queue?.textContent).toContain("进行中 24 帧");
    expect(queue?.textContent).toContain("排队中 0 帧");
    expect(queue?.textContent).toContain("预计剩余 22 秒");
    const before = queue?.textContent ?? "";

    controllerRef.current = makeController(RENDERS, {
      r2: { error: null, outputUrl: null, progress: 90, status: "RUNNING" },
    });
    rerender(<CodeFilmWorkspace />);
    const updated = container.querySelector('[data-testid="codefilm-render-queue"]')?.textContent;
    expect(updated).toContain("进行中 24 帧");
    expect(updated).toContain("预计剩余 3 秒");
    expect(updated).not.toBe(before);
  });
});
