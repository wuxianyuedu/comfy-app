/**
 * 剧集交付清单聚合（FR-SR-05 / ISSUE #2821）：逐集取成片、汇总路径 / 分辨率 / 时长 / 文件大小 / 字幕；
 * 缺的字段 null 不臆造；文件大小 `fs.stat`；同源封面 / 简介回落。
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

import { DEFAULT_SIZE_PRESET_TABLE } from "~/lib/media/size-presets";
import type { Episode } from "~/server/db/schema";

const findByProjectIdMock = vi.fn<(...args: Array<unknown>) => Promise<unknown>>();
const listByFilmMock = vi.fn<(...args: Array<unknown>) => Promise<unknown>>();

vi.mock("~/lib/core/repository", () => ({
  filmRepository: { findByProjectId: (...args: Array<unknown>) => findByProjectIdMock(...args) },
  filmShotRepository: { listByFilm: (...args: Array<unknown>) => listByFilmMock(...args) },
}));
vi.mock("~/lib/media/size-preset-fs.server", () => ({
  loadSizePresetTable: vi.fn(() => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE)),
}));

import { buildEpisodeDeliveryManifest } from "./episode-delivery";

function makeEpisode(partial: Partial<Episode>): Episode {
  return {
    coverUrl: null,
    createdAt: new Date(0),
    delivery: null,
    episodeNumber: 1,
    id: "ep1",
    projectId: "proj1",
    seasonId: "sea1",
    status: "draft",
    synopsis: "",
    targetDurationSec: null,
    title: "第一集",
    updatedAt: new Date(0),
    ...partial,
  };
}

beforeEach(() => {
  findByProjectIdMock.mockReset();
  listByFilmMock.mockReset();
});

describe("buildEpisodeDeliveryManifest", () => {
  it("无绑定项目 / 无成片：成片字段 null，封面简介回落集行", async () => {
    findByProjectIdMock.mockResolvedValue(null);
    const out = await buildEpisodeDeliveryManifest(
      makeEpisode({ projectId: null, synopsis: "简介", title: "标题" }),
      DEFAULT_SIZE_PRESET_TABLE,
      "u1",
    );
    expect(out.filmPath).toBeNull();
    expect(out.fileSizeBytes).toBeNull();
    expect(out.durationSec).toBeNull();
    expect(out.resolution).toBeNull();
    expect(out.subtitleFile).toBeNull();
    expect(out.synopsis).toBe("简介");
    expect(out.title).toBe("标题");
    expect(findByProjectIdMock).not.toHaveBeenCalled();
  });

  it("有成片：分辨率从 film.size 折算，时长 sum shot.duration，成片路径取 finalVideo", async () => {
    findByProjectIdMock.mockResolvedValue({
      fps: 16,
      framesPerShot: 49,
      finalVideo: null, // 无成片落盘 ⇒ filmPath null；但分辨率仍从 size 折算
      id: "film1",
      size: "1280x720",
      subtitleOn: false,
    });
    listByFilmMock.mockResolvedValue([{ duration: 2 }, { duration: 3.5 }]);
    const out = await buildEpisodeDeliveryManifest(
      makeEpisode({}),
      DEFAULT_SIZE_PRESET_TABLE,
      "u1",
    );
    expect(findByProjectIdMock).toHaveBeenCalledWith("proj1", "u1");
    // 分辨率 = sizeSpecDims(toSizeSpec(film.size))，与合成时喂给 ffmpeg 的 W×H 同源（不是字面 1280x720）
    expect(out.resolution).toEqual({ height: 752, width: 1328 });
    expect(out.durationSec).toBeCloseTo(5.5);
    expect(out.filmPath).toBeNull();
  });

  it("shot.duration 缺失时回落 framesPerShot/fps；film.size 缺失 ⇒ resolution null", async () => {
    findByProjectIdMock.mockResolvedValue({
      fps: 10,
      framesPerShot: 30,
      finalVideo: null,
      id: "film1",
      size: "",
      subtitleOn: false,
    });
    listByFilmMock.mockResolvedValue([{ duration: null }, { duration: null }]);
    const out = await buildEpisodeDeliveryManifest(
      makeEpisode({}),
      DEFAULT_SIZE_PRESET_TABLE,
      "u1",
    );
    expect(out.durationSec).toBeCloseTo(6); // 2 × 30/10
    expect(out.resolution).toBeNull();
  });

  it("镜头带选段时按有效时长汇总，不按整镜时长", async () => {
    findByProjectIdMock.mockResolvedValue({
      fps: 16,
      framesPerShot: 48,
      finalVideo: null,
      id: "film1",
      size: "",
      subtitleOn: false,
    });
    listByFilmMock.mockResolvedValue([
      {
        duration: 5,
        params: { segments: [{ end: 2, purpose: "选段", start: 1 }] },
      },
      { duration: 2, params: {} },
    ]);
    const out = await buildEpisodeDeliveryManifest(
      makeEpisode({}),
      DEFAULT_SIZE_PRESET_TABLE,
      "u1",
    );
    expect(out.durationSec).toBeCloseTo(3);
  });
});
