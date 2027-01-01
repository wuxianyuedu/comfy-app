/**
 * 系列组织者区块交互接线判据：改名、删除确认、新建成功清空输入。
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SeriesOrganizer } from "./SeriesOrganizer";

const queryState = { error: null, loading: false, retry: vi.fn() };
const queryStates = {
  characterEpisodes: queryState,
  characters: queryState,
  currentEp: queryState,
  episodeCharacters: queryState,
  episodes: queryState,
  seasons: queryState,
  seriesList: queryState,
  workflows: queryState,
};

const controller = {
  assignCurrentProject: vi.fn(),
  batchGenerateSeason: vi.fn(),
  batchGenerating: false,
  createCharacter: vi.fn(() => Promise.resolve()),
  createCharacterPending: false,
  createEpisode: vi.fn(() => Promise.resolve()),
  createEpisodePending: false,
  createSeason: vi.fn(() => Promise.resolve()),
  createSeasonPending: false,
  createSeries: vi.fn(() => Promise.resolve()),
  createSeriesPending: false,
  currentEp: { id: "e1", episodeNumber: 1, title: "第一集", seriesId: "s1" },
  queryStates,
  deleteCharacter: vi.fn(() => Promise.resolve()),
  deleteEpisode: vi.fn(() => Promise.resolve()),
  deleteSeason: vi.fn(() => Promise.resolve()),
  deleteSeries: vi.fn(() => Promise.resolve()),
  episodeId: "e1",
  episodes: [{ id: "e1", episodeNumber: 1, title: "第一集", targetDurationSec: 180 }],
  renameEpisode: vi.fn(() => Promise.resolve()),
  renameSeason: vi.fn(() => Promise.resolve()),
  renameSeries: vi.fn(() => Promise.resolve()),
  seasonId: "se1",
  seasonProgress: [],
  updateEpisodeMeta: vi.fn(() => Promise.resolve()),
  seasons: [{ id: "se1", seasonNumber: 1, title: "第一季" }],
  selectEpisode: vi.fn(),
  selectSeason: vi.fn(),
  selectSeries: vi.fn(),
  seriesId: "s1",
  seriesList: [{ id: "s1", title: "系列 A" }],
  workflows: [],
};

vi.mock("./hooks/use-series-organizer", () => ({ useSeriesOrganizer: () => controller }));
vi.mock("./SeriesCharacterLibrary", () => ({ SeriesCharacterLibrary: () => null }));
vi.mock("./ProjectActivityPanel", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory36(),
);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SeriesOrganizer 区块交互", () => {
  it("系列改名、删除确认与新建成功清空输入", async () => {
    render(<SeriesOrganizer />);
    const rename = screen.getByLabelText("系列名称");
    fireEvent.focus(rename);
    fireEvent.change(rename, { target: { value: "新系列" } });
    fireEvent.blur(rename);
    await expect.poll(() => controller.renameSeries).toHaveBeenCalledWith("s1", "新系列");

    const firstDelete = screen.getAllByRole("button", { name: "删除" })[0];
    if (!firstDelete) {
      throw new Error("未找到系列删除按钮");
    }
    fireEvent.click(firstDelete);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "删除" }));
    await expect.poll(() => controller.deleteSeries).toHaveBeenCalledWith("s1");

    fireEvent.change(screen.getByPlaceholderText("新系列名称"), { target: { value: " 新作 " } });
    fireEvent.click(screen.getByRole("button", { name: "新建系列" }));
    await expect.poll(() => controller.createSeries).toHaveBeenCalledWith("新作");
    const newSeriesInput = screen.getByPlaceholderText("新系列名称");
    if (!(newSeriesInput instanceof HTMLInputElement)) {
      throw new Error("新建系列输入框不是 input");
    }
    await expect.poll(() => newSeriesInput.value).toBe("");
  });

  it("季 / 集改名、删除与新建接线", async () => {
    render(<SeriesOrganizer />);
    const seasonRename = screen.getByLabelText("季名称");
    fireEvent.focus(seasonRename);
    fireEvent.change(seasonRename, { target: { value: "新季" } });
    fireEvent.blur(seasonRename);
    await expect.poll(() => controller.renameSeason).toHaveBeenCalledWith("se1", "新季");

    const episodeRename = screen.getByLabelText("集名称");
    fireEvent.focus(episodeRename);
    fireEvent.change(episodeRename, { target: { value: "新集" } });
    fireEvent.blur(episodeRename);
    await expect.poll(() => controller.renameEpisode).toHaveBeenCalledWith("e1", "新集");

    const seasonRow = seasonRename.closest("div.group");
    const episodeRow = episodeRename.closest("div.group");
    if (!(seasonRow instanceof HTMLElement) || !(episodeRow instanceof HTMLElement)) {
      throw new Error("未找到季 / 集行容器");
    }
    fireEvent.click(within(seasonRow).getByRole("button", { name: "删除" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "删除" }));
    await expect.poll(() => controller.deleteSeason).toHaveBeenCalledWith("se1");
    await expect.poll(() => screen.queryByText("删除此季？")).toBeNull();

    fireEvent.click(within(episodeRow).getByRole("button", { name: "删除" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "删除" }));
    await expect.poll(() => controller.deleteEpisode).toHaveBeenCalledWith("e1");

    fireEvent.change(screen.getByPlaceholderText("新季名称（可空）"), {
      target: { value: "第二季" },
    });
    fireEvent.click(screen.getByRole("button", { name: "新建季" }));
    await expect.poll(() => controller.createSeason).toHaveBeenCalledWith("s1", "第二季");

    fireEvent.change(screen.getByPlaceholderText("新集标题（可空）"), {
      target: { value: "第二集" },
    });
    fireEvent.click(screen.getByRole("button", { name: "新建集" }));
    await expect.poll(() => controller.createEpisode).toHaveBeenCalledWith("se1", "第二集");
  });
});
