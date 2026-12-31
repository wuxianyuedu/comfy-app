/**
 * asset.router 多项目隔离 / 参数识别 / 分页用例。
 * mock：db（真 Drizzle 内存库）、better-auth、logger、asset-store（不碰真盘）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory04(),
);
vi.mock("~/lib/media/asset-store", () => ({
  copyIntoAssetStore: vi.fn(() => `/api/generated/objects/sha256/aa/${"a".repeat(64)}`),
  removeAssetStoreDir: vi.fn(() => Promise.resolve(undefined)),
  writeBufferIntoAssetStore: vi.fn(() => `/api/generated/objects/sha256/bb/${"b".repeat(64)}`),
}));
vi.mock("~/lib/network/outbound-url-core", () => ({
  safeFetch: vi.fn(() =>
    Promise.resolve({
      ok: true,
      headers: { get: (key: string) => (key === "content-type" ? "image/png" : null) },
      arrayBuffer: () => Promise.resolve(new Uint8Array([1, 2, 3]).buffer),
    }),
  ),
}));

import { createCallerFactory } from "~/server/api/trpc";
import { assetRouter } from "~/server/api/routers/asset";
import { getTestDb, seedTask, seedUser, type TestDb } from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(assetRouter);
const tdb: TestDb = getTestDb();
const caller = () => createCaller(makeCtx());

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

const pngDataUrl = (marker: number) =>
  `data:image/png;base64,${Buffer.from([marker, 2, 3]).toString("base64")}`;

const seedProjectAsset = async (taskId: string, projectId: string, subdir: string) => {
  seedTask(tdb, {
    id: taskId,
    userId: "user-a",
    prompt: `项目资产 ${taskId}`,
    images: [{ localPath: `/api/generated/${taskId}/a.png` }],
  });
  const res = await caller().createFromTask({
    taskId,
    scope: "project",
    projectId,
    category: "character",
    subdir,
  });
  expect(res.created).toBe(1);
};

describe("asset 多项目隔离、参数识别与分页", () => {
  it("项目档缺 projectId：list / folderTree / renameFolder 一律 BAD_REQUEST，不退化成全部项目", async () => {
    await expect(caller().list({ scope: "project", category: "character" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(caller().folderTree({ scope: "project" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      caller().renameFolder({
        scope: "project",
        category: "character",
        oldPath: "少女",
        newPath: "萝莉",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("项目档 renameFolder 只改指定项目，另一个项目的同名目录不受影响", async () => {
    await seedProjectAsset("task-p1", "proj-1", "少女");
    await seedProjectAsset("task-p2", "proj-2", "少女");
    const res = await caller().renameFolder({
      scope: "project",
      projectId: "proj-1",
      category: "character",
      oldPath: "少女",
      newPath: "萝莉",
    });
    expect(res.renamed).toBe(1);
    const proj1 = await caller().list({
      scope: "project",
      projectId: "proj-1",
      category: "character",
    });
    expect(proj1.items[0]?.subdir).toBe("萝莉");
    const proj2 = await caller().list({
      scope: "project",
      projectId: "proj-2",
      category: "character",
    });
    expect(proj2.items[0]?.subdir).toBe("少女");
    const tree2 = await caller().folderTree({ scope: "project", projectId: "proj-2" });
    expect(tree2.entries).toContainEqual({ category: "character", subdir: "少女", count: 1 });
  });

  it("项目档 createFromUpload 缺 projectId / 非法子目录一律 BAD_REQUEST", async () => {
    await expect(
      caller().createFromUpload({
        category: "reference",
        dataUrl: pngDataUrl(1),
        fileName: "a.png",
        scope: "project",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller().createFromUpload({
        category: "reference",
        dataUrl: pngDataUrl(2),
        fileName: "b.png",
        subdir: "a/../b",
        scope: "public",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("手工上传只有 sourceKey：列表 hasParams 判 false", async () => {
    await caller().createFromUpload({
      category: "reference",
      dataUrl: pngDataUrl(3),
      fileName: "手工.png",
      scope: "public",
    });
    const list = await caller().list({ scope: "public", category: "reference" });
    expect(list.items).toHaveLength(1);
    expect(list.items[0]?.hasParams).toBe(false);
    const detail = await caller().detail({ id: list.items[0]?.id ?? "" });
    expect(detail.params?.["sourceKey"]).toBeTruthy();
  });

  it("分页 total / skip / take：take 上限 600，超限拒绝", async () => {
    const created = await Promise.all(
      [11, 12, 13].map((marker) =>
        caller().createFromUpload({
          category: "reference",
          dataUrl: pngDataUrl(marker),
          fileName: `图${String(marker)}.png`,
          scope: "public",
        }),
      ),
    );
    expect(created).toHaveLength(3);
    const page = await caller().list({ scope: "public", category: "reference", skip: 0, take: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.total).toBe(3);
    const second = await caller().list({
      scope: "public",
      category: "reference",
      skip: 2,
      take: 2,
    });
    expect(second.items).toHaveLength(1);
    const cap = await caller().list({ scope: "public", take: 600 });
    expect(cap.items).toHaveLength(3);
    await expect(caller().list({ scope: "public", take: 601 })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });
});
