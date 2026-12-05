// 系列组织者的键盘可达性（#5947）：六处基础可编辑 input + 集级元数据两格都要有可见焦点环与 24px 触控高度。
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SeriesOrganizer } from "./SeriesOrganizer";

const controller = {
  assignCurrentProject: vi.fn(),
  batchGenerateSeason: vi.fn(),
  batchGenerating: false,
  createEpisode: vi.fn(),
  createEpisodePending: false,
  createSeason: vi.fn(),
  createSeasonPending: false,
  createSeries: vi.fn(),
  currentEp: null,
  deleteEpisode: vi.fn(),
  deleteSeason: vi.fn(),
  deleteSeries: vi.fn(),
  episodeId: null,
  episodes: [{ id: "e1", episodeNumber: 1, title: "第一集" }],
  renameEpisode: vi.fn(),
  renameSeason: vi.fn(),
  renameSeries: vi.fn(),
  seasonId: "se1",
  seasonProgress: [],
  seasons: [{ id: "se1", seasonNumber: 1, title: "第一季" }],
  selectEpisode: vi.fn(),
  selectSeason: vi.fn(),
  selectSeries: vi.fn(),
  seriesId: "s1",
  seriesList: [{ id: "s1", title: "系列 A" }],
  workflows: [],
};

vi.mock("./hooks/use-series-organizer", () => ({
  useSeriesOrganizer: () => controller,
}));

/* 同屏的两个子面板各有自己的取数与控件；本用例只判 SeriesOrganizer 的六个 input。 */
vi.mock("./SeriesCharacterLibrary", () => ({ SeriesCharacterLibrary: () => null }));
vi.mock("./ProjectActivityPanel", () => ({ ProjectActivityPanel: () => null }));

afterEach(cleanup);

describe("SeriesOrganizer 的焦点环与触控目标（#5947）", () => {
  it("六处可编辑 input + 集级简介/封面两格都有 focus-visible 环与 min-h-6", () => {
    const { container } = render(<SeriesOrganizer />);
    const inputs = [...container.querySelectorAll("input")];
    expect(inputs).toHaveLength(8);

    for (const input of inputs) {
      expect(input.className).toContain("focus-visible:ring-2");
      expect(input.className).toContain("min-h-6");
    }
  });

  it("三处新建输入保留边框并在聚焦时提亮边框色", () => {
    const { container } = render(<SeriesOrganizer />);
    const createInputs = [
      container.querySelector('input[placeholder="新系列名称"]'),
      container.querySelector('input[placeholder="新季名称（可空）"]'),
      container.querySelector('input[placeholder="新集标题（可空）"]'),
    ];

    for (const input of createInputs) {
      expect(input).not.toBeNull();
      expect(input?.className).toContain("border-border");
      expect(input?.className).toContain("focus-visible:border-primary-500/60");
    }
  });
});
