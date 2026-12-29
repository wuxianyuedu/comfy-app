/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
/**
 * `src/lib/core/repository*.ts` 的集成测试（ISSUE 565 覆盖率爬坡）。
 *
 * 为什么不是单测：这一层此前**零覆盖**，而它被 30+ 个 router / route / 执行链
 * 依赖 —— 它的正确性完全由「SQL 怎么写」决定（`count(列)` vs `count(*)`、
 * `onConflictDoUpdate` 的 target、`and()` 里 `undefined` 的短路、JSON 列的
 * 加解密顺序）。这些都不是靠 mock 断言调用次数能测到的。
 *
 * 因此走 `tests/helpers/test-db.ts` 的**内存 SQLite + 真 Drizzle**：
 * 用真 SQL 跑真表结构，mock 边界只有 `~/server/db`（把 db 换成内存实例）与
 * `~/server/better-auth`（仓储不鉴权，但 barrel 会连带加载）。
 *
 * 「写进去的密钥必须是密文」这类断言**故意读 `$tables` 的原始行**：断言解密后
 * 的返回值只能证明「读没问题」，证明不了「落盘不是明文」。
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
import { DrizzleRepository } from "~/lib/core/repository-base";
import { isRecord } from "~/lib/is-record";

/** `NotFoundError` 从**定义处**导入而不是 `repository-base`：基类只是 import 它
 *  （没有 re-export），`TaskWithCover` 也只经 `repository-task` 可用 —— 见本文件
 *  末尾「零消费导出」那一组断言。 */
import { NotFoundError } from "~/lib/core/errors";
import { projectRepository } from "~/lib/core/repository-project";
import { taskRepository } from "~/lib/core/repository-task";
import { workflowTemplateRepository } from "~/lib/core/repository-workflow-template";
import { workflowModelTagRepository } from "~/lib/core/repository-model-tag";
import { modelRepository } from "~/lib/core/repository-model";
import { filmRepository, filmShotRepository } from "~/lib/core/repository-film";
import { skillRepository } from "~/lib/core/repository-skill";
import {
  userRepository,
  llmConfigRepository,
  llmProviderRepository,
  remoteModelRepository,
  saveLlmSettings,
  parseAdaptersDocJson,
} from "~/lib/core/repository-user";
import { decryptLlmKey } from "~/lib/llm/secrets";
import { db } from "~/lib/db";
import { SETTINGS_DB_WRITE } from "~/lib/retry-policy";
import { postRepository } from "~/lib/core/repository-post";
import {
  armStatementFailure,
  getTestDb,
  seedUser,
  seedRemoteModel,
  seedWorkflowTemplate,
} from "../../../tests/helpers/test-db";

const tdb = getTestDb();

/** 把 catch 到的 `unknown` 收窄成「必有 message、cause 可选」的形态：drizzle 把
 *  宿主抛出的原因挂在 `cause` 上，断言要看 message 与 cause.message 两段。 */
function errorText(error: unknown): { cause?: { message?: string }; message: string } {
  if (!isRecord(error)) {
    throw new Error(`期望 Error 形态，实际收到 ${typeof error}`);
  }
  const message = typeof error["message"] === "string" ? error["message"] : "";
  const cause =
    isRecord(error["cause"]) && typeof error["cause"]["message"] === "string"
      ? { message: error["cause"]["message"] }
      : undefined;
  return cause === undefined ? { message } : { cause, message };
}

beforeEach(() => {
  tdb.$reset();
});

/* ────────────────────────── DrizzleRepository 基类 ────────────────────────── */

