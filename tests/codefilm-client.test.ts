/** 合同层客户端封装测试：各方法把参数原样转发给对应的 tRPC procedure。 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  compileMutate: vi.fn(),
  generateMutate: vi.fn(),
  renderMutate: vi.fn(),
  renderCodeVideoMutate: vi.fn(),
  renderSeasonMutate: vi.fn(),
  seasonPreviewQuery: vi.fn(),
  statusQuery: vi.fn(),
  validateQuery: vi.fn(),
  toShotsQuery: vi.fn(),
  /* P4-B */
  saveFilmMutate: vi.fn(),
  listFilmsQuery: vi.fn(),
  getFilmQuery: vi.fn(),
  rendersQuery: vi.fn(),
  renderShotMutate: vi.fn(),
  cancelRenderMutate: vi.fn(),
  adoptRenderMutate: vi.fn(),
  composeMutate: vi.fn(),
}));
const {
  compileMutate,
  generateMutate,
  renderCodeVideoMutate,
  renderMutate,
  renderSeasonMutate,
  seasonPreviewQuery,
  statusQuery,
  validateQuery,
  toShotsQuery,
  saveFilmMutate,
  listFilmsQuery,
  getFilmQuery,
  rendersQuery,
  renderShotMutate,
  cancelRenderMutate,
  adoptRenderMutate,
  composeMutate,
} = mocks;

vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: {
    codeFilm: {
      compile: { mutate: mocks.compileMutate },
      generate: { mutate: mocks.generateMutate },
      render: { mutate: mocks.renderMutate },
      renderVideo: { mutate: mocks.renderCodeVideoMutate },
      renderSeason: { mutate: mocks.renderSeasonMutate },
      seasonPreview: { query: mocks.seasonPreviewQuery },
      status: { query: mocks.statusQuery },
      validate: { query: mocks.validateQuery },
      toShots: { query: mocks.toShotsQuery },
      saveFilm: { mutate: mocks.saveFilmMutate },
      listFilms: { query: mocks.listFilmsQuery },
      getFilm: { query: mocks.getFilmQuery },
      renders: { query: mocks.rendersQuery },
      renderShot: { mutate: mocks.renderShotMutate },
      cancelRender: { mutate: mocks.cancelRenderMutate },
      adoptRender: { mutate: mocks.adoptRenderMutate },
      compose: { mutate: mocks.composeMutate },
    },
  },
}));

import {
  adoptCodeFilmRender,
  cancelCodeFilmRender,
  codeFilmStatus,
  compileContractPreview,
  composeCodeFilm,
  generateContract,
  getCodeFilm,
  listCodeFilmRenders,
  listCodeFilms,
  previewSeason,
  previewShots,
  renderCodeFilm,
  renderCodeFilmShot,
  renderCodeVideo,
  renderSeason,
  saveCodeFilm,
  validateContract,
} from "~/lib/codefilm/codefilm-client";

