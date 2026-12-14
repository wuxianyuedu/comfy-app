/** P4-B 仓储行为：合同版本、归属隔离、渲染历史（采用指针 / 终态条件写）。
 *
 *  真用内存 SQLite + Drizzle（`vi.mock("~/server/db")`），不打桩仓储本身。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("./helpers/test-db");
  return { db: createTestDb() };
});

import { codeFilmRenderRepository, codeFilmRepository } from "~/lib/core/repository-codefilm";
import { twoShotBlenderContract } from "./helpers/codefilm-contract-fixture";

const USER = "user-a";
const OTHER = "user-b";

describe("codefilm / 仓储 P4-B", () => {
  beforeEach(async () => {
    const { getTestDb } = await import("./helpers/test-db");
    getTestDb().$reset();
  });

  it("新建 version=1；覆盖保存 version+1；只改标题不动版本", async () => {
    const contract = twoShotBlenderContract();
    const created = await codeFilmRepository.createForUser(USER, { contract, title: "第一版" });
    expect(created.version).toBe(1);
    expect(created.userId).toBe(USER);

    const saved = await codeFilmRepository.saveForUser(USER, created.id, {
      contract,
      title: "第二版",
    });
    expect(saved.version).toBe(2);
    expect(saved.title).toBe("第二版");

    const renamed = await codeFilmRepository.saveForUser(USER, created.id, { title: "只改名" });
    expect(renamed.version).toBe(2);
    expect(renamed.title).toBe("只改名");
  });

  it("归属隔离：他人的成片按「不存在」处理（读与写都拒绝）", async () => {
    const created = await codeFilmRepository.createForUser(USER, {
      contract: twoShotBlenderContract(),
      title: "我的片",
    });
    await expect(codeFilmRepository.findByIdForUser(OTHER, created.id)).resolves.toBeNull();
    await expect(
      codeFilmRepository.saveForUser(OTHER, created.id, { title: "偷改" }),
    ).rejects.toThrow(/不存在/);
  });

  it("渲染历史：完成写只覆盖 PENDING/RUNNING；取消先落地保持 CANCELLED", async () => {
    const film = await codeFilmRepository.createForUser(USER, {
      contract: twoShotBlenderContract(),
      title: "历史",
    });
    const row = await codeFilmRenderRepository.createRender({
      backend: "blender",
      contractHash: "abc123",
      filmId: film.id,
      shotId: "s1",
    });
    expect(row.status).toBe("PENDING");

    expect(await codeFilmRenderRepository.markRunning(row.id, new Date())).toBe(true);
    expect(await codeFilmRenderRepository.cancelIfActive(row.id)).toBe(true);
    /* 取消之后再写「完成」必须被条件写挡住。 */
    expect(
      await codeFilmRenderRepository.finishIfRunning(row.id, {
        outputUrl: "/api/generated/films/x.mp4",
        status: "DONE",
      }),
    ).toBe(false);
    const after = await codeFilmRenderRepository.findById(row.id);
    expect(after?.status).toBe("CANCELLED");
  });

  it("采用指针只挪不删：同镜多版只有一版 adopted；非 DONE 拒绝", async () => {
    const film = await codeFilmRepository.createForUser(USER, {
      contract: twoShotBlenderContract(),
      title: "采用",
    });
    const mk = async (shotId: string) => {
      const row = await codeFilmRenderRepository.createRender({
        backend: "blender",
        contractHash: "h",
        filmId: film.id,
        shotId,
      });
      await codeFilmRenderRepository.markRunning(row.id, new Date());
      await codeFilmRenderRepository.finishIfRunning(row.id, {
        outputUrl: `/api/generated/films/${row.id}.mp4`,
        status: "DONE",
      });
      return row.id;
    };
    const v1 = await mk("s1");
    const v2 = await mk("s1");

    expect(await codeFilmRenderRepository.adopt(film.id, "s1", v1)).toBe(true);
    expect((await codeFilmRenderRepository.findAdoptedByShot(film.id, "s1"))?.id).toBe(v1);
    expect(await codeFilmRenderRepository.adopt(film.id, "s1", v2)).toBe(true);
    expect((await codeFilmRenderRepository.findAdoptedByShot(film.id, "s1"))?.id).toBe(v2);
    /* 历史两行都在（不删），采用指针只有一行。 */
    expect((await codeFilmRenderRepository.listByFilm(film.id)).length).toBe(2);

    const pending = await codeFilmRenderRepository.createRender({
      backend: "blender",
      contractHash: "h",
      filmId: film.id,
      shotId: "s2",
    });
    expect(await codeFilmRenderRepository.adopt(film.id, "s2", pending.id)).toBe(false);
  });

  it("活跃查重按 (film, shot) 且只认 PENDING/RUNNING", async () => {
    const film = await codeFilmRepository.createForUser(USER, {
      contract: twoShotBlenderContract(),
      title: "查重",
    });
    const row = await codeFilmRenderRepository.createRender({
      backend: "blender",
      contractHash: "h",
      filmId: film.id,
      shotId: "s1",
    });
    expect((await codeFilmRenderRepository.findActiveByShot(film.id, "s1"))?.id).toBe(row.id);
    await codeFilmRenderRepository.cancelIfActive(row.id);
    expect(await codeFilmRenderRepository.findActiveByShot(film.id, "s1")).toBeNull();
  });
});