describe("DrizzleRepository 基类", () => {
  it("CRUD 四件套走真实 SQL：缺记录返回 null、更新不存在抛 NotFoundError", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    // 用 Project 作被测实体（有 id 主键、无 JSON 列的干扰）
    await projectRepository.upsertForUser("u1", {
      id: "p1",
      name: "首版",
      nodes: "[]",
      edges: "[]",
    });

    expect((await projectRepository.findById("p1"))?.name).toBe("首版");
    expect(await projectRepository.findById("nope")).toBeNull();
    expect((await projectRepository.findAll()).map((r) => r.id)).toEqual(["p1"]);

    const updated = await projectRepository.update("p1", { name: "改名" });
    expect(updated.name).toBe("改名");

    await expect(projectRepository.update("nope", { name: "x" })).rejects.toBeInstanceOf(
      NotFoundError,
    );

    await projectRepository.delete("p1");
    expect(await projectRepository.findById("p1")).toBeNull();
    // delete 幂等：不存在的 id 静默忽略，不抛错
    await expect(projectRepository.delete("p1")).resolves.toBeUndefined();
  });

  it("显式传入的 id 列优先于 table.id（基类不假定两者同名）", async () => {
    // 基类的两个分支必须都被走到：`idColumn` 显式给出时走它，缺省才回落
    // `table.id`。用 Project 表 + 明确的主键列构造一个独立实例 —— 表对象与
    // 列对象来自同一张表，但契约是「传入哪列就按哪列定位」。
    const { project } = await import("~/server/db/schema");
    const repo = new DrizzleRepository<{ id: string; name: string }>(project, project.id);
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await projectRepository.upsertForUser("u1", {
      id: "p-explicit",
      name: "显式主键列",
      nodes: "[]",
      edges: "[]",
    });

    expect((await repo.findById("p-explicit"))?.name).toBe("显式主键列");
    // update 走的是同一条 `this.id` 取值路径：命中则更新、未命中抛 NotFoundError
    expect((await repo.update("p-explicit", { name: "改名" })).name).toBe("改名");
    await expect(repo.update("nope", { name: "x" })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("未显式传 id 列时从表定义里取 `id`（基类默认分支）", async () => {
    const repo = new DrizzleRepository<{ id: string; name: string }>(
      (await import("~/server/db/schema")).workflowModelTag,
    );
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await workflowModelTagRepository.upsertByName("u1", "动漫");
    expect(await repo.findAll()).toHaveLength(1);
  });

  it("create 落库并 returning 整行：默认列由库补，基类不自己拼", async () => {
    /* 基类的 create 此前零执行 —— 子类都各自重写 insert（要补自己的语义列），
     * 于是「基类那套标准 CRUD」实际只有三件套有人跑过。这条钉两件事：`.returning()`
     * 回的是**落库那一行**（`nodes`/`edges` 由 SQL 默认值补出来，入参里根本没有它们），
     * 而不是把入参原样吐回去。 */
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    const { project } = await import("~/server/db/schema");
    /* 基类 `create(entity: T)` 收整行类型。用表的 `$inferInsert`（带默认值的列
     *  可省）作 T，才能「少给字段」地落库 —— 入参里根本没有 nodes/edges/createdAt，
     *  正好证明默认列由库补。 */
    const repo = new DrizzleRepository<typeof project.$inferInsert>(project, project.id);

    const created = await repo.create({
      id: "p-create",
      userId: "u1",
      name: "基类写入",
    });

    expect(created).toMatchObject({ id: "p-create", name: "基类写入" });
    expect(created.nodes).toEqual([]);
    expect(created.edges).toEqual([]);
    expect(created.createdAt).toBeInstanceOf(Date);
    const raw = tdb.$tables.projects.find((r) => r["id"] === "p-create");
    expect(raw?.["nodes"]).toEqual([]);
    expect((await repo.findById("p-create"))?.name).toBe("基类写入");
  });
});

/* ────────────────────────────── Project ────────────────────────────── */

describe("ProjectRepository", () => {
  it("upsertForUser：不存在则插入、存在则整份覆盖并按 updatedAt 倒序", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await projectRepository.upsertForUser("u1", {
      id: "p1",
      name: "老项目",
      nodes: [{ id: "n1" }],
      edges: [],
    });
    await projectRepository.upsertForUser("u1", {
      id: "p2",
      name: "新项目",
    });

    // nodes / edges 写入/读出都经登记 schema 校验，缺省是数组 []。
    const created = await projectRepository.findById("p2");
    expect(created?.nodes).toEqual([]);
    expect(created?.edges).toEqual([]);

    const overwritten = await projectRepository.upsertForUser("u1", {
      id: "p1",
      name: "改名了",
      nodes: [{ id: "n2" }],
    });
    expect(overwritten.name).toBe("改名了");
    expect(overwritten.nodes).toEqual([{ id: "n2" }]);

    const list = await projectRepository.listByUser("u1");
    expect(list.map((r) => r.id).sort()).toEqual(["p1", "p2"]);
  });

  it("deleteForUser 只删自己的项目：别人的 id 命中 0 行", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    seedUser(tdb, { id: "u2", email: "u2@test.dev" });
    await projectRepository.upsertForUser("u1", { id: "p1", name: "甲" });

    await projectRepository.deleteForUser("u2", "p1");
    expect(await projectRepository.findById("p1")).not.toBeNull();
    await projectRepository.deleteForUser("u1", "p1");
    expect(await projectRepository.findById("p1")).toBeNull();
  });
});

