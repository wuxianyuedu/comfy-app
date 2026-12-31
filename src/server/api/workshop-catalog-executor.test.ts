/**
 * workshop-catalog-executor 单测：验证 11 个目录方法对 tRPC 路由的转接、
 * 会话 → 归属 → 集的解析，以及错误分支（不连真实 DB）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const series = {
    list: vi.fn(),
    create: vi.fn(),
    seasons: vi.fn(),
    episodes: vi.fn(),
    createSeason: vi.fn(),
    createEpisode: vi.fn(),
    seriesAssets: vi.fn(),
    createSeriesAsset: vi.fn(),
    linkSeriesAsset: vi.fn(),
    unlinkSeriesAsset: vi.fn(),
    promoteFromProduction: vi.fn(),
    byProject: vi.fn(),
  };
  const asset = { list: vi.fn(), createFromTask: vi.fn() };
  const ctxs: Array<{ user?: { id?: string } }> = [];
  const lookup = {
    listWorkflowCatalogForUser: vi.fn<() => Promise<unknown>>(() =>
      Promise.resolve({ kind: "image", workflows: [] }),
    ),
    listSkillCatalog: vi.fn<() => Promise<unknown>>(() => Promise.resolve({ skills: [] })),
  };
  return {
    series,
    asset,
    lookup,
    ctxs,
    createCallerFactory: vi.fn(() => (ctx: { user?: { id?: string } }) => {
      ctxs.push(ctx);
      return { series, asset };
    }),
    getSession: vi.fn(),
    getByProjectId: vi.fn(),
    findByProjectIdWithImages: vi.fn(),
    resolveOwnerUserId: vi.fn(),
  };
});

vi.mock("~/server/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory28(),
);
vi.mock("~/server/api/routers/asset", () => ({ assetRouter: {} }));
vi.mock("~/server/api/routers/series", () => ({ seriesRouter: {} }));
vi.mock("~/server/api/trpc", () => ({
  createTRPCRouter: vi.fn((router: unknown) => router),
  createCallerFactory: mocks.createCallerFactory,
}));
vi.mock("~/server/workshop/repository", () => ({ getSession: mocks.getSession }));
vi.mock("./workshop-catalog-lookup", () => ({
  listSkillCatalog: mocks.lookup.listSkillCatalog,
  listWorkflowCatalogForUser: mocks.lookup.listWorkflowCatalogForUser,
}));
vi.mock("~/lib/core/repository-production", () => ({
  productionRepository: { getByProjectId: mocks.getByProjectId },
}));
vi.mock("~/lib/core/repository-task", () => ({
  taskRepository: { findByProjectIdWithImages: mocks.findByProjectIdWithImages },
}));
vi.mock("~/server/workshop/production-bridge", () => ({
  resolveOwnerUserId: mocks.resolveOwnerUserId,
}));
vi.mock("~/lib/core/logger", async (importOriginal) =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory56(importOriginal),
);

import { createCatalogMediaMethods } from "./workshop-catalog-executor";

const owner = "user-owner";
const methods = createCatalogMediaMethods();

function stateWith(overrides: Record<string, unknown> = {}) {
  return {
    projectId: "proj-1",
    shots: [{ id: "shot-1", imageUrl: "C:/img.png" }],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ctxs.length = 0;
  mocks.resolveOwnerUserId.mockResolvedValue(owner);
  mocks.getSession.mockResolvedValue(stateWith());
  mocks.getByProjectId.mockResolvedValue({ userId: owner });
});

describe("workshop catalog executor · series / season / episode", () => {
  it("listSeries 无会话时用 owner 身份", async () => {
    mocks.series.list.mockResolvedValue([{ id: "s1" }]);
    await expect(methods.listSeries()).resolves.toEqual([{ id: "s1" }]);
    expect(mocks.resolveOwnerUserId).toHaveBeenCalledWith(null);
    expect(mocks.ctxs.at(-1)?.user?.id).toBe(owner);
  });

  it("createSeries 透传可选字段，缺省时不带", async () => {
    mocks.series.create.mockResolvedValue({ id: "s1" });
    await methods.createSeries({ title: "S", description: "D", styleSlug: "anime" });
    expect(mocks.series.create).toHaveBeenLastCalledWith({
      title: "S",
      description: "D",
      styleSlug: "anime",
    });
    await methods.createSeries({ title: "S2" });
    expect(mocks.series.create).toHaveBeenLastCalledWith({ title: "S2" });
  });

  it("listEpisodes 按 seasonId / seriesId / 全部系列展开", async () => {
    mocks.series.episodes.mockResolvedValue([{ id: "ep1" }]);
    await expect(methods.listEpisodes({ seasonId: "se1" })).resolves.toEqual([{ id: "ep1" }]);
    expect(mocks.series.episodes).toHaveBeenCalledWith({ seasonId: "se1" });

    mocks.series.seasons.mockResolvedValue([{ id: "se1" }]);
    await expect(methods.listEpisodes({ seriesId: "s1" })).resolves.toEqual([{ id: "ep1" }]);
    expect(mocks.series.seasons).toHaveBeenCalledWith({ seriesId: "s1" });

    mocks.series.list.mockResolvedValue([{ id: "s1" }, { id: "s2" }]);
    mocks.series.seasons.mockResolvedValue([{ id: "se1" }, { id: "se2" }]);
    mocks.series.episodes.mockResolvedValue([{ id: "ep1" }]);
    await expect(methods.listEpisodes({})).resolves.toHaveLength(4);
  });

  it("createEpisode 支持 seasonId、seriesId 复用首季、seriesId 新建首季", async () => {
    mocks.series.createEpisode.mockResolvedValue({ id: "ep1" });
    await methods.createEpisode({
      seasonId: "se1",
      episodeNumber: 2,
      title: "第二集",
      synopsis: "梗概",
    });
    expect(mocks.series.createEpisode).toHaveBeenCalledWith({
      seasonId: "se1",
      episodeNumber: 2,
      title: "第二集",
      synopsis: "梗概",
    });

    mocks.series.seasons.mockResolvedValue([{ id: "se-first" }]);
    await methods.createEpisode({ seriesId: "s1", title: "集" });
    expect(mocks.series.createEpisode).toHaveBeenLastCalledWith({
      seasonId: "se-first",
      title: "集",
    });

    mocks.series.seasons.mockResolvedValue([]);
    mocks.series.createSeason.mockResolvedValue({ id: "se-new" });
    await methods.createEpisode({ seriesId: "s1", title: "首集" });
    expect(mocks.series.createEpisode).toHaveBeenLastCalledWith({
      seasonId: "se-new",
      title: "首集",
    });
  });

  it("createEpisode 缺 seasonId/seriesId 或首季创建失败时报错", async () => {
    await expect(methods.createEpisode({ title: "x" })).rejects.toThrow(
      "需要 seasonId 或 seriesId",
    );
    mocks.series.seasons.mockResolvedValue([]);
    mocks.series.createSeason.mockResolvedValue(undefined);
    await expect(methods.createEpisode({ seriesId: "s1", title: "x" })).rejects.toThrow(
      "创建首季失败",
    );
  });

  it("listSeriesAssets / createSeriesAsset 直接用 owner 调用", async () => {
    mocks.series.seriesAssets.mockResolvedValue([{ id: "a1" }]);
    await expect(methods.listSeriesAssets({ seriesId: "s1" })).resolves.toEqual([{ id: "a1" }]);
    expect(mocks.series.seriesAssets).toHaveBeenCalledWith({ seriesId: "s1" });

    mocks.series.createSeriesAsset.mockResolvedValue({ id: "a2" });
    await methods.createSeriesAsset({ seriesId: "s1", kind: "style", name: "B" });
    expect(mocks.series.createSeriesAsset).toHaveBeenCalledWith({
      seriesId: "s1",
      kind: "style",
      name: "B",
    });
  });
});

describe("workshop catalog executor · link / unlink / promote", () => {
  it("linkSeriesAsset 显式 episodeId 走 owner", async () => {
    mocks.series.linkSeriesAsset.mockResolvedValue({ ok: true });
    await methods.linkSeriesAsset({ episodeId: "ep1", assetId: "a1" });
    expect(mocks.series.linkSeriesAsset).toHaveBeenCalledWith({
      episodeId: "ep1",
      assetId: "a1",
    });
    expect(mocks.ctxs.at(-1)?.user?.id).toBe(owner);
  });

  it("linkSeriesAsset 传 sessionId 时反查会话项目与集", async () => {
    mocks.series.byProject.mockResolvedValue({ id: "ep-session" });
    mocks.series.linkSeriesAsset.mockResolvedValue({ ok: true });
    await methods.linkSeriesAsset({ sessionId: "sess-1", assetId: "a1" });
    expect(mocks.getSession).toHaveBeenCalledWith("sess-1");
    expect(mocks.getByProjectId).toHaveBeenCalledWith("proj-1");
    expect(mocks.series.byProject).toHaveBeenCalledWith({ projectId: "proj-1" });
    expect(mocks.series.linkSeriesAsset).toHaveBeenCalledWith({
      episodeId: "ep-session",
      assetId: "a1",
    });
  });

  it("linkSeriesAsset 缺 episodeId/sessionId 时报错", async () => {
    await expect(methods.linkSeriesAsset({ assetId: "a1" })).rejects.toThrow(
      "需要 episodeId 或 sessionId",
    );
  });

  it("unlinkSeriesAsset 显式与 sessionId 两条路径及缺参报错", async () => {
    mocks.series.unlinkSeriesAsset.mockResolvedValue({ ok: true });
    await methods.unlinkSeriesAsset({ episodeId: "ep1", assetId: "a1" });
    expect(mocks.series.unlinkSeriesAsset).toHaveBeenCalledWith({
      episodeId: "ep1",
      assetId: "a1",
    });

    mocks.series.byProject.mockResolvedValue({ id: "ep-s" });
    await methods.unlinkSeriesAsset({
      sessionId: "sess-1",
      assetId: "a1",
      episodeId: undefined,
    });
    expect(mocks.series.unlinkSeriesAsset).toHaveBeenLastCalledWith({
      episodeId: "ep-s",
      assetId: "a1",
    });

    await expect(methods.unlinkSeriesAsset({ assetId: "a1" })).rejects.toThrow(
      "需要 episodeId 或 sessionId",
    );
  });

  it("会话解析：不存在 / 未绑项目 / 项目缺失 / 集缺失均报错", async () => {
    mocks.getSession.mockResolvedValue(null);
    await expect(methods.listSeries({ sessionId: "bad" })).rejects.toThrow("工坊会话不存在");

    mocks.getSession.mockResolvedValue(stateWith({ projectId: null }));
    await expect(methods.listSeries({ sessionId: "s" })).rejects.toThrow("未绑定应用项目");
    await expect(methods.linkSeriesAsset({ sessionId: "s", assetId: "a" })).rejects.toThrow(
      "无法反查所属集",
    );

    mocks.getSession.mockResolvedValue(stateWith());
    mocks.getByProjectId.mockResolvedValue(null);
    await expect(methods.listSeries({ sessionId: "s" })).rejects.toThrow("绑定的项目不存在");

    mocks.getByProjectId.mockResolvedValue({ userId: owner });
    mocks.series.byProject.mockResolvedValue(null);
    await expect(methods.linkSeriesAsset({ sessionId: "s", assetId: "a" })).rejects.toThrow(
      "尚未挂载到任何集",
    );
  });

  it("promoteCharacterToSeries 透传 characterId，缺省不带", async () => {
    mocks.series.promoteFromProduction.mockResolvedValue({ id: "ch1" });
    await methods.promoteCharacterToSeries({ sessionId: "sess-1", characterId: "c1" });
    expect(mocks.series.promoteFromProduction).toHaveBeenCalledWith({
      projectId: "proj-1",
      characterId: "c1",
    });
    await methods.promoteCharacterToSeries({ sessionId: "sess-1" });
    expect(mocks.series.promoteFromProduction).toHaveBeenLastCalledWith({ projectId: "proj-1" });
  });

  it("promoteCharacterToSeries 与会话相关的两个错误分支", async () => {
    mocks.getSession.mockResolvedValueOnce(null);
    await expect(methods.promoteCharacterToSeries({ sessionId: "x" })).rejects.toThrow(
      "工坊会话不存在",
    );
    mocks.getSession.mockResolvedValueOnce(stateWith({ projectId: null }));
    await expect(methods.promoteCharacterToSeries({ sessionId: "x" })).rejects.toThrow(
      "未绑定应用项目",
    );
  });
});

describe("workshop catalog executor · workflow / skill directories", () => {
  it("listWorkflows 按会话归属解析用户后查询工作流目录", async () => {
    mocks.lookup.listWorkflowCatalogForUser.mockResolvedValueOnce({
      kind: "image",
      workflows: [{ id: "wf-1", name: "图类", referenceSlots: 1 }],
    });
    await expect(
      methods.listWorkflows({ kind: "image", sessionId: "sess-1" }),
    ).resolves.toMatchObject({ kind: "image", workflows: [{ id: "wf-1" }] });
    expect(mocks.lookup.listWorkflowCatalogForUser).toHaveBeenCalledWith(owner, "image");
  });

  it("listWorkflows 透传未绑定项目 / 会话缺失错误", async () => {
    mocks.getSession.mockResolvedValueOnce(null);
    await expect(methods.listWorkflows({ kind: "video", sessionId: "bad" })).rejects.toThrow(
      "工坊会话不存在",
    );
    mocks.getSession.mockResolvedValueOnce(stateWith({ projectId: null }));
    await expect(methods.listWorkflows({ kind: "video", sessionId: "s" })).rejects.toThrow(
      "未绑定应用项目",
    );
  });

  it("listSkills 透传筛选条件并返回技能目录", async () => {
    mocks.lookup.listSkillCatalog.mockResolvedValueOnce({
      skills: [{ slug: "anime", name: "动漫" }],
    });
    await expect(methods.listSkills({ category: "style", q: "动" })).resolves.toMatchObject({
      skills: [{ slug: "anime" }],
    });
    expect(mocks.lookup.listSkillCatalog).toHaveBeenCalledWith({ category: "style", q: "动" });
  });
});

describe("workshop catalog executor · asset library", () => {
  it("listAssets 透传全部筛选字段，缺省时不带", async () => {
    mocks.asset.list.mockResolvedValue({ items: [] });
    await methods.listAssets({
      sessionId: "sess-1",
      category: "storyboard",
      mediaType: "image",
      projectId: "proj-x",
      q: "赛博",
      scope: "project",
      skip: 10,
      subdirPrefix: "shots/",
      take: 20,
    });
    expect(mocks.asset.list).toHaveBeenCalledWith({
      category: "storyboard",
      mediaType: "image",
      projectId: "proj-x",
      q: "赛博",
      scope: "project",
      skip: 10,
      subdirPrefix: "shots/",
      take: 20,
    });
    await methods.listAssets({});
    expect(mocks.asset.list).toHaveBeenLastCalledWith({});
  });

  it("addToAssetLibrary 按 shotId 找到成功任务并入库", async () => {
    mocks.findByProjectIdWithImages.mockResolvedValue([
      { id: "t-fail", status: "FAILED", shotId: "shot-1", images: [] },
      { id: "t-ok", status: "SUCCEEDED", shotId: "shot-1", images: [] },
    ]);
    mocks.asset.createFromTask.mockResolvedValue({ id: "asset-1" });
    await expect(
      methods.addToAssetLibrary({ sessionId: "sess-1", shotId: "shot-1" }),
    ).resolves.toEqual({ id: "asset-1" });
    expect(mocks.asset.createFromTask).toHaveBeenCalledWith({
      taskId: "t-ok",
      scope: "project",
      projectId: "proj-1",
      category: "storyboard",
    });
  });

  it("addToAssetLibrary 按镜头 imageUrl 匹配图片并透传覆盖参数", async () => {
    mocks.findByProjectIdWithImages.mockResolvedValue([
      {
        id: "t-img",
        status: "SUCCEEDED",
        shotId: "other-shot",
        images: [{ localPath: "C:/img.png" }],
      },
    ]);
    mocks.asset.createFromTask.mockResolvedValue({ id: "asset-2" });
    await methods.addToAssetLibrary({
      sessionId: "sess-1",
      shotId: "shot-1",
      projectId: "proj-override",
      scope: "public",
      category: "reference",
      subdir: "refs",
    });
    expect(mocks.findByProjectIdWithImages).toHaveBeenCalledWith("proj-override");
    expect(mocks.asset.createFromTask).toHaveBeenCalledWith({
      taskId: "t-img",
      scope: "public",
      projectId: "proj-override",
      category: "reference",
      subdir: "refs",
    });
  });

  it("addToAssetLibrary 各错误分支", async () => {
    mocks.getSession.mockResolvedValueOnce(null);
    await expect(methods.addToAssetLibrary({ sessionId: "x", shotId: "shot-1" })).rejects.toThrow(
      "工坊会话不存在",
    );

    mocks.getSession.mockResolvedValueOnce(stateWith({ projectId: null }));
    await expect(methods.addToAssetLibrary({ sessionId: "x", shotId: "shot-1" })).rejects.toThrow(
      "未绑定应用项目",
    );

    mocks.getSession.mockResolvedValueOnce(stateWith());
    await expect(methods.addToAssetLibrary({ sessionId: "x", shotId: "missing" })).rejects.toThrow(
      "镜头不存在",
    );

    mocks.getSession.mockResolvedValueOnce(stateWith());
    mocks.findByProjectIdWithImages.mockResolvedValue([
      { id: "t-fail", status: "FAILED", shotId: "shot-1", images: [] },
    ]);
    await expect(methods.addToAssetLibrary({ sessionId: "x", shotId: "shot-1" })).rejects.toThrow(
      "还没有可入库的已生成图片",
    );
  });
});