describe("codefilm-client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("compileContractPreview 转发合同并回吐规范化结果", async () => {
    const contract = { meta: { title: "x" }, shots: [] };
    const normalized = { meta: { title: "x", fps: 24 }, shots: [] };
    compileMutate.mockResolvedValueOnce({ contract: normalized });
    await expect(compileContractPreview(contract)).resolves.toEqual(normalized);
    expect(compileMutate).toHaveBeenCalledWith(contract);
  });

  it("validateContract 转发并回吐 QA 报告", async () => {
    const report = { ok: true, issues: [] };
    validateQuery.mockResolvedValueOnce(report);
    await expect(validateContract({ foo: 1 })).resolves.toEqual(report);
    expect(validateQuery).toHaveBeenCalledWith({ foo: 1 });
  });

  it("previewShots 把 fps 一并发给 toShots", async () => {
    const result = { shots: [], runs: [] };
    toShotsQuery.mockResolvedValueOnce(result);
    await expect(previewShots({ foo: 1 }, 12)).resolves.toEqual(result);
    expect(toShotsQuery).toHaveBeenCalledWith({ contract: { foo: 1 }, fps: 12 });
  });

  it("generateContract 转发剧本与元信息", async () => {
    const input = { scriptMarkdown: "剧本", meta: { title: "打斗" } };
    generateMutate.mockResolvedValueOnce({ attempts: 1 });
    await expect(generateContract(input)).resolves.toEqual({ attempts: 1 });
    expect(generateMutate).toHaveBeenCalledWith(input);
  });

  it("renderCodeFilm 转发合同与工作流 id", async () => {
    const input = { contract: {}, videoWorkflowId: "wf-1" };
    const result = { projectId: null, shotsWritten: 1, tasks: [] };
    renderMutate.mockResolvedValueOnce(result);
    await expect(renderCodeFilm(input)).resolves.toEqual(result);
    expect(renderMutate).toHaveBeenCalledWith(input);
  });

  it("codeFilmStatus 转发 taskId 列表", async () => {
    const rows = [{ id: "t1", status: "SUCCEEDED" }];
    statusQuery.mockResolvedValueOnce(rows);
    await expect(codeFilmStatus(["t1"])).resolves.toEqual(rows);
    expect(statusQuery).toHaveBeenCalledWith({ taskIds: ["t1"] });
  });

  it("previewSeason 转发季合同", async () => {
    const result = { episodes: [], issues: [] };
    seasonPreviewQuery.mockResolvedValueOnce(result);
    await expect(previewSeason({ meta: { title: "x" } })).resolves.toEqual(result);
    expect(seasonPreviewQuery).toHaveBeenCalledWith({ meta: { title: "x" } });
  });

  it("renderSeason 转发季合同与季 id", async () => {
    const input = { season: {}, seasonId: "season-1" };
    const result = { episodesWritten: [1], seasonId: "season-1", shotsWritten: 1 };
    renderSeasonMutate.mockResolvedValueOnce(result);
    await expect(renderSeason(input)).resolves.toEqual(result);
    expect(renderSeasonMutate).toHaveBeenCalledWith(input);
  });

  it("renderCodeVideo 转发合同与渲染 id", async () => {
    const input = { contract: {}, renderId: "shot-1" };
    const result = { clipUrl: "/api/generated/films/x.mp4", outputPath: "/tmp/x.mp4" };
    renderCodeVideoMutate.mockResolvedValueOnce(result);
    await expect(renderCodeVideo(input)).resolves.toEqual(result);
    expect(renderCodeVideoMutate).toHaveBeenCalledWith(input);
  });

  it("P4-B：保存 / 列表 / 详情 / 历史 / 逐镜渲 / 取消 / 采用 / 合成逐条转发", async () => {
    const filmRow = { id: "film-1", title: "片", version: 1 };
    const renderRow = { filmId: "film-1", id: "r1", shotId: "s1", status: "PENDING" };

    saveFilmMutate.mockResolvedValueOnce(filmRow);
    await expect(saveCodeFilm({ contract: {}, id: "film-1", title: "片" })).resolves.toEqual(
      filmRow,
    );
    expect(saveFilmMutate).toHaveBeenCalledWith({ contract: {}, id: "film-1", title: "片" });

    listFilmsQuery.mockResolvedValueOnce([filmRow]);
    await expect(listCodeFilms()).resolves.toEqual([filmRow]);
    expect(listFilmsQuery).toHaveBeenCalledWith();

    getFilmQuery.mockResolvedValueOnce({ film: filmRow, renders: [renderRow] });
    await expect(getCodeFilm("film-1")).resolves.toEqual({ film: filmRow, renders: [renderRow] });
    expect(getFilmQuery).toHaveBeenCalledWith({ id: "film-1" });

    rendersQuery.mockResolvedValueOnce([renderRow]);
    await expect(listCodeFilmRenders("film-1")).resolves.toEqual([renderRow]);
    expect(rendersQuery).toHaveBeenCalledWith({ filmId: "film-1" });

    renderShotMutate.mockResolvedValueOnce(renderRow);
    await expect(renderCodeFilmShot({ filmId: "film-1", shotId: "s1" })).resolves.toEqual(
      renderRow,
    );
    expect(renderShotMutate).toHaveBeenCalledWith({ filmId: "film-1", shotId: "s1" });

    cancelRenderMutate.mockResolvedValueOnce({ cancelled: true });
    await expect(cancelCodeFilmRender("r1")).resolves.toEqual({ cancelled: true });
    expect(cancelRenderMutate).toHaveBeenCalledWith({ renderId: "r1" });

    adoptRenderMutate.mockResolvedValueOnce({ adopted: true, renderId: "r1" });
    await expect(adoptCodeFilmRender("r1")).resolves.toEqual({ adopted: true, renderId: "r1" });
    expect(adoptRenderMutate).toHaveBeenCalledWith({ renderId: "r1" });

    const composed = { durationSec: 2, outputUrl: "/api/generated/films/x.mp4", path: "/tmp/x" };
    composeMutate.mockResolvedValueOnce(composed);
    await expect(composeCodeFilm("film-1")).resolves.toEqual(composed);
    expect(composeMutate).toHaveBeenCalledWith({ filmId: "film-1" });
  });
});
