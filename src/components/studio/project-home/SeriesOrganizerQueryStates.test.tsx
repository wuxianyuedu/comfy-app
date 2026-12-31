/**
 * 系列组织者查询错误态与角色库双向同步入口的交互判据：
 * 查询失败显示原因并可原地重试；只有项目归属当前系列时才开放提升 / 注入，
 * 未归属与归属其他系列分别给出明确提示。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SeriesOrganizer } from "./SeriesOrganizer";
import { SeriesCharacterLibrary } from "./SeriesCharacterLibrary";
import type { SeriesOrganizerController } from "./hooks/use-series-organizer";

const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn() }));
vi.mock("~/components/studio/panels/ToastProvider", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory08(() => toast),
);

const mockOrganizer = vi.hoisted(() => ({ controller: null as SeriesOrganizerController | null }));
vi.mock("./hooks/use-series-organizer", () => ({
  useSeriesOrganizer: () => mockOrganizer.controller,
}));
vi.mock("./ProjectActivityPanel", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory36(),
);

const state = (overrides: Partial<{ error: string | null; loading: boolean }> = {}) => ({
  error: overrides.error ?? null,
  loading: overrides.loading ?? false,
  retry: vi.fn(),
});

function currentEp(seriesId: string) {
  return {
    coverUrl: null,
    createdAt: new Date(),
    delivery: null,
    episodeNumber: 1,
    id: "e1",
    projectId: "p1",
    seasonId: "se1",
    seriesId,
    status: "draft",
    synopsis: "",
    targetDurationSec: null,
    title: "第一集",
    updatedAt: new Date(),
  };
}

function makeController(
  overrides: Partial<SeriesOrganizerController> = {},
): SeriesOrganizerController {
  const ok = state();
  const queryStates = {
    characterEpisodes: ok,
    characters: ok,
    currentEp: ok,
    episodeCharacters: ok,
    episodes: ok,
    seasons: ok,
    seriesList: ok,
    workflows: ok,
  };
  const base: SeriesOrganizerController = {
    assignCurrentProject: vi.fn(),
    batchGenerateSeason: vi.fn(),
    batchGenerating: false,
    clearInspectedCharacter: vi.fn(),
    createCharacter: vi.fn(() => Promise.resolve()),
    createCharacterPending: false,
    createEpisode: vi.fn(() => Promise.resolve()),
    createEpisodePending: false,
    createSeason: vi.fn(() => Promise.resolve()),
    createSeasonPending: false,
    createSeries: vi.fn(() => Promise.resolve()),
    createSeriesPending: false,
    currentEp: null,
    deleteCharacter: vi.fn(() => Promise.resolve()),
    deleteEpisode: vi.fn(() => Promise.resolve()),
    deleteSeason: vi.fn(() => Promise.resolve()),
    deleteSeries: vi.fn(() => Promise.resolve()),
    episodeId: null,
    exportDeliveryManifest: vi.fn(() => Promise.resolve()),
    injectToProduction: vi.fn(() => Promise.resolve()),
    inspectCharacterEpisodes: vi.fn(),
    inspectedCharacterId: null,
    linkCharacter: vi.fn(),
    promoteFromProduction: vi.fn(() => Promise.resolve()),
    queryStates,
    renameEpisode: vi.fn(() => Promise.resolve()),
    renameSeason: vi.fn(() => Promise.resolve()),
    renameSeries: vi.fn(() => Promise.resolve()),
    seasonId: "se1",
    selectEpisode: vi.fn(),
    selectSeason: vi.fn(),
    selectSeries: vi.fn(),
    seriesId: "s1",
    unlinkCharacter: vi.fn(),
    updateCharacter: vi.fn(() => Promise.resolve()),
    updateEpisodeMeta: vi.fn(() => Promise.resolve()),
  };
  return { ...base, ...overrides };
}

afterEach(() => {
  cleanup();
  mockOrganizer.controller = null;
  vi.clearAllMocks();
});

describe("SeriesCharacterLibrary 双向同步入口", () => {
  it("项目未归入任何集时禁用按钮并提示先归入集", () => {
    const c = makeController({ currentEp: null });
    render(<SeriesCharacterLibrary c={c} projectId="p1" />);

    expect(screen.getByRole("button", { name: "从项目提升角色" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.getByRole("button", { name: "注入角色到项目" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.getByText(/当前项目尚未归入任何集/)).toBeTruthy();
  });

  it("项目归属其他系列时不展示提升 / 注入按钮", () => {
    const c = makeController({
      currentEp: currentEp("s2"),
    });
    render(<SeriesCharacterLibrary c={c} projectId="p1" />);

    expect(screen.queryByRole("button", { name: "从项目提升角色" })).toBeNull();
    expect(screen.queryByRole("button", { name: "注入角色到项目" })).toBeNull();
    expect(screen.getByText(/当前项目归属其他系列/)).toBeTruthy();
  });

  it("项目归属当前系列时按钮可用，成功后提示带系列与集名称", async () => {
    const c = makeController({
      currentEp: currentEp("s1"),
    });
    render(<SeriesCharacterLibrary c={c} projectId="p1" />);

    fireEvent.click(screen.getByRole("button", { name: "从项目提升角色" }));
    await expect.poll(() => c.promoteFromProduction).toHaveBeenCalledWith("p1");
    await expect
      .poll(() => toast.success)
      .toHaveBeenCalledWith(expect.stringContaining("当前系列"));
    await expect.poll(() => toast.success).toHaveBeenCalledWith(expect.stringContaining("第 1 集"));

    fireEvent.click(screen.getByRole("button", { name: "注入角色到项目" }));
    await expect.poll(() => c.injectToProduction).toHaveBeenCalledWith("p1");
    await expect
      .poll(() => toast.success)
      .toHaveBeenCalledWith(expect.stringContaining("注入项目"));
  });

  it("查询失败时显示原因并支持重试", () => {
    const retry = vi.fn();
    const c = makeController();
    c.queryStates.characters = state({ error: "角色列表读取失败：网络断开" });
    c.queryStates.characters.retry = retry;
    render(<SeriesCharacterLibrary c={c} projectId={undefined} />);

    expect(screen.getByText("角色列表读取失败：网络断开")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("SeriesOrganizer 查询错误态", () => {
  it("当前归属查询失败时显示错误与重试，不再一直显示骨架", () => {
    const retry = vi.fn();
    const c = makeController();
    c.queryStates.currentEp = state({ error: "项目归属读取失败：超时" });
    c.queryStates.currentEp.retry = retry;
    mockOrganizer.controller = c;
    render(<SeriesOrganizer projectId="p1" />);

    expect(screen.getAllByText("项目归属读取失败：超时").length).toBeGreaterThan(0);
    const firstRetry = screen.getAllByRole("button", { name: "重试" })[0];
    if (!firstRetry) {
      throw new Error("未找到重试按钮");
    }
    fireEvent.click(firstRetry);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("系列列表查询失败时显示错误与重试", () => {
    const retry = vi.fn();
    const c = makeController();
    c.queryStates.seriesList = state({ error: "系列列表读取失败：500" });
    c.queryStates.seriesList.retry = retry;
    mockOrganizer.controller = c;
    render(<SeriesOrganizer projectId={undefined} />);

    expect(screen.getByText("系列列表读取失败：500")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
