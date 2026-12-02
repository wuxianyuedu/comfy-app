/**
 * 内置模型标签的服务端补种 / 开发版写回（#5695）。
 * 数据层用真 Drizzle 内存库；注册表写在临时 root（不碰仓库文件）。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/core/logger", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { workflowModelTagRepository } from "~/lib/core/repository";
import {
  addBuiltinModelTag,
  ensureBuiltinModelTags,
  readBuiltinModelTagNames,
} from "~/lib/workflow/builtin-model-tags.server";
import { getTestDb, seedUser, type TestDb } from "../../../tests/helpers/test-db";

const tdb: TestDb = getTestDb();
const roots: Array<string> = [];

function makeRoot(dev: boolean): string {
  const root = mkdtempSync(path.join(tmpdir(), "builtin-tags-"));
  roots.push(root);
  if (dev) {
    mkdirSync(path.join(root, "scripts"), { recursive: true });
    writeFileSync(path.join(root, "scripts", "dev-launcher.mjs"), "", "utf8");
  }
  return root;
}

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("ensureBuiltinModelTags", () => {
  it("按名字补种内置行，稳定 id 带 builtin 前缀；重复调用幂等", async () => {
    await ensureBuiltinModelTags("user-a", ["MiniMax H3 Image"]);
    await ensureBuiltinModelTags("user-a", ["MiniMax H3 Image"]);
    const tags = await workflowModelTagRepository.listByUser("user-a");
    expect(tags.map((tag) => tag.name)).toEqual(["MiniMax H3 Image"]);
    const found = await workflowModelTagRepository.findByUserAndName("user-a", "MiniMax H3 Image");
    expect(found?.id.startsWith("builtin:model-tag:")).toBe(true);
  });

  it("用户已有同名标签（大小写不敏感）时不插第二条", async () => {
    await workflowModelTagRepository.upsertByName("user-a", "minimax h3 image");
    await ensureBuiltinModelTags("user-a", ["MiniMax H3 Image"]);
    const tags = await workflowModelTagRepository.listByUser("user-a");
    expect(tags.map((tag) => tag.name)).toEqual(["minimax h3 image"]);
  });
});

describe("addBuiltinModelTag", () => {
  it("开发检出：写进入库注册表并为当前用户补种；重复添加幂等", async () => {
    const root = makeRoot(true);
    expect(await readBuiltinModelTagNames(root)).toEqual(["MiniMax H3 Image"]);

    const first = await addBuiltinModelTag({ userId: "user-a", name: "FLUX.1", root });
    expect(first.added).toBe(true);
    expect(first.names).toEqual(["MiniMax H3 Image", "FLUX.1"]);
    const file = path.join(root, "src/lib/workflow/builtin-model-tags.json");
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      version: 1,
      tags: ["MiniMax H3 Image", "FLUX.1"],
    });
    expect((await workflowModelTagRepository.listByUser("user-a")).map((tag) => tag.name)).toEqual([
      "FLUX.1",
      "MiniMax H3 Image",
    ]);

    const second = await addBuiltinModelTag({ userId: "user-a", name: "FLUX.1", root });
    expect(second.added).toBe(false);
  });

  it("正式包形态（没有 dev-launcher）大声拒绝，不写文件", async () => {
    const root = makeRoot(false);
    await expect(addBuiltinModelTag({ userId: "user-a", name: "FLUX.1", root })).rejects.toThrow(
      /只在开发检出可用/,
    );
    expect(existsSync(path.join(root, "src/lib/workflow/builtin-model-tags.json"))).toBe(false);
  });

  it("与注册表里已有名字只差大小写 → 拒绝，不产生两个看着一样的标签", async () => {
    const root = makeRoot(true);
    await expect(
      addBuiltinModelTag({ userId: "user-a", name: "minimax h3 image", root }),
    ).rejects.toThrow(/大小写不同/);
  });
});
