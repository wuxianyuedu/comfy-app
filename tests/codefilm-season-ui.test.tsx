/** FR-CF-08 季度入口：工作台拆集表渲染、逐集入队回调，以及 controller 调客户端封装。 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CodeFilmWorkspace } from "~/components/studio/codefilm/CodeFilmWorkspace";
import type { CodeFilmWorkspaceController } from "~/components/studio/codefilm/hooks/use-codefilm-workspace";
import type { CodeFilmSeasonController } from "~/components/studio/codefilm/hooks/use-codefilm-season";
import { useCodeFilmSeason } from "~/components/studio/codefilm/hooks/use-codefilm-season";
import type { SeasonPreviewResult } from "~/lib/codefilm/codefilm-client";

const controllerRef = vi.hoisted<{ current: CodeFilmWorkspaceController | null }>(() => ({
  current: null,
}));
const client = vi.hoisted(() => ({ previewSeason: vi.fn(), renderSeason: vi.fn() }));
const backend = vi.hoisted(() => ({ mutationCalls: [] as Array<unknown> }));

vi.mock("~/components/studio/codefilm/hooks/use-codefilm-workspace", () => ({
  useCodeFilmWorkspace: () => {
    if (controllerRef.current === null) {
      throw new Error("测试未初始化 CodeFilmWorkspace controller");
    }
    return controllerRef.current;
  },
}));

vi.mock("~/lib/codefilm/codefilm-client", () => ({
  previewSeason: client.previewSeason,
  renderSeason: client.renderSeason,
}));

vi.mock("~/trpc/react", () => ({
  useTRPC: () =>
    new Proxy(
      {},
      {
        get: (_target, domain: string) =>
          new Proxy(
            {},
            {
              get: (_target2, proc: string) => ({
                mutationOptions: (opts: Record<string, unknown>) => ({
                  ...opts,
                  mutationFn: (vars: unknown) => {
                    backend.mutationCalls.push(vars);
                    return Promise.resolve({
                      enqueued: 1,
                      invalid: 0,
                      skippedActive: 0,
                      skippedSucceeded: 1,
                    });
                  },
                }),
                queryFilter: (input?: unknown) => ({ queryKey: [domain, proc, input] }),
                queryOptions: (input?: unknown) => ({
                  queryFn: () =>
                    Promise.resolve(
                      domain === "workflow" && proc === "list" ? { workflows: [] } : [],
                    ),
                  queryKey: [domain, proc, input],
                }),
              }),
            },
          ),
      },
    ),
}));

afterEach(cleanup);

const PREVIEW: SeasonPreviewResult = {
  episodes: [
    {
      endFrame: 24,
      episodeNumber: 1,
      issues: [],
      ok: true,
      shots: 2,
      startFrame: 0,
      title: "雨夜 · 启程",
      totalFrames: 24,
    },
    {
      endFrame: 48,
      episodeNumber: 2,
      issues: [],
      ok: true,
      shots: 1,
      startFrame: 24,
      title: "雨夜 · 雨中",
      totalFrames: 48,
    },
  ],
  issues: [],
};

function makeSeasonController(
  overrides: Partial<CodeFilmSeasonController> = {},
): CodeFilmSeasonController {
  return {
    busy: false,
    enqueueEpisode: vi.fn(() => Promise.resolve()),
    enqueueSeason: vi.fn(() => Promise.resolve()),
    episodes: [
      {
        coverUrl: null,
        createdAt: new Date("2026-12-21T00:00:00Z"),
        delivery: null,
        episodeNumber: 1,
        id: "ep-1",
        projectId: "proj-1",
        seasonId: "season-1",
        status: "draft",
        synopsis: "",
        targetDurationSec: null,
        title: "启程",
        updatedAt: new Date("2026-12-21T00:00:00Z"),
      },
      {
        coverUrl: null,
        createdAt: new Date("2026-12-21T00:00:00Z"),
        delivery: null,
        episodeNumber: 2,
        id: "ep-2",
        projectId: "proj-2",
        seasonId: "season-1",
        status: "draft",
        synopsis: "",
        targetDurationSec: null,
        title: "雨中",
        updatedAt: new Date("2026-12-21T00:00:00Z"),
      },
    ],
    notice: null,
    preview: PREVIEW,
    previewSeason: vi.fn(() => Promise.resolve()),
    progress: [
      {
        done: 1,
        episodeId: "ep-1",
        episodeNumber: 1,
        failed: 0,
        pending: 0,
        running: 1,
        title: "启程",
        total: 2,
      },
    ],
    seasonDraft: '{"meta":{"title":"雨夜"},"episodes":[]}',
    seasonId: "season-1",
    seasons: undefined,
    selectSeason: vi.fn(),
    selectSeries: vi.fn(),
    selectWorkflow: vi.fn(),
    seriesId: "series-1",
    seriesList: undefined,
    setSeasonDraft: vi.fn(),
    workflowId: "wf-1",
    workflows: [{ id: "wf-1", name: "默认工作流" }],
    ...overrides,
  };
}

function makeWorkspaceController(
  season: Partial<CodeFilmSeasonController> = {},
): CodeFilmWorkspaceController {
  return {
    adopt: () => Promise.resolve(),
    applyPatch: () => undefined,
    busy: false,
    cancel: () => Promise.resolve(),
    compose: () => Promise.resolve(),
    composed: null,
    createFilm: () => Promise.resolve(),
    detail: undefined,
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
    season: makeSeasonController(season),
    select: () => undefined,
    selectedId: null,
    setDraft: () => undefined,
    setTitle: () => undefined,
    streamFrames: {},
    title: "",
    validateDraft: () => Promise.resolve(),
  };
}

describe("FR-CF-08 工作台季页签", () => {
  beforeEach(() => {
    controllerRef.current = makeWorkspaceController();
  });

  it("渲染拆集表：集号 / 标题 / 帧区间 / 引用校验结果 / 进度，点单集入队调 controller", () => {
    const { getByRole, getByText } = render(<CodeFilmWorkspace />);
    fireEvent.click(getByRole("tab", { name: "季" }));

    expect(getByText("#1")).toBeTruthy();
    expect(getByText("雨夜 · 启程")).toBeTruthy();
    expect(getByText("0–24（2 镜）")).toBeTruthy();
    expect(getByText("24–48（1 镜）")).toBeTruthy();
    expect(getByText("1/2 完成 · 1 进行中 · 0 失败 · 0 待生成")).toBeTruthy();

    fireEvent.click(getByRole("button", { name: "第 1 集入队" }));
    expect(controllerRef.current?.season.enqueueEpisode).toHaveBeenCalledWith(1);
  });

  it("存在校验问题时显示逐集原因并禁用入队", () => {
    controllerRef.current = makeWorkspaceController({
      preview: {
        episodes: [
          {
            ...PREVIEW.episodes[1]!,
            issues: [
              {
                message: "跨集帧时钟不接续：应从 24 开始，实际 30",
                path: "episodes[1].contract.timeline.shots[0].startFrame",
              },
            ],
            ok: false,
          },
        ],
        issues: [
          {
            message: "跨集帧时钟不接续：应从 24 开始，实际 30",
            path: "episodes[1].contract.timeline.shots[0].startFrame",
          },
        ],
      },
    });
    const { getAllByText, getByRole } = render(<CodeFilmWorkspace />);
    fireEvent.click(getByRole("tab", { name: "季" }));

    expect(getAllByText(/跨集帧时钟不接续/).length).toBeGreaterThan(0);
    const enqueueButton = getByRole("button", { name: "第 2 集入队" });
    expect(enqueueButton.hasAttribute("disabled")).toBe(true);
  });
});

describe("useCodeFilmSeason", () => {
  beforeEach(() => {
    backend.mutationCalls.length = 0;
    client.previewSeason.mockReset();
    client.renderSeason.mockReset();
  });

  it("拆集预览与单集入队走 codefilm-client，再复用 batchGenerateSeason", async () => {
    const draft = {
      episodes: [{ episodeNumber: 1, title: "启程" }],
      layout: [],
      meta: { fps: 24, title: "雨夜" },
      qaRules: {},
    };
    client.previewSeason.mockResolvedValueOnce(PREVIEW);
    client.renderSeason.mockResolvedValueOnce({
      episodesWritten: [1],
      seasonId: "season-1",
      shotsWritten: 2,
    });
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
    });
    const { result } = renderHook(() => useCodeFilmSeason(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    });

    act(() => {
      result.current.selectSeries("series-1");
      result.current.selectSeason("season-1");
      result.current.selectWorkflow("wf-1");
      result.current.setSeasonDraft(JSON.stringify(draft));
    });
    await act(async () => {
      await result.current.previewSeason();
    });

    expect(client.previewSeason).toHaveBeenCalledWith(draft);
    expect(result.current.preview).toEqual(PREVIEW);

    await act(async () => {
      await result.current.enqueueEpisode(1);
    });

    expect(client.renderSeason).toHaveBeenCalledWith({ season: draft, seasonId: "season-1" });
    expect(backend.mutationCalls).toEqual([
      { episodeNumber: 1, seasonId: "season-1", workflowId: "wf-1" },
    ]);
    expect(result.current.notice).toContain("第 1 集已入队");
  });
});
