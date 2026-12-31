import { describe, expect, it } from "vitest";

import { createTestDb } from "./db";

describe("tests/harness createTestDb", () => {
  it("建库、seed 工厂、reset 与幂等 dispose", () => {
    const ctx = createTestDb();
    try {
      ctx.seed.user({ id: "user-harness", email: "harness@test.dev" });
      expect(ctx.db.$tables.users).toHaveLength(1);
      expect(ctx.db.$tables.users[0]).toMatchObject({ id: "user-harness" });
      ctx.reset();
      expect(ctx.db.$tables.users).toHaveLength(0);
    } finally {
      ctx.dispose();
      ctx.dispose();
    }
  });

  it("seed 回调抛错时释放已创建的实例", () => {
    expect(() =>
      createTestDb({
        seed: () => {
          throw new Error("seed 失败");
        },
      }),
    ).toThrow("seed 失败");
  });
});
