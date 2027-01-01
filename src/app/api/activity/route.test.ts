/** 剧集协作活动流（ISSUE #5208）：只读当前用户指定项目的保存事件。 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);

const auth = vi.hoisted((): { user: { id: string } | null } => ({ user: { id: "u1" } }));
vi.mock("~/server/auth/request-user", () => ({ requireRequestUser: () => auth.user }));

import { getTestDb, seedUser } from "../../../../tests/harness";
import { GET } from "./route";

const tdb = getTestDb();

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "u1", email: "u1@test.dev" });
  auth.user = { id: "u1" };
});

async function get(project: string | null) {
  const url =
    project === null
      ? "http://localhost/api/activity"
      : `http://localhost/api/activity?project=${project}`;
  return GET(new NextRequest(url));
}

type Items = Array<Record<string, unknown>>;

/** 读 `items` 数组；形状不对直接抛，不做类型断言。 */
async function itemsOf(res: Response): Promise<Items> {
  const body: unknown = await res.json();
  if (
    typeof body !== "object" ||
    body === null ||
    !("items" in body) ||
    !Array.isArray(body.items)
  ) {
    throw new TypeError("响应应带 items 数组");
  }
  return body.items as Items;
}

describe("GET /api/activity", () => {
  it("缺 project → 400；未登录 → 401", async () => {
    expect((await get(null)).status).toBe(400);
    auth.user = null;
    expect((await get("proj_1")).status).toBe(401);
  });

  it("只回本项目的保存事件，按时间倒序", async () => {
    await tdb.insert((await import("~/server/db/schema")).auditLog).values([
      {
        event: "project_content_saved",
        userId: "u1",
        ip: "unknown",
        meta: JSON.stringify({ project: "proj_1", source: "d-win" }),
        createdAt: new Date("2026-11-27T10:00:00.000Z"),
      },
      {
        event: "project_content_saved",
        userId: "u1",
        ip: "unknown",
        meta: JSON.stringify({ project: "proj_2" }),
        createdAt: new Date("2026-11-27T11:00:00.000Z"),
      },
    ]);
    const res = await get("proj_1");
    expect(res.status).toBe(200);
    const items = await itemsOf(res);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ event: "project_content_saved" });
    expect(JSON.stringify(items)).toContain("2026-11-27T10:00");
    expect(JSON.stringify(items)).toContain("d-win");
  });

  it("项目 id 里的 `_` 不当通配符：proj_1 不串到 projA1", async () => {
    const schema = await import("~/server/db/schema");
    await tdb.insert(schema.auditLog).values([
      {
        event: "project_content_saved",
        userId: "u1",
        ip: "unknown",
        meta: JSON.stringify({ project: "proj_1", source: "target" }),
        createdAt: new Date("2026-11-27T10:00:00.000Z"),
      },
      {
        event: "project_content_saved",
        userId: "u1",
        ip: "unknown",
        meta: JSON.stringify({ project: "projA1", source: "neighbor" }),
        createdAt: new Date("2026-11-27T11:00:00.000Z"),
      },
    ]);
    const res = await get("proj_1");
    expect(res.status).toBe(200);
    const items = await itemsOf(res);
    expect(items).toHaveLength(1);
    expect(JSON.stringify(items)).toContain("target");
  });

  it("结构化 projectId 列优先，老行（该列为空）回落到 meta", async () => {
    const schema = await import("~/server/db/schema");
    await tdb.insert(schema.auditLog).values([
      {
        event: "project_content_saved",
        userId: "u1",
        ip: "unknown",
        projectId: "proj_1",
        /* meta 里写别的项目：结构化列才是判决面。 */
        meta: JSON.stringify({ project: "proj_9", source: "structured" }),
        createdAt: new Date("2026-11-27T10:00:00.000Z"),
      },
      {
        event: "project_content_saved",
        userId: "u1",
        ip: "unknown",
        meta: JSON.stringify({ project: "proj_1", source: "legacy" }),
        createdAt: new Date("2026-11-27T11:00:00.000Z"),
      },
    ]);
    const res = await get("proj_1");
    expect(res.status).toBe(200);
    const items = await itemsOf(res);
    expect(items).toHaveLength(2);
    const text = JSON.stringify(items);
    expect(text).toContain("structured");
    expect(text).toContain("legacy");
  });

  it("畸形 meta 不抛、也不把原文回显给客户端", async () => {
    await tdb.insert((await import("~/server/db/schema")).auditLog).values({
      event: "project_content_saved",
      userId: "u1",
      ip: "unknown",
      meta: '{not json "secret-value"',
      createdAt: new Date("2026-11-27T10:00:00.000Z"),
    });
    const res = await get("proj_1");
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("secret-value");
  });
});
