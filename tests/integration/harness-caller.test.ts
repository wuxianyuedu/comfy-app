import type * as LoggerModule from "~/lib/core/logger";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../harness/db");
  return { db: createTestDb().db };
});
vi.mock("~/server/better-auth", async () => {
  const { sessionMockBoundary } = await import("../helpers/wire-mock-boundary");
  return sessionMockBoundary();
});
vi.mock("~/lib/core/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof LoggerModule>();
  const { loggerMockBoundary } = await import("../helpers/wire-mock-boundary");
  return loggerMockBoundary(actual);
});

import { createCaller, getTestDb } from "../harness";

describe("tests/harness createCaller", () => {
  beforeEach(async () => {
    await createCaller();
    getTestDb().$reset();
  });
  afterEach(() => {
    getTestDb().$reset();
  });

  it("默认身份经主路由读写同一个内存测试库", async () => {
    const caller = await createCaller();
    await caller.project.upsert({ projectId: "proj-harness", name: "Harness 项目" });
    const list = await caller.project.list();
    expect(list.items.map((item) => item.id)).toContain("proj-harness");
  });

  it("可覆盖用户身份与请求头", async () => {
    const caller = await createCaller({
      user: { id: "user-b", email: "b@test.dev" },
      headers: { "x-test-header": "1" },
    });
    const list = await caller.project.list();
    expect(list.items).toEqual([]);
  });
});
