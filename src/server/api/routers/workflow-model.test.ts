/**
 * workflowModel.router 的闸门用例（体检清单 ⑨ 第三刀第一半：E8 的错误码判据）。读侧本就按用户过滤（`listByUser` / `findByUserAndName`），重点是被拒时客户端拿到什么：别人的标签 → `NOT_FOUND`（与「没有这个标签」同形，不给探测）；
 * 改名撞名 → `CONFLICT`（输入与现存数据冲突，不是故障也不是不存在）；三种情形必须各自一个码 —— 全塞 500（本刀前的裸 `throw new Error`）会让越权与不存在同形。
 * 另钉两个幂等早退（同名 rename、删不存在的标签）不该抛错，否则是「重复点击不该报错」的体验回归。仓储层幂等（`upsertByName`）由 `repository.test.ts` 判；这一层只判路由：码、`ctx.user.id` 是否传对、不动别人的行。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

/* 内置标签的注册表写函数在这一层用桩：router 只验「闸门 + 转发」，
 * 真实写注册表 / 迁绑定 / 解绑由 builtin-model-tags.server.test.ts 在临时 root 跑。
 * 否则这里的用例会在仓库根改写 src/lib/workflow/builtin-model-tags.json。 */
const devState = vi.hoisted(() => ({ dev: true }));
vi.mock("~/lib/shell/dev-checkout.server", () => ({
  isDevCheckout: () => devState.dev,
}));
import type * as BuiltinTagsServer from "~/lib/workflow/builtin-model-tags.server";

vi.mock("~/lib/workflow/builtin-model-tags.server", async (importOriginal) => {
  const actual = await importOriginal<typeof BuiltinTagsServer>();
  return {
    ...actual,
    renameBuiltinModelTag: vi.fn(() =>
      Promise.resolve({
        renamed: true,
        names: [] as Array<string>,
        relPath: "src/lib/workflow/builtin-model-tags.json",
      }),
    ),
    removeBuiltinModelTag: vi.fn(() =>
      Promise.resolve({
        removed: true,
        names: [] as Array<string>,
        relPath: "src/lib/workflow/builtin-model-tags.json",
      }),
    ),
  };
});
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/core/logger", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createCallerFactory } from "~/server/api/trpc";
import { workflowModelTagRepository } from "~/lib/core/repository";
import {
  renameBuiltinModelTag,
  removeBuiltinModelTag,
} from "~/lib/workflow/builtin-model-tags.server";
import { workflowModelRouter } from "~/server/api/routers/workflow-model";
import { getTestDb, seedUser, type TestDb } from "../../../../tests/helpers/test-db";
import { makeCtx, makeUser } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(workflowModelRouter);
const tdb: TestDb = getTestDb();
const asA = () => createCaller(makeCtx());
const asB = () => createCaller(makeCtx({ user: makeUser({ id: "user-b" }) }));

async function envelope(p: Promise<unknown>): Promise<string> {
  return p.then(
    () => "OK",
    (error: { code?: string }) => error?.code ?? "UNKNOWN",
  );
}

beforeEach(() => {
  tdb.$reset();
  devState.dev = true;
  vi.mocked(renameBuiltinModelTag).mockClear();
  vi.mocked(removeBuiltinModelTag).mockClear();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  seedUser(tdb, { id: "user-b", email: "b@test.dev" });
});

describe("list / create —— 按用户隔离与幂等", () => {
  /** 内置标签随 list 补种（#5695）；只用户标签的断言先滤掉内置组。 */
  function userTags(tags: Array<{ builtIn: boolean; name: string }>): Array<string> {
    return tags.filter((tag) => !tag.builtIn).map((tag) => tag.name);
  }

  it("列表只返回自己的标签，并补种应用内置标签", async () => {
    await workflowModelTagRepository.upsertByName("user-a", "动漫");
    await workflowModelTagRepository.upsertByName("user-b", "写实");
    const res = await asA().list();
    expect(userTags(res.tags)).toEqual(["动漫"]);
    expect(res.tags.find((tag) => tag.name === "MiniMax H3 Image")?.builtIn).toBe(true);
    expect(res.builtinEditable).toBe(true);
  });

  it("同名重复创建只有一行（路由不因为幂等而报错）", async () => {
    const first = await asA().create({ name: "SDXL" });
    const second = await asA().create({ name: "SDXL" });
    expect(second.tag.id).toBe(first.tag.id);
    expect(userTags((await asA().list()).tags)).toHaveLength(1);
  });

  it("名字空白或超长 → BAD_REQUEST，不落库", async () => {
    expect(await envelope(asA().create({ name: "   " }))).toBe("BAD_REQUEST");
    expect(await envelope(asA().create({ name: "x".repeat(65) }))).toBe("BAD_REQUEST");
    expect(userTags((await asA().list()).tags)).toHaveLength(0);
  });
});