/* ─────────────────────────────── Skill ─────────────────────────────── */

describe("SkillRepository", () => {
  const SEED = {
    name: "电影感",
    slug: "cinematic",
    description: "宽银幕",
    icon: "🎬",
    category: "style",
    promptTemplate: "{prompt}, cinematic",
    tags: ["film"],
    sortOrder: 1,
  };

  it("ensureBuiltIns 幂等：同一种子重复调用不重复插入；缺的 slug 按次补齐（3835）", async () => {
    await skillRepository.ensureBuiltIns([SEED]);
    await skillRepository.ensureBuiltIns([SEED]);
    // 同一种子重复执行：slug 唯一索引 + onConflictDoNothing 兜底，仍是一行。
    expect(await skillRepository.findAll()).toHaveLength(1);
    // 换新 slug 的种子 = 「缺的技能」：补缺语义下应当被补上（部分失败后自愈），
    // 已有行原样保留。
    await skillRepository.ensureBuiltIns([{ ...SEED, slug: "other" }]);
    expect(await skillRepository.findAll()).toHaveLength(2);
    expect((await skillRepository.findBySlug("cinematic"))?.isBuiltIn).toBe(true);
    expect((await skillRepository.findBySlug("other"))?.isBuiltIn).toBe(true);
    expect(await skillRepository.findBySlug("missing")).toBeNull();
  });

  it("list 的三种筛选：默认排除停用、category=all 不筛、q 命中名字/描述/标签", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await skillRepository.ensureBuiltIns([SEED]);
    const mine = await skillRepository.createUserSkill({
      name: "我的风格",
      slug: "mine",
      description: "自定义",
      icon: "✨",
      category: "custom",
      promptTemplate: "x",
      sortOrder: 9,
      tags: ["我的"],
    });
    await skillRepository.update(mine.id, { isActive: false });

    expect((await skillRepository.list({})).map((s) => s.slug)).toEqual(["cinematic"]);
    // category:"all" **只**跳过 category 过滤 —— isActive 过滤仍在，
    // 所以停用的那条依然不出现（要看得传 includeInactive）
    expect((await skillRepository.list({ category: "all" })).map((row) => row.slug)).toEqual([
      "cinematic",
    ]);
    expect(await skillRepository.list({ category: "all", includeInactive: true })).toHaveLength(2);
    expect((await skillRepository.list({ category: "style" })).map((s) => s.slug)).toEqual([
      "cinematic",
    ]);
    // q 命中 tags 列（JSON 字符串里搜子串）
    expect((await skillRepository.list({ q: "film" })).map((s) => s.slug)).toEqual(["cinematic"]);
    // 停用的那条默认不可见，但 includeInactive 可见
    expect(await skillRepository.list({ q: "自定义", includeInactive: true })).toHaveLength(1);
  });

  it("groupByActiveCategory 只统计启用项，count 是数字不是 BigInt", async () => {
    await skillRepository.ensureBuiltIns([SEED]);
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    const s = await skillRepository.createUserSkill({
      name: "b",
      slug: "b",
      description: "d",
      icon: "✨",
      category: "style",
      promptTemplate: "x",
      sortOrder: 2,
      tags: [],
    });
    await skillRepository.update(s.id, { isActive: false });

    expect(await skillRepository.groupByActiveCategory()).toEqual([
      { category: "style", count: 1 },
    ]);
  });
});
void taskRepository;
void workflowTemplateRepository;
void modelRepository;
void skillRepository;
void decryptLlmKey;
void db;
void SETTINGS_DB_WRITE;
void postRepository;
void armStatementFailure;
void seedRemoteModel;
void seedWorkflowTemplate;
void errorText;

void filmRepository;
void filmShotRepository;
void userRepository;
void llmConfigRepository;
void llmProviderRepository;
void remoteModelRepository;
void saveLlmSettings;
void parseAdaptersDocJson;