describe("rename —— 三种拒绝各一个码", () => {
  beforeEach(async () => {
    await workflowModelTagRepository.upsertByName("user-a", "古风");
    await workflowModelTagRepository.upsertByName("user-b", "赛博");
  });

  it("别人的标签 → NOT_FOUND，与「没这个标签」同形且不改别人的行", async () => {
    const foreign = await envelope(asA().rename({ oldName: "赛博", newName: "改掉" }));
    const missing = await envelope(asA().rename({ oldName: "没这个名字", newName: "改掉" }));
    expect(foreign).toBe("NOT_FOUND");
    // 同形：探测方分不清「别人的标签」与「不存在的标签」
    expect(missing).toBe(foreign);
    const stillThere = await workflowModelTagRepository.findByUserAndName("user-b", "赛博");
    expect(stillThere).not.toBeNull();
  });

  it("改成「别人已有的名字」应当放行 —— 唯一约束是 (userId, name)，不该被别人的标签挡", async () => {
    const res = await asA().rename({ oldName: "古风", newName: "赛博" });
    expect(res.renamed).toBe(true);
    expect((await asA().list()).tags.filter((tag) => !tag.builtIn).map((tag) => tag.name)).toEqual([
      "赛博",
    ]);
    expect((await asB().list()).tags.filter((tag) => !tag.builtIn).map((tag) => tag.name)).toEqual([
      "赛博",
    ]);
  });

  it("三种情形给出三个不同的码（界面据此才分得开「不存在 / 重名 / 成功」）", async () => {
    await asA().create({ name: "已占用" });
    const notFound = await envelope(asA().rename({ oldName: "没有的", newName: "X" }));
    const conflict = await envelope(asA().rename({ oldName: "古风", newName: "已占用" }));
    const ok = await envelope(asA().rename({ oldName: "古风", newName: "换新了" }));
    expect([notFound, conflict, ok]).toEqual(["NOT_FOUND", "CONFLICT", "OK"]);
  });

  it("同名改名早退：不抛错、不查也不改", async () => {
    const res = await asA().rename({ oldName: "古风", newName: "古风" });
    expect(res).toEqual({ ok: true, renamed: false, reason: "same-name" });
  });

  it("正常改名 → renamed:true 且落库", async () => {
    const res = await asA().rename({ oldName: "古风", newName: "水墨" });
    expect(res.renamed).toBe(true);
    expect((await asA().list()).tags.filter((tag) => !tag.builtIn).map((tag) => tag.name)).toEqual([
      "水墨",
    ]);
  });
});

describe("delete —— 幂等且不越权", () => {
  it("删别人的标签：deleted:false，别人的行还在", async () => {
    await workflowModelTagRepository.upsertByName("user-b", "赛博");
    const res = await asA().delete({ name: "赛博" });
    expect(res).toEqual({ ok: true, deleted: false });
    expect(await workflowModelTagRepository.findByUserAndName("user-b", "赛博")).not.toBeNull();
  });

  it("删不存在的标签同样不报错（重复点删除不该弹错误）", async () => {
    expect(await asA().delete({ name: "没有的" })).toEqual({
      ok: true,
      deleted: false,
    });
  });

  it("删自己的 → deleted:true 且行没了", async () => {
    await asA().create({ name: "临时" });
    expect((await asA().delete({ name: "临时" })).deleted).toBe(true);
    expect((await asA().list()).tags.filter((tag) => !tag.builtIn)).toHaveLength(0);
  });
});

describe("应用内置标签（#5695）", () => {
  it("list 自动补种内置标签；create 同名返回内置行", async () => {
    const listed = await asA().list();
    const builtin = listed.tags.find((tag) => tag.name === "MiniMax H3 Image");
    expect(builtin?.builtIn).toBe(true);

    const created = await asA().create({ name: "MiniMax H3 Image" });
    expect(created.tag.builtIn).toBe(true);
    expect(created.tag.id).toBe(builtin?.id);
  });

  it("正式包：内置标签改名 / 删除仍被拒（PRECONDITION_FAILED，且写函数一次都没调）", async () => {
    devState.dev = false;
    await asA().list();
    expect(await envelope(asA().rename({ oldName: "MiniMax H3 Image", newName: "改掉" }))).toBe(
      "PRECONDITION_FAILED",
    );
    expect(await envelope(asA().delete({ name: "MiniMax H3 Image" }))).toBe("PRECONDITION_FAILED");
    expect(renameBuiltinModelTag).not.toHaveBeenCalled();
    expect(removeBuiltinModelTag).not.toHaveBeenCalled();
  });

  it("开发检出：内置标签改名 / 删除放行并转发到注册表写函数（#5848）", async () => {
    await asA().list();
    const renamed = await asA().rename({ oldName: "MiniMax H3 Image", newName: "MiniMax H4" });
    expect(renamed.renamed).toBe(true);
    expect(renameBuiltinModelTag).toHaveBeenCalledWith(
      expect.objectContaining({ oldName: "MiniMax H3 Image", newName: "MiniMax H4" }),
    );
    const deleted = await asA().delete({ name: "MiniMax H3 Image" });
    expect(deleted.deleted).toBe(true);
    expect(removeBuiltinModelTag).toHaveBeenCalledWith(
      expect.objectContaining({ name: "MiniMax H3 Image" }),
    );
  });

  it("addBuiltin 对已存在的内置名幂等返回", async () => {
    const res = await asA().addBuiltin({ name: "MiniMax H3 Image" });
    expect(res.added).toBe(false);
    expect(res.tag?.builtIn).toBe(true);
  });
});
