/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
/**
 * `src/lib/core/repository*.ts` 的集成测试（ISSUE #565 覆盖率爬坡）。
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
import type { RemoteModelAdaptersDoc } from "~/lib/workshop/remote-model-adapter";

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
import type { DbExecutor } from "~/lib/core/repository-executor-types";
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
  const message = typeof error.message === "string" ? error.message : "";
  const cause =
    isRecord(error.cause) && typeof error.cause.message === "string"
      ? { message: error.cause.message }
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
    const raw = tdb.$tables.projects.find((r) => r.id === "p-create");
    expect(raw?.nodes).toEqual([]);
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

  it("ensureBuiltIns 幂等：同一种子重复调用不重复插入；缺的 slug 按次补齐（#3835）", async () => {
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

/* ──────────────────────────── WorkflowModelTag ──────────────────────────── */

describe("WorkflowModelTagRepository", () => {
  it("upsertByName 幂等：同名复用既有行，不新增", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    const first = await workflowModelTagRepository.upsertByName("u1", "SDXL");
    const second = await workflowModelTagRepository.upsertByName("u1", "SDXL");
    expect(second.id).toBe(first.id);
    expect(await workflowModelTagRepository.findAll()).toHaveLength(1);
  });

  it("listByUser 的 count 用的是 count(列)：未绑定标签显示 0 而不是 1", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await workflowModelTagRepository.upsertByName("u1", "空标签");
    const bound = await workflowModelTagRepository.upsertByName("u1", "已绑定");
    // 只给**已存在**的标签挂一个模板（seedWorkflowTemplate 的 modelTags 会自己
    // 再建同名标签行，撞 userId+name 唯一约束，所以这里走 setModelTags）
    seedWorkflowTemplate(tdb, { id: "wt1", userId: "u1" });
    await workflowTemplateRepository.setModelTags("wt1", [bound.id]);

    const rows = await workflowModelTagRepository.listByUser("u1");
    expect(rows.map(({ name, count }) => ({ name, count }))).toEqual([
      { name: "已绑定", count: 1 },
      { name: "空标签", count: 0 },
    ]);
    expect(rows.every((r) => typeof r.id === "string" && r.id !== "")).toBe(true);
  });

  it("listByUser 带每标签的模式占用明细：按模式去重、标出工作流名与本地/在线（ISSUE #4102）", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    const tag = await workflowModelTagRepository.upsertByName("u1", "z-image");
    /* 本地工作流（有 sourcePath）占文生图 + 图生图两个模式。 */
    seedWorkflowTemplate(tdb, {
      id: "wt-local",
      userId: "u1",
      name: "local-wf",
      modes: '["T2I","I2I"]',
      sourcePath: "G:/workflows/local.json",
    });
    /* 在线工作流（无 sourcePath）占文生视频。 */
    seedWorkflowTemplate(tdb, {
      id: "wt-online",
      userId: "u1",
      name: "online-wf",
      modes: '["T2V"]',
    });
    await workflowTemplateRepository.setModelTags("wt-local", [tag.id]);
    await workflowTemplateRepository.setModelTags("wt-online", [tag.id]);

    const rows = await workflowModelTagRepository.listByUser("u1");
    const row = rows.find((r) => r.name === "z-image")!;
    expect(row.modeBindings).toEqual([
      { mode: "T2I", workflowName: "local-wf", local: true },
      { mode: "I2I", workflowName: "local-wf", local: true },
      { mode: "T2V", workflowName: "online-wf", local: false },
    ]);
    /* count 仍是工作流绑定数（删除标签的连带面，确认弹窗用）。 */
    expect(row.count).toBe(2);
  });

  it("listBindingsByTagName 查别的模板对某标签的占用，排除自身（ISSUE #4102 冲突校验用）", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    const tag = await workflowModelTagRepository.upsertByName("u1", "z-image");
    seedWorkflowTemplate(tdb, { id: "wt-a", userId: "u1", name: "wf-a", modes: '["T2I","I2I"]' });
    seedWorkflowTemplate(tdb, { id: "wt-b", userId: "u1", name: "wf-b", modes: '["T2V"]' });
    await workflowTemplateRepository.setModelTags("wt-a", [tag.id]);
    await workflowTemplateRepository.setModelTags("wt-b", [tag.id]);

    const others = await workflowModelTagRepository.listBindingsByTagName("u1", "z-image", "wt-a");
    expect(others).toEqual([{ templateId: "wt-b", workflowName: "wf-b", modes: ["T2V"] }]);
    /* 排除自己也成立：查 wt-b 时只回 wt-a。 */
    const fromB = await workflowModelTagRepository.listBindingsByTagName("u1", "z-image", "wt-b");
    expect(fromB.map((r) => r.templateId)).toEqual(["wt-a"]);
    /* 别人的标签查不到。 */
    expect(await workflowModelTagRepository.listBindingsByTagName("u2", "z-image", "wt-a")).toEqual(
      [],
    );
  });

  it("upsertByNames 批量补齐缺失标签并按输入顺序返回 id；重复名收敛为同一个", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    const first = await workflowModelTagRepository.upsertByNames("u1", ["风景", "赛博", "风景"]);
    expect(first).toHaveLength(3);
    expect(first[0]).toBe(first[2]);

    const again = await workflowModelTagRepository.upsertByNames("u1", ["风景", "新建"]);
    expect(again[0]).toBe(first[0]);
    expect(again[1]).not.toBe(first[0]);
    expect(await workflowModelTagRepository.listByUser("u1")).toHaveLength(3);
  });

  it("rename 与 deleteById；listIdsByNames 空数组短路且不误命中他人标签", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    seedUser(tdb, { id: "u2", email: "u2@test.dev" });
    const a = await workflowModelTagRepository.upsertByName("u1", "甲");
    await workflowModelTagRepository.upsertByName("u2", "甲");

    expect(await workflowModelTagRepository.listIdsByNames("u1", [])).toEqual([]);
    expect(await workflowModelTagRepository.listIdsByNames("u1", ["甲"])).toEqual([{ id: a.id }]);
    expect(await workflowModelTagRepository.findByUserAndName("u1", "乙")).toBeNull();

    const renamed = await workflowModelTagRepository.rename(a.id, "乙");
    expect(renamed).toMatchObject({ name: "乙", count: 0 });

    // 改名按 id 更新、绑定按 id 存（#4986）：已绑定的工作流不断链，读侧立刻见新名。
    const wtId = "wt-rename-keeps-binding";
    seedWorkflowTemplate(tdb, { id: wtId, userId: "u1" });
    await workflowTemplateRepository.setModelTags(wtId, [a.id]);
    expect(await workflowModelTagRepository.getTemplateTagRows([wtId])).toEqual([
      { templateId: wtId, name: "乙" },
    ]);
    expect(await workflowModelTagRepository.listByUser("u1")).toMatchObject([
      { id: a.id, name: "乙", count: 1 },
    ]);

    await workflowModelTagRepository.deleteById(a.id);
    expect(await workflowModelTagRepository.findById(a.id)).toBeNull();
  });

  it("getTemplateTagRows 空数组短路；templateHasTagIdsWhere 能组合进模板查询", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    const tag = await workflowModelTagRepository.upsertByName("u1", "动漫");
    const wtId = "wt1";
    seedWorkflowTemplate(tdb, { id: wtId, userId: "u1" });
    await workflowTemplateRepository.setModelTags(wtId, [tag.id]);

    expect(await workflowModelTagRepository.getTemplateTagRows([])).toEqual([]);
    expect(await workflowModelTagRepository.getTemplateTagRows([wtId])).toEqual([
      { templateId: "wt1", name: "动漫" },
    ]);

    const hit = await workflowTemplateRepository.listForUser("u1", {
      where: workflowModelTagRepository.templateHasTagIdsWhere([tag.id]),
    });
    expect(hit.map((t) => t.id)).toEqual(["wt1"]);
    const miss = await workflowTemplateRepository.listForUser("u1", {
      where: workflowModelTagRepository.templateHasTagIdsWhere(["nope"]),
    });
    expect(miss).toEqual([]);
  });

  it("listForUser 只取列表页要用的列：大字段 positions 不下发", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "wt-pos",
      userId: "u1",
      positions: { "1": [10, 20] },
    });

    const rows = await workflowTemplateRepository.listForUser("u1");
    expect(rows).toHaveLength(1);
    const row: Record<string, unknown> = { ...rows[0]! };
    /* 判据是「列投影真的生效」而不是「值恰好为空」：`select()` 会把大列
     * 取出来，投影不会 —— 两种写法下 `row.positions` / `row.rawJson` 都为
     * `undefined`，所以这里断的是**键不在行对象上**。真正要拦的回归是有人把
     * `LIST_ROW_COLUMNS` 换回 `select()`，那样这些键会重新出现（#4557：
     * rawJson 单行可达数 MB，库大时列表线性变慢的存储侧根源）。 */
    expect("positions" in row).toBe(false);
    expect("rawJson" in row).toBe(false);
    // 列表页真正要用的列一个都不能少（少一列 = 列表静默缺字段）。
    expect(row.id).toBe("wt-pos");
    expect(typeof row.taskType).toBe("string");
    /* hasRaw 物化列：seed 没带（NULL）→ 列表查询惰性回填，按 rawJson 形状判真。 */
    expect(row.hasRaw).toBe(true);
  });

  it("hasRaw 物化：写入 rawJson 时随批更新，存量 NULL 行由列表查询回填", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    /* seed 默认带 RAW 原件，但**不写 hasRaw** —— 模拟加列前的存量行。 */
    seedWorkflowTemplate(tdb, { id: "wt-legacy", userId: "u1" });
    seedWorkflowTemplate(tdb, {
      id: "wt-empty",
      userId: "u1",
      rawJson: null,
      name: "空原件行",
    });

    // 回填：nodes 非空数组 → true；rawJson 为 null → false。
    await workflowTemplateRepository.listForUser("u1");
    const legacy = await workflowTemplateRepository.findById("wt-legacy");
    const emptyRow = await workflowTemplateRepository.findById("wt-empty");
    expect(legacy?.hasRaw).toBe(true);
    expect(emptyRow?.hasRaw).toBe(false);

    // 写入 rawJson 时随批物化：清空原件 → false。
    await workflowTemplateRepository.update("wt-legacy", { rawJson: null });
    expect((await workflowTemplateRepository.findById("wt-legacy"))?.hasRaw).toBe(false);
    // patch 不带 rawJson = 该列不动，hasRaw 保持原值。
    await workflowTemplateRepository.update("wt-legacy", { name: "改名不动原件" });
    expect((await workflowTemplateRepository.findById("wt-legacy"))?.hasRaw).toBe(false);
    // 再写回非空原件 → true。
    await workflowTemplateRepository.update("wt-legacy", {
      rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
    });
    expect((await workflowTemplateRepository.findById("wt-legacy"))?.hasRaw).toBe(true);
    // createImported 同口径物化。
    const created = await workflowTemplateRepository.createImported({
      userId: "u1",
      name: "导入行",
      taskType: "T2I",
      rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
    });
    expect(created.hasRaw).toBe(true);
  });
});

/* ────────────────────────────── WorkflowTemplate ────────────────────────────── */

describe("WorkflowTemplateRepository", () => {
  it("ensureBuiltIns 幂等：按稳定 id 只补缺，不覆盖用户改名（#5377）", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    const seed = {
      id: "builtin-t2i",
      name: "内置工作流",
      taskType: "T2I",
      modes: ["T2I"],
      defaultMode: "T2I",
      rawJson: { nodes: [{ id: 1 }] },
      paramMap: { source: { "mode:T2I": { prompt: "1::widget::value" } } },
      workflowIO: { "1::widget::value": { type: "string" } },
      positions: null,
      hasRaw: true,
      timeoutMs: null,
    };
    await workflowTemplateRepository.ensureBuiltIns("u1", [seed]);
    await workflowTemplateRepository.ensureBuiltIns("u1", [seed]);
    const rows = await workflowTemplateRepository.listByUser("u1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "builtin-t2i",
      name: "内置工作流",
      sourcePath: null,
      hasRaw: true,
    });
    /* 用户改名后仍按稳定 id 认得这条固件，不会多出一条、也不把名字改回去。 */
    await workflowTemplateRepository.update("builtin-t2i", { name: "用户改名" });
    await workflowTemplateRepository.ensureBuiltIns("u1", [seed]);
    const after = await workflowTemplateRepository.listByUser("u1");
    expect(after.length).toBe(1);
    expect(after[0]?.name).toBe("用户改名");
  });

  it("ensureBuiltIns 把按工作流超时折进 paramMap（#5378 预留）", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await workflowTemplateRepository.ensureBuiltIns("u1", [
      {
        id: "builtin-timeout",
        name: "带超时的工作流",
        taskType: "T2I",
        modes: ["T2I"],
        defaultMode: "T2I",
        rawJson: { nodes: [{ id: 1 }] },
        paramMap: { source: { "mode:T2I": { prompt: "1::widget::value" } } },
        workflowIO: {},
        positions: null,
        hasRaw: true,
        timeoutMs: 900_000,
      },
    ]);
    const row = await workflowTemplateRepository.findById("builtin-timeout");
    expect(row?.paramMap).toMatchObject({ timeoutMs: 900_000 });
  });

  it("createImported 落库字段可读回；setModelTags 整份覆盖关联", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    const created = await workflowTemplateRepository.createImported({
      userId: "u1",
      name: "工作流 A",
      taskType: "I2V",
      paramMap: { seed: "1" },
      rawJson: { raw: true },
      positions: { p: 1 },
      sourcePath: "/tmp/a.json",
      sourceChecksum: "abc",
      sourceMtime: 123,
      modes: ["flf2v", "i2v"],
      defaultMode: "i2v",
    });
    expect(created).toMatchObject({
      name: "工作流 A",
      taskType: "I2V",
      // modes 是 text(JSON) 列：仓储写入时 JSON.stringify，读回是**字符串**
      modes: '["flf2v","i2v"]',
      defaultMode: "i2v",
      sourceMtime: 123,
      sourceChecksum: "abc",
    });
    expect(created.rawJson).toEqual({ raw: true });

    const tagA = await workflowModelTagRepository.upsertByName("u1", "A");
    const tagB = await workflowModelTagRepository.upsertByName("u1", "B");
    await workflowTemplateRepository.setModelTags(created.id, [tagA.id, tagB.id]);
    expect(await workflowModelTagRepository.getTemplateTagRows([created.id])).toHaveLength(2);
    // 再设一次 → 旧关联被清掉（不是追加）
    await workflowTemplateRepository.setModelTags(created.id, [tagB.id]);
    expect(await workflowModelTagRepository.getTemplateTagRows([created.id])).toEqual([
      { templateId: created.id, name: "B" },
    ]);
    // 空数组 = 解绑全部
    await workflowTemplateRepository.setModelTags(created.id, []);
    expect(await workflowModelTagRepository.getTemplateTagRows([created.id])).toEqual([]);
  });

  it("findByIdForUser 隔离他人数据；relinkSourcePath 只改路径两列", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    seedUser(tdb, { id: "u2", email: "u2@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "wt1",
      userId: "u1",
      name: "甲的工作流",
      rawJson: { keep: true },
    });

    expect(await workflowTemplateRepository.findByIdForUser("u2", "wt1")).toBeNull();
    expect((await workflowTemplateRepository.findByIdForUser("u1", "wt1"))?.name).toBe(
      "甲的工作流",
    );
    expect((await workflowTemplateRepository.findByIdForUser("u1", "wt1"))?.id).toBe("wt1");

    await workflowTemplateRepository.relinkSourcePath("wt1", {
      sourcePath: "/tmp/new.json",
      sourceMtime: 999,
    });
    const after = await workflowTemplateRepository.findById("wt1");
    expect(after).toMatchObject({
      sourcePath: "/tmp/new.json",
      sourceMtime: 999,
      // 不带 _select 的 full row 读法仍保留 rawJson 列
      name: "甲的工作流",
    });

    expect(await workflowTemplateRepository.listByUser("u2")).toEqual([]);
    expect((await workflowTemplateRepository.listByUser("u1")).map((t) => t.id)).toEqual(["wt1"]);
  });
});

/* ──────────────────────────── Model / UserModelConfig ──────────────────────────── */

describe("ModelRepository", () => {
  it("upsertScanned 按 (fileName,folder) 冲突更新；disableAllLocal 只动 LOCAL", async () => {
    await modelRepository.upsertScanned({
      fileName: "a.safetensors",
      folder: "checkpoints",
      name: "A v1",
      type: "CHECKPOINT",
      baseModel: "SDXL",
    });
    await modelRepository.upsertScanned({
      fileName: "a.safetensors",
      folder: "checkpoints",
      name: "A v2",
      type: "CHECKPOINT",
      baseModel: "SDXL",
    });
    const rows = await modelRepository.findAll();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).toBe("A v2");

    await modelRepository.disableAllLocal();
    expect(await modelRepository.findAll()).toHaveLength(1);
    expect((await modelRepository.findAll())[0]!.isAvailable).toBe(false);
  });

  it("upsertScannedMany 批量写入，冲突时按 (fileName,folder) 更新", async () => {
    await modelRepository.upsertScannedMany([
      {
        fileName: "a.safetensors",
        folder: "checkpoints",
        name: "A v1",
        type: "CHECKPOINT",
        baseModel: "SDXL",
      },
      {
        fileName: "b.safetensors",
        folder: "checkpoints",
        name: "B v1",
        type: "CHECKPOINT",
        baseModel: "SDXL",
      },
    ]);
    expect(await modelRepository.findAll()).toHaveLength(2);

    await modelRepository.upsertScannedMany([
      {
        fileName: "a.safetensors",
        folder: "checkpoints",
        name: "A v2",
        type: "CHECKPOINT",
        baseModel: "Flux",
      },
    ]);
    const rows = await modelRepository.findAll();
    expect(rows).toHaveLength(2);
    const updated = rows.find((row) => row.fileName === "a.safetensors");
    expect(updated?.name).toBe("A v2");
    expect(updated?.baseModel).toBe("Flux");
    expect(updated?.isAvailable).toBe(true);
  });

  it("upsertScannedMany 跨分片不丢行（超过单条 INSERT 的行数上限）", async () => {
    const inputs = Array.from({ length: 401 }, (_, index) => ({
      fileName: `m${index}.safetensors`,
      folder: "checkpoints",
      name: `M${index}`,
      type: "CHECKPOINT",
      baseModel: "SDXL",
    }));
    await modelRepository.upsertScannedMany(inputs);
    expect(await modelRepository.findAll()).toHaveLength(401);
  });

  it("list 只出可用项，支持 type 与 q（like）筛选、上限 300", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    await modelRepository.upsertScanned({
      fileName: "a.safetensors",
      folder: "checkpoints",
      name: "DreamShaper",
      type: "CHECKPOINT",
      baseModel: "SDXL",
    });
    await modelRepository.upsertScanned({
      fileName: "b.safetensors",
      folder: "loras",
      name: "AnimeLine",
      type: "LORA",
      baseModel: "SDXL",
    });
    await modelRepository.setAvailabilityByFolder("loras", false);

    const listed = await modelRepository.list();
    expect(listed.rows.map((m) => m.name)).toEqual(["DreamShaper"]);
    /* total 是同条件下的可用模型总数（#4049）：rows 封顶 300，超限时可表达「还有更多」。 */
    expect(listed.total).toBe(1);
    expect((await modelRepository.list({ type: "LORA" })).rows).toEqual([]);
    expect((await modelRepository.list({ q: "dream" })).rows.map((m) => m.name)).toEqual([
      "DreamShaper",
    ]);
  });

  it("listAvailableFileNamesByFolders 空数组短路、去重且排序", async () => {
    /* SAFETY: 类型断言已复核 */
    for (const [fileName, folder] of [
      ["b.safetensors", "checkpoints"],
      ["a.safetensors", "checkpoints"],
    ] as const) {
      await modelRepository.upsertScanned({
        fileName,
        folder,
        name: fileName,
        type: "CHECKPOINT",
        baseModel: "SDXL",
      });
    }
    expect(await modelRepository.listAvailableFileNamesByFolders([])).toEqual([]);
    expect(await modelRepository.listAvailableFileNamesByFolders(["checkpoints"])).toEqual([
      "a.safetensors",
      "b.safetensors",
    ]);
    expect(await modelRepository.listAvailableFileNamesByFolders(["missing"])).toEqual([]);
  });

  it("countsByFolder 只数可用项、按文件夹分组", async () => {
    await modelRepository.upsertScanned({
      fileName: "a.safetensors",
      folder: "checkpoints",
      name: "A",
      type: "CHECKPOINT",
      baseModel: "SDXL",
    });
    await modelRepository.upsertScanned({
      fileName: "b.safetensors",
      folder: "loras",
      name: "B",
      type: "LORA",
      baseModel: "SDXL",
    });
    // 不可用的一行不进计数
    await modelRepository.setAvailabilityByFolder("loras", false);

    expect(await modelRepository.countsByFolder()).toEqual({ checkpoints: 1 });
  });
});

/* ─────────────────────────────── Task ─────────────────────────────── */

describe("TaskRepository", () => {
  const queued = {
    userId: "u1",
    type: "TXT2IMG",
    prompt: "一只猫",
    params: { steps: 20 },
    workflowName: "wf-a",
  };

  beforeEach(() => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    seedUser(tdb, { id: "u2", email: "u2@test.dev" });
  });

  it("findByIdsWithImages 与逐条 findByIdWithImages 等价，且去重 / 缺行不补位（#5149）", async () => {
    const a = await taskRepository.createQueued({ ...queued });
    const b = await taskRepository.createQueued({ ...queued });
    const [withImagesA, withImagesB] = await Promise.all([
      taskRepository.findByIdWithImages(a.id),
      taskRepository.findByIdWithImages(b.id),
    ]);
    const batch = await taskRepository.findByIdsWithImages([a.id, a.id, b.id, "missing-task-id"]);
    expect(batch).toHaveLength(2);
    expect(batch.map((row) => row.id).sort()).toEqual([a.id, b.id].sort());
    const byId = new Map(batch.map((row) => [row.id, row]));
    expect(byId.get(a.id)?.images).toEqual(withImagesA?.images);
    expect(byId.get(b.id)?.images).toEqual(withImagesB?.images);
    /* 窄投影：重列那四个字段根本不在返回行上。 */
    expect(byId.get(a.id)).not.toHaveProperty("workflowSnapshot");
    expect(await taskRepository.findByIdsWithImages([])).toEqual([]);
  });

  it("countStatusesWithToday 与三次独立 count 等价（#5124 合并重复聚合）", async () => {
    const a = await taskRepository.createQueued({ ...queued });
    const b = await taskRepository.createQueued({ ...queued, projectId: "p1" });
    await taskRepository.finalizeSuccess(a.id, { resultImages: [], params: {} });
    expect(b.projectId).toBe("p1");

    const filter = { projectId: undefined, statusList: undefined };
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const combined = await taskRepository.countStatusesWithToday("u1", filter, todayStart);
    const [total, statusCounts, todayCounts] = await Promise.all([
      taskRepository.countByUser("u1", filter),
      taskRepository.countByStatusByUser("u1", filter),
      taskRepository.countByStatusByUser("u1", filter, todayStart),
    ]);
    expect(combined).toEqual({ total, statusCounts, todayCounts });
    expect(combined.total).toBe(2);
  });

  it("createQueued 落 QUEUED 且可带 projectId / snapshot；listByUser 支持分页与状态过滤", async () => {
    const t1 = await taskRepository.createQueued({
      ...queued,
      projectId: "p1",
      shotId: "s7",
      workflowSnapshot: { nodes: [] },
      referenceImages: ["a.png"],
    });
    expect(t1).toMatchObject({
      status: "QUEUED",
      projectId: "p1",
      shotId: "s7",
    });
    // 归属列要真落盘、真读得回来（内存 SQLite 真库，不是 mock 的调用断言）
    expect((await taskRepository.findById(t1.id))?.shotId).toBe("s7");
    expect(t1.workflowSnapshot).toEqual({ nodes: [] });

    const t2 = await taskRepository.createQueued(queued);
    await taskRepository.finalizeFailure(t2.id, "炸了");

    expect(await taskRepository.listByUser("u1")).toHaveLength(2);
    expect(await taskRepository.listByUser("u1", { take: 1 })).toHaveLength(1);
    // skip 单独给（不带 take）：SQLite 的 OFFSET 必须跟 LIMIT，
    // 此前这里会生成 `limit -1 offset ?` 并抛 `near "offset": syntax error`
    expect(await taskRepository.listByUser("u1", { skip: 1 })).toHaveLength(1);
    expect(
      (await taskRepository.listByUser("u1", { statusList: ["FAILED"] })).map((r) => r.id),
    ).toEqual([t2.id]);
    expect(await taskRepository.listByUser("u1", { projectId: "p1" })).toHaveLength(1);
    // 只出自己的
    expect(await taskRepository.listByUser("u2")).toEqual([]);
    // 不传归属的旧形状调用点落 NULL（不能污染成空串，否则「无归属」与「归属为空」
    // 在库里同形）——放在用例末尾：它新增一行，会改变上面的条数断言。
    expect((await taskRepository.createQueued(queued)).shotId).toBeNull();
  });

  it("listByUser / findByProjectIdWithImages 不拉四个重列（#4411）", async () => {
    const { task } = await import("~/server/db/schema");
    const { eq } = await import("drizzle-orm");
    const t = await taskRepository.createQueued({
      ...queued,
      projectId: "p1",
      workflowSnapshot: { nodes: [{ heavy: "x".repeat(2048) }] },
      execPayload: { raw: { nodes: [] } },
    });
    /* rawCli / logs 是执行侧收口才写的列：测试里直接落库，形状与执行后一致。 */
    await tdb
      .update(task)
      .set({ rawCli: ["x".repeat(4096)], logs: [{ level: "info", line: "boot" }] })
      .where(eq(task.id, t.id));

    /* 两个分页口径（take 走 relational findMany / 只给 skip 走普通 select）都必须
     * 裁掉重列 —— 列表页把它们整批拉回再丢弃，node:sqlite 的同步反序列化直接压
     * 在事件循环上。 */
    const card = await taskRepository.listByUser("u1", { take: 1, includeImages: true });
    expect(card[0]?.images).toBeDefined();
    for (const heavy of ["execPayload", "rawCli", "workflowSnapshot", "logs"]) {
      expect(heavy in (card[0] ?? {})).toBe(false);
    }
    const paged = await taskRepository.listByUser("u1", { skip: 0, includeImages: true });
    expect(paged[0]?.images).toBeDefined();
    for (const heavy of ["execPayload", "rawCli", "workflowSnapshot", "logs"]) {
      expect(heavy in (paged[0] ?? {})).toBe(false);
    }

    /* 详情路径不受影响：仍取全列（重绘 / 放大要读 snapshot）。 */
    const detail = await taskRepository.findByIdWithImages(t.id);
    expect(detail).toMatchObject({ execPayload: { raw: { nodes: [] } } });
    expect(detail?.rawCli).toEqual(["x".repeat(4096)]);

    /* project.outputs 的取数路径：列裁剪 + take 下推。 */
    await taskRepository.createQueued({ ...queued, projectId: "p1" });
    const outs = await taskRepository.findByProjectIdWithImages("p1");
    expect(outs).toHaveLength(2);
    for (const heavy of ["execPayload", "rawCli", "workflowSnapshot", "logs"]) {
      expect(heavy in (outs[0] ?? {})).toBe(false);
    }
    const firstPage = await taskRepository.findByProjectIdWithImages("p1", { take: 1 });
    expect(firstPage).toHaveLength(1);
  });

  it("listByUser includeImages 走关系装载：封面优先、sortIndex 升序", async () => {
    const t = await taskRepository.createQueued(queued);
    await taskRepository.createImages(t.id, [
      {
        localPath: "b.png",
        sortIndex: 1,
        isCover: false,
        mediaType: "image",
        seed: null,
      },
      {
        localPath: "cover.png",
        sortIndex: 5,
        isCover: true,
        mediaType: "image",
        seed: "7",
      },
      {
        localPath: "a.png",
        sortIndex: 0,
        isCover: false,
        mediaType: "image",
        seed: null,
      },
    ]);

    const [row] = await taskRepository.listByUser("u1", {
      includeImages: true,
    });
    expect(row!.images.map((i) => i.localPath)).toEqual(["cover.png", "a.png", "b.png"]);
    // includeImages 也支持 take / skip（relational query API 那条分支，
    // 与上面普通 select 分支是**两套** LIMIT/OFFSET 生成逻辑，得各测一遍）
    expect(
      await taskRepository.listByUser("u1", {
        includeImages: true,
        take: 1,
        skip: 0,
      }),
    ).toHaveLength(1);
    expect(await taskRepository.listByUser("u1", { includeImages: true, skip: 1 })).toHaveLength(0);
  });

  it("findByIdForUser 隔离他人；updateStatusForUser 对他人任务抛 NotFoundError", async () => {
    const t = await taskRepository.createQueued(queued);
    expect(await taskRepository.findByIdForUser("u1", t.id)).not.toBeNull();
    expect(await taskRepository.findByIdForUser("u2", t.id)).toBeNull();

    const updated = await taskRepository.updateStatusForUser("u1", t.id, "RUNNING", {
      progress: 10,
    });
    expect(updated).toMatchObject({ status: "RUNNING", progress: 10 });
    await expect(
      taskRepository.updateStatusForUser("u2", t.id, "CANCELLED"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("findByIdWithImages / findByProjectIdWithImages 装载子表", async () => {
    const t = await taskRepository.createQueued({ ...queued, projectId: "p1" });
    await taskRepository.createImages(t.id, [
      {
        localPath: "x.png",
        sortIndex: 0,
        isCover: true,
        mediaType: "image",
        seed: null,
      },
    ]);

    const withImages = await taskRepository.findByIdWithImages(t.id);
    expect(withImages?.images).toHaveLength(1);
    // 记录**现状**：`db.query.findFirst` 未命中时返回 `undefined`，所以这里
    // 是 undefined 而不是 null（`findById` 那条路才返回 null）。调用方全部用
    // `!x` / `x?.` 兜底，行为安全；类型签名上写的是联合类型，这里钉住当前值，
    // 免得后来者按类型以为能 `=== null` 判空。
    expect(await taskRepository.findByIdWithImages("nope")).toBeUndefined();

    const byProject = await taskRepository.findByProjectIdWithImages("p1");
    expect(byProject.map((r) => r.id)).toEqual([t.id]);
    expect(byProject[0]!.images[0]!.localPath).toBe("x.png");
  });

  it("各投影查询：状态 / 快照 / 执行元信息 / 进度 / promptId", async () => {
    const t = await taskRepository.createQueued({
      ...queued,
      projectId: "p1",
      workflowSnapshot: { nodes: [1] },
      referenceImages: ["r.png"],
    });
    await taskRepository.markRunning(t.id, "pid-1");
    await taskRepository.updateProgress(t.id, 42);

    expect(await taskRepository.findStatusById(t.id)).toEqual({
      status: "RUNNING",
    });
    expect(await taskRepository.findStatusById("nope")).toBeNull();
    expect(await taskRepository.findSnapshotById(t.id)).toEqual({
      userId: "u1",
      workflowSnapshot: { nodes: [1] },
      projectId: "p1",
    });
    expect(await taskRepository.findStatusAndPromptById(t.id)).toEqual({
      status: "RUNNING",
      promptId: "pid-1",
    });

    const meta = await taskRepository.findExecutionMeta(t.id);
    expect(meta).toMatchObject({
      projectId: "p1",
      prompt: "一只猫",
      workflowName: "wf-a",
      referenceImages: ["r.png"],
    });
    expect(meta?.createdAt).toBeInstanceOf(Date);

    expect(await taskRepository.findExecutionProgress(t.id)).toEqual({
      status: "RUNNING",
      progress: 42,
      resultImages: null,
      error: null,
    });
    expect(await taskRepository.findExecutionMeta("nope")).toBeNull();
  });

  it("终态写入：success / failure / cancel / reaper 各自的字段集合", async () => {
    const ok = await taskRepository.createQueued(queued);
    await taskRepository.finalizeSuccess(ok.id, {
      resultImages: ["1.png"],
      params: { steps: 30 },
      workflowSnapshot: { nodes: [2] },
    });
    const okRow = await taskRepository.findById(ok.id);
    expect(okRow).toMatchObject({ status: "SUCCEEDED", progress: 100 });
    expect(okRow?.resultImages).toEqual(["1.png"]);
    expect(okRow?.finishedAt).toBeInstanceOf(Date);

    // workflowSnapshot 未传时不覆盖（对象展开的条件分支）
    const ok2 = await taskRepository.createQueued(queued);
    await taskRepository.finalizeSuccess(ok2.id, {
      resultImages: [],
      params: {},
    });
    expect((await taskRepository.findById(ok2.id))?.workflowSnapshot).toBeNull();

    const bad = await taskRepository.createQueued(queued);
    await taskRepository.finalizeFailure(bad.id, "上游 500", [{ node: 1 }]);
    const badRow = await taskRepository.findById(bad.id);
    expect(badRow).toMatchObject({ status: "FAILED", error: "上游 500" });
    expect(badRow?.validationErrors).toBe(JSON.stringify([{ node: 1 }]));

    // validationErrors 空数组 → 落 null（不是 "[]"）
    const bad2 = await taskRepository.createQueued(queued);
    await taskRepository.finalizeFailure(bad2.id, "x", []);
    expect((await taskRepository.findById(bad2.id))?.validationErrors).toBeNull();

    const c = await taskRepository.createQueued(queued);
    await taskRepository.cancel(c.id);
    expect((await taskRepository.findById(c.id))?.status).toBe("CANCELLED");

    const r = await taskRepository.createQueued(queued);
    await taskRepository.finalizeFromReaper(r.id, "FAILED", "进程没了");
    expect(await taskRepository.findById(r.id)).toMatchObject({
      status: "FAILED",
      error: "进程没了",
    });
  });

  it("replaceLogs 写日志列；listStaleUnownedQueued / listStaleRunning 的判决条件", async () => {
    const t = await taskRepository.createQueued(queued);
    await taskRepository.replaceLogs(t.id, [{ msg: "1" }]);
    expect((await taskRepository.findById(t.id))?.logs).toEqual([{ msg: "1" }]);
    // 写不存在的行被 .catch 吞掉，不抛错
    await expect(taskRepository.replaceLogs("nope", [])).resolves.toBeUndefined();

    const cutoff = new Date(Date.now() + 60_000);
    /* 本刀改掉的判据：cutoff 放到未来也只该捞出「没有任何宿主片会领」的行。
     *  `createQueued` 不写 claimedBy ⇒ NULL 归 inline 片，那是一条健康的等待态行，
     *  不再被扫成死信（ISSUE #1204；正面命中形状在 impl 的契约测里）。 */
    const staleQueued = await taskRepository.listStaleUnownedQueued(cutoff, 10);
    expect(staleQueued).toEqual([]);

    // 有 promptId 的排队任务不算「从未开工」；RUNNING + 有 promptId 才算 stale running
    await taskRepository.markRunning(t.id, "pid-1");
    expect(await taskRepository.listStaleUnownedQueued(cutoff, 10)).toEqual([]);
    expect((await taskRepository.listStaleRunning(cutoff, 10)).map((r) => r.id)).toEqual([t.id]);

    // cutoff 在过去 / take 限制
    expect(await taskRepository.listStaleRunning(new Date(0), 10)).toEqual([]);
    expect(await taskRepository.listStaleRunning(cutoff, 10)).toHaveLength(1);
  });
});

/* ─────────────── Task：状态栏两格 / 分页装载 / 领取三口 ─────────────── */

/**
 * 这一组补的是 `repository-task.ts` 里**只有类入口才走得到**的那几行。
 *
 * 为什么单独一组（而不是接着上面那条写）：上面那批已经用真 SQL 覆盖了 12 个
 * delegate 与四套 LIMIT/OFFSET 形状，剩下没执行者的恰好都是「另一个消费者」在用 ——
 * 底部状态栏那两格（刻意跨归属）、成片监看的批量进度、SSE 轮询的轻投影，
 * 以及执行宿主的领取 / 只读窥视 / 载荷读。全库覆盖表里
 * `countQueuedForStatusBar` 整块空白就是这一组补的。
 */
describe("TaskRepository 的状态栏 / 分页装载 / 领取三口", () => {
  const queued = {
    userId: "u1",
    type: "TXT2IMG",
    prompt: "一条镜头",
    params: {},
    workflowName: "wf-wire",
  };

  beforeEach(() => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
  });

  it("includeImages 且只给 skip：第二页照样装着 images（LIMIT -1 OFFSET 那条语法）", async () => {
    /* `task.list` 每次都带 includeImages，而 media 过滤那条路径是按 skip 补页的 ——
     * 这一条走的不是 `db.query` 关系装载，而是「普通 select 取页 + 按 id 装载」。
     * 上一条用例里那条路只跑到「这一页是空的」，于是 attachImages 的真实装载
     * 一次都没被执行过：那条分支要是写成不带 images，界面上只是少一张封面，
     * 而 SQL 一声不响。 */
    const ids: Array<string> = [];
    for (let i = 0; i < 3; i++) {
      const t = await taskRepository.createQueued({
        ...queued,
        prompt: `第 ${i} 条`,
      });
      await taskRepository.createImages(t.id, [
        {
          localPath: `${t.id}.png`,
          sortIndex: 0,
          isCover: true,
          mediaType: "image",
          seed: null,
        },
      ]);
      ids.push(t.id);
    }

    const all = await taskRepository.listByUser("u1", { includeImages: true });
    expect(all).toHaveLength(3);
    const page = await taskRepository.listByUser("u1", {
      includeImages: true,
      skip: 1,
    });
    expect(page).toHaveLength(2);
    /*  createdAt 同刻时哪一条被跳过由 SQL 决定，所以按集合判；
     *  但「少一条」与「每行都带 images」这两件事必须当场成立。 */
    for (const row of page) {
      expect(ids).toContain(row.id);
      expect(row.images.map((image) => image.localPath)).toEqual([`${row.id}.png`]);
    }
    expect(new Set(page.map((row) => row.id)).size).toBe(2);
    expect(all.filter((row) => !page.some((p) => p.id === row.id))).toHaveLength(1);
  });

  it("状态栏两格跨归属：host 那条也计入排队数、也认作「当前在跑」", async () => {
    const inlineTask = await taskRepository.createQueued(queued);
    const hostTask = await taskRepository.createQueued({
      ...queued,
      claimedBy: "host",
    });
    /* 这一格答的是「本应用」而不是「我这个片区」：判据里刻意没有归属条件，
     * 一旦有人补上 owner，host 执行的队列在这格上就永远是 0。 */
    expect(await taskRepository.countQueuedForStatusBar()).toBe(2);

    await taskRepository.claimNextQueued("host", 1);
    const bar = await taskRepository.findRunningForStatusBar();
    expect(bar?.id).toBe(hostTask.id);
    expect(bar?.claimedAt).toBeInstanceOf(Date);
    expect(bar?.workflowName).toBe("wf-wire");
    /* 大列不拉：状态栏 2s 一轮，取的是那条小载荷（主模型要从图里认）。 */
    expect(bar).not.toHaveProperty("workflowSnapshot");
    expect(bar).not.toHaveProperty("logs");
    expect(bar).toHaveProperty("execPayload");

    expect(await taskRepository.countQueuedForStatusBar()).toBe(1);
    /* inline 那条还排着队 → 在跑的只有 host 那一条。 */
    expect(await taskRepository.findStatusById(inlineTask.id)).toMatchObject({
      status: "QUEUED",
    });
  });

  it("findExecutionProgressMany：一条 IN 拿到多条进度；空数组短路", async () => {
    const a = await taskRepository.createQueued(queued);
    const b = await taskRepository.createQueued({
      ...queued,
      prompt: "另一条",
    });
    await taskRepository.updateProgress(a.id, 30);

    const got = await taskRepository.findExecutionProgressMany([a.id, b.id, "nope"]);
    expect(got).toHaveLength(2);
    expect(got.find((row) => row.id === a.id)).toMatchObject({
      status: "RUNNING",
      progress: 30,
    });
    expect(got.find((row) => row.id === b.id)).toMatchObject({ progress: 0 });
    /* 空数组不发 SQL：成片监看每 4s 一轮，镜头为空的轮次不该打一条 `IN ()`。 */
    expect(await taskRepository.findExecutionProgressMany([])).toEqual([]);
  });

  it("findSseSnapshot：轮询要的列都在，workflowSnapshot 与 logs 都不拉", async () => {
    const t = await taskRepository.createQueued({
      ...queued,
      workflowSnapshot: { nodes: [1] },
    });
    await taskRepository.appendLogs(t.id, [{ t: 1, level: "info", msg: "起图", seq: 1 }]);
    await taskRepository.replaceRawCli(t.id, ["CLI 第一行", "第二行"]);

    const snap = await taskRepository.findSseSnapshot(t.id);
    expect(snap).toMatchObject({
      status: "QUEUED",
      progress: 0,
      error: null,
      workflowName: "wf-wire",
    });
    /* 「轻投影」的边界是不含 workflowSnapshot（整份工作流，单行可达数 MB）。
     * logs 也离开了这条投影（#4605）：日志增量改由 `readLogsSince` 按游标从
     * `taskLog` 表取尾段，不再每 3s/连接整列读回。写成整行查询不报错，
     * 只是每条 SSE 连接每 3s 白拉一份工作流与日志。 */
    expect(snap).not.toHaveProperty("workflowSnapshot");
    expect(snap).not.toHaveProperty("logs");
    expect(snap).toHaveProperty("progressNode");
    /* 日志增量按游标读尾段（SSE 轮询的日志数据源）。 */
    expect((await taskRepository.readLogsSince(t.id, 0)).map((r) => r.msg)).toEqual(["起图"]);
    /* rawCli 是同一条轮询要的另一列：写进去读得回来，未知行给 null。 */
    expect(await taskRepository.findRawCli(t.id)).toEqual(["CLI 第一行", "第二行"]);
    expect(await taskRepository.findRawCli("nope")).toBeNull();
    expect(await taskRepository.findSseSnapshot("nope")).toBeNull();
  });

  it("领取三口：只读窥视不改状态、领取按归属分片、载荷读只认自己那片", async () => {
    const nullShard = await taskRepository.createQueued(queued);
    const hostShard = await taskRepository.createQueued({
      ...queued,
      claimedBy: "host",
    });

    /* 只读窥视：给出 id 而**不领走**（领了不跑正是这一刀要消灭的形态）。 */
    expect(await taskRepository.listQueuedIds("inline", 5)).toEqual([nullShard.id]);
    expect(await taskRepository.listQueuedIds("host", 5)).toEqual([hostShard.id]);
    expect(await taskRepository.findStatusById(nullShard.id)).toMatchObject({
      status: "QUEUED",
    });

    const claimed = await taskRepository.claimNextQueued("inline", 1);
    expect(claimed).toEqual([nullShard.id]);
    expect(await taskRepository.findStatusById(nullShard.id)).toMatchObject({
      status: "RUNNING",
    });
    expect(await taskRepository.findStatusById(hostShard.id)).toMatchObject({
      status: "QUEUED",
    });

    /* `findExecJob` 用的是**绑片**的归属谓词（本进程的 impl 是 inline）：
     * 这条读出来的就是要交给 ComfyUI 执行的图，跨片读到别人的载荷等于替别的宿主起跑。 */
    expect(await taskRepository.findExecJob(hostShard.id)).toBeNull();
    expect(await taskRepository.findExecJob(nullShard.id)).toMatchObject({
      workflowName: "wf-wire",
    });
  });
});

/* ─────────────────────────────── Film ─────────────────────────────── */

describe("FilmRepository / FilmShotRepository", () => {
  const CREATE = {
    userId: "u1",
    title: "短片甲",
    script: "第一幕",
    type: "short_video",
    size: '{"w":1280,"h":720}',
    fps: 16,
    framesPerShot: 49,
    subtitleOn: true,
  };

  beforeEach(() => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    seedUser(tdb, { id: "u2", email: "u2@test.dev" });
  });

  it("create 落 PARSING；listByUser 带镜头数并按时间倒序、隔离他人", async () => {
    const f1 = await filmRepository.create(CREATE);
    const f2 = await filmRepository.create({ ...CREATE, title: "短片乙" });
    await filmShotRepository.createMany(f2.id, [
      { order: 0, prompt: "镜头 1", params: {} },
      { order: 1, prompt: "镜头 2", params: {} },
    ]);

    const list = await filmRepository.listByUser("u1");
    expect(list.map((r) => r.title).sort()).toEqual(["短片乙", "短片甲"]);
    expect(list.find((r) => r.title === "短片乙")!.shotCount).toBe(2);
    expect(list.find((r) => r.title === "短片甲")!.shotCount).toBe(0);
    expect(await filmRepository.listByUser("u2")).toEqual([]);
    expect(f1).toMatchObject({ status: "PARSING", subtitleOn: true, wordSubtitleOn: true });
  });

  it("成片+镜头创建在同一事务内：镜头插入失败时不残留孤儿成片（#3853/#3848）", async () => {
    await expect(
      db.transaction(async (tx) => {
        await filmRepository.create(CREATE, tx);
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await filmRepository.listByUser("u1")).toEqual([]);
  });

  it("listByStatus 空集合直接返回空数组", async () => {
    /* 实测（变异复核 M6）：把 `statuses.length === 0` 那道早退摘掉，这条**照样绿** ——
     * drizzle 对空数组不生成语法错的 SQL，SQLite 数出零行。所以这一格钉的是
     * **调用方面向的契约**（恢复扫描传空集合拿到空数组、不抛），不是「挡住一条坏 SQL」；
     * 那道守卫的真实价值是省一次查询 + 不依赖方言对空 `in` 的处理。 */
    await filmRepository.create(CREATE);
    expect(await filmRepository.listByStatus([])).toEqual([]);
  });

  it("listByStatus 按 createdAt 升序（先起先续）、且**刻意不看归属**", async () => {
    const first = await filmRepository.create({
      ...CREATE,
      title: "先落库",
      userId: "u1",
    });
    const second = await filmRepository.create({
      ...CREATE,
      title: "后落库",
      userId: "u2",
    });
    await filmRepository.markDone(first.id, "/tmp/a.mp4");
    await filmRepository.markDone(second.id, "/tmp/b.mp4");

    const queued = await filmRepository.listByStatus(["PARSING", "GENERATING"]);
    /* 两条都是终态 ⇒ 一条都不该被列出来（这条扫描的语义是「还有哪些行该有人推进」）。 */
    expect(queued).toEqual([]);

    /* 把**先落库那一行**的时间戳推到更晚：自然扫描顺序（插入序）与 `createdAt`
     * 序就此相反 —— 少了 `orderBy` 时这条必红（实测 M7），否则它只是碰巧跟着插入序绿。 */
    await filmRepository.update(first.id, {
      createdAt: new Date(second.createdAt.getTime() + 60_000),
    });
    await filmRepository.claimGenerating(first.id);
    await filmRepository.claimGenerating(second.id);

    const resumed = await filmRepository.listByStatus(["GENERATING"]);
    /* 跨 userId：`first` 属 u1、`second` 属 u2，两条都要被列出 —— 补上归属条件
     * 就把「另一个用户那次没人续跑」的窗口重新打开了，注释里写明了不要。 */
    expect(resumed.map((r) => r.id)).toEqual([second.id, first.id]);
    expect(resumed.every((r) => r.status === "GENERATING")).toBe(true);
    expect(Object.keys(resumed[0]!).sort()).toEqual(["id", "status"]);
  });

  it("findByIdForUser 的 includeShots 走关系装载并按 order 升序", async () => {
    const f = await filmRepository.create(CREATE);
    await filmShotRepository.createMany(f.id, [
      { order: 2, prompt: "三", heading: "C", negative: "x", params: { a: 1 } },
      { order: 0, prompt: "一", params: {} },
    ]);

    expect(await filmRepository.findByIdForUser("u2", f.id)).toBeNull();
    const plain = await filmRepository.findByIdForUser("u1", f.id);
    expect(plain).not.toBeNull();
    const plainRow: unknown = plain;
    if (!isRecord(plainRow)) {
      throw new Error("findByIdForUser 未返回预期的成片行");
    }
    expect(plainRow.shots).toBeUndefined();

    const withShots = await filmRepository.findByIdForUser("u1", f.id, {
      includeShots: true,
    });
    const withShotsRow: unknown = withShots;
    if (!isRecord(withShotsRow) || !Array.isArray(withShotsRow.shots)) {
      throw new Error("findByIdForUser(includeShots) 未返回 shots 数组");
    }
    const orders = withShotsRow.shots.map((shot: unknown) => {
      if (!isRecord(shot) || typeof shot.order !== "number") {
        throw new Error("filmShot 行缺少数值 order");
      }
      return shot.order;
    });
    expect(orders).toEqual([0, 2]);
    expect(
      await filmRepository.findByIdForUser("u1", "nope", {
        includeShots: true,
      }),
    ).toBeNull();
  });

  it("状态机写入：generating / progress / composing / done / failed / cancelled / 日志追加", async () => {
    const f = await filmRepository.create(CREATE);

    await filmRepository.appendLog(f.id, { t: 1, level: "info", msg: "开始" });
    await filmRepository.appendLog(f.id, {
      t: 2,
      level: "progress",
      msg: "50%",
    });
    expect((await filmRepository.findById(f.id))?.logs).toEqual([
      { t: 1, level: "info", msg: "开始" },
      { t: 2, level: "progress", msg: "50%" },
    ]);

    await filmRepository.claimGenerating(f.id);
    expect(await filmRepository.findById(f.id)).toMatchObject({
      status: "GENERATING",
      progress: 0,
    });
    await filmRepository.updateProgress(f.id, 55);
    expect((await filmRepository.findById(f.id))?.progress).toBe(55);
    await filmRepository.claimComposing(f.id);
    expect(await filmRepository.findById(f.id)).toMatchObject({
      status: "COMPOSING",
      progress: 90,
    });
    await filmRepository.markDone(f.id, "/tmp/final.mp4");
    expect(await filmRepository.findById(f.id)).toMatchObject({
      status: "DONE",
      progress: 100,
      finalVideo: "/tmp/final.mp4",
    });
    /* 终态保护（ISSUE #3894）：DONE 之后 markFailed / markCancelled 都不再
     * 改写终态（旧实现 DONE→FAILED→CANCELLED 一路被覆盖）。 */
    await filmRepository.markFailed(f.id, "合片失败");
    expect(await filmRepository.findById(f.id)).toMatchObject({
      status: "DONE",
      finalVideo: "/tmp/final.mp4",
    });
    await filmRepository.markCancelled(f.id);
    expect(await filmRepository.findById(f.id)).toMatchObject({
      status: "DONE",
      error: null,
    });
  });

  it("终态守卫：CANCELLED / FAILED 不再被改写，非终态照常流转（ISSUE #3894）", async () => {
    const f = await filmRepository.create(CREATE);
    await filmRepository.claimGenerating(f.id); // PARSING → GENERATING
    await filmRepository.markCancelled(f.id); // GENERATING → CANCELLED（取消合法）
    expect(await filmRepository.findById(f.id)).toMatchObject({ status: "CANCELLED" });
    await filmRepository.markDone(f.id, "/tmp/x.mp4"); // CANCELLED 不被合成复活成 DONE
    await filmRepository.markFailed(f.id, "迟到判死"); // CANCELLED 不被超时判死覆盖
    expect(await filmRepository.findById(f.id)).toMatchObject({
      status: "CANCELLED",
      error: "已取消",
    });

    const g = await filmRepository.create(CREATE);
    await filmRepository.claimComposing(g.id); // PARSING → COMPOSING
    await filmRepository.markFailed(g.id, "合成失败");
    expect(await filmRepository.findById(g.id)).toMatchObject({
      status: "FAILED",
      error: "合成失败",
    });
    await filmRepository.markDone(g.id, "/tmp/y.mp4"); // FAILED 不被改回 DONE
    expect(await filmRepository.findById(g.id)).toMatchObject({ status: "FAILED" });
  });

  it("FAILED 影片可被重新认领合成（#4251 恢复出口）；CANCELLED 仍不可（#3867 抢跑）", async () => {
    const f = await filmRepository.create(CREATE);
    await filmRepository.claimGenerating(f.id); // PARSING → GENERATING
    await filmRepository.markFailed(f.id, "合成失败（ffmpeg 缺失）");
    /* 重新合成是文档承诺的恢复出口：FAILED → COMPOSING 必须走得通，
     * 否则按钮点了静默空转、影片永久卡 FAILED（ISSUE #4251）。 */
    expect(await filmRepository.claimComposing(f.id)).toBe(true);
    expect(await filmRepository.findById(f.id)).toMatchObject({ status: "COMPOSING" });

    const g = await filmRepository.create(CREATE);
    await filmRepository.claimGenerating(g.id); // PARSING → GENERATING
    await filmRepository.markCancelled(g.id); // GENERATING → CANCELLED
    /* 取消抢跑保护（#3867）保持：CANCELLED 不被合成认领。 */
    expect(await filmRepository.claimComposing(g.id)).toBe(false);
    expect(await filmRepository.findById(g.id)).toMatchObject({ status: "CANCELLED" });
  });

  it("GENERATING 影片仍可被认领合成（监看循环自动合成的入口；#4736 闸门收在路由层）", async () => {
    const f = await filmRepository.create(CREATE);
    await filmRepository.claimGenerating(f.id); // PARSING → GENERATING
    /* 全部镜头落定后，监看循环直调 composeFilm → claimComposing 完成自动合成，
     * 此刻影片仍是 GENERATING —— 这一步必须保持可走。#4736 评审结论：把
     * GENERATING 加进排除集会掐断自动合成主链路，「镜头未齐就合成」的闸门
     * 收在 compose 路由的状态检查上（只放行 FAILED）。 */
    expect(await filmRepository.claimComposing(f.id)).toBe(true);
    expect(await filmRepository.findById(f.id)).toMatchObject({ status: "COMPOSING" });
  });

  it("镜头状态流转与两类筛选：status / onlyWithVideo", async () => {
    const f = await filmRepository.create(CREATE);
    await filmShotRepository.createMany(f.id, [
      { order: 0, prompt: "甲", params: {} },
      { order: 1, prompt: "乙", params: {} },
    ]);
    const shots = await filmShotRepository.listByFilm(f.id);
    expect(shots.map((s) => s.status)).toEqual(["IDLE", "IDLE"]);

    await filmShotRepository.markQueued(shots[0]!.id, "task-1");
    expect(
      (await filmShotRepository.listByFilm(f.id, { status: "QUEUED" })).map((s) => s.id),
    ).toEqual([shots[0]!.id]);

    await filmShotRepository.updateFromTask(shots[0]!.id, {
      status: "SUCCEEDED",
      progress: 100,
      videoPath: "/tmp/shot0.mp4",
      duration: 3.2,
    });
    await filmShotRepository.updateFromTask(shots[1]!.id, {
      status: "FAILED",
      progress: 0,
    });
    expect(
      (await filmShotRepository.listByFilm(f.id, { onlyWithVideo: true })).map((s) => s.id),
    ).toEqual([shots[0]!.id]);
    expect(await filmShotRepository.listActiveWithTask(f.id)).toEqual([]);
    expect((await filmShotRepository.listByFilm(f.id))[0]).toMatchObject({
      videoPath: "/tmp/shot0.mp4",
      duration: 3.2,
    });

    // updateFromTask 不给 videoPath → 保留原值（`?? undefined` 不覆盖）
    await filmShotRepository.updateFromTask(shots[0]!.id, {
      status: "SUCCEEDED",
      progress: 100,
    });
    expect((await filmShotRepository.listByFilm(f.id))[0]!.videoPath).toBe("/tmp/shot0.mp4");
  });

  it("markAllActiveFailed 只动 QUEUED/RUNNING；markFailed 单条；listActiveWithTask", async () => {
    const f = await filmRepository.create(CREATE);
    await filmShotRepository.createMany(f.id, [
      { order: 0, prompt: "甲", params: {} },
      { order: 1, prompt: "乙", params: {} },
      { order: 2, prompt: "丙", params: {} },
    ]);
    const shots = await filmShotRepository.listByFilm(f.id);
    await filmShotRepository.markQueued(shots[0]!.id, "t0");
    await filmShotRepository.markQueued(shots[1]!.id, "t1");
    await filmShotRepository.updateFromTask(shots[2]!.id, {
      status: "SUCCEEDED",
      progress: 100,
    });

    expect((await filmShotRepository.listActiveWithTask(f.id)).map((s) => s.taskId)).toEqual([
      "t0",
      "t1",
    ]);
    await filmShotRepository.markFailed(shots[0]!.id);
    await filmShotRepository.markAllActiveFailed(f.id);
    expect((await filmShotRepository.listByFilm(f.id)).map((s) => s.status)).toEqual([
      "FAILED",
      "FAILED",
      "SUCCEEDED",
    ]);
    expect(await filmShotRepository.listActiveWithTask(f.id)).toEqual([]);
  });
});

/* ─────────────────── 用户 / LLM 配置 / 远端模型 ─────────────────── */

describe("UserRepository", () => {
  it("按 email 查、建号、改邮箱与密码", async () => {
    expect(await userRepository.findByEmail("a@test.dev")).toBeNull();

    const created = await userRepository.createUser({
      email: "a@test.dev",
      name: "甲",
      password: "hash-1",
    });
    expect(created).toMatchObject({ email: "a@test.dev", password: "hash-1" });

    expect((await userRepository.findByEmail("a@test.dev"))?.id).toBe(created.id);
    expect((await userRepository.updateEmail(created.id, "b@test.dev")).email).toBe("b@test.dev");
    expect((await userRepository.updatePassword(created.id, "hash-2")).password).toBe("hash-2");
    expect(await userRepository.findByEmail("a@test.dev")).toBeNull();
  });
});

describe("LlmConfigRepository", () => {
  it("首次 upsert 走 insert：缺省值补齐，返回明文、落库密文", async () => {
    const cfg = await llmConfigRepository.upsertSingleton({
      apiKey: "sk-plain",
    });
    expect(cfg).toMatchObject({
      id: "singleton",
      provider: "local",
      model: "",
      temperature: 0.7,
      maxTokens: 2048,
      apiKey: "sk-plain",
    });

    // 关键断言：DB 里存的不是明文（这条只有读原始行才能证明）
    const configRow = tdb.$tables.llmConfig[0];
    if (!configRow) {
      throw new Error("llmConfig 未落库");
    }
    const raw = configRow.apiKey;
    if (typeof raw !== "string") {
      throw new Error("llmConfig.apiKey 不是字符串");
    }
    expect(raw).not.toBe("sk-plain");
    expect(raw.startsWith("enc:v1:")).toBe(true);

    // findSingleton 解密回明文
    expect((await llmConfigRepository.findSingleton())?.apiKey).toBe("sk-plain");
  });

  it("二次 upsert 走 update：只覆盖传入字段，未传字段保持原值", async () => {
    await llmConfigRepository.upsertSingleton({
      provider: "local",
      model: "llama3",
      apiKey: "sk-1",
      temperature: 0.3,
    });
    const patched = await llmConfigRepository.upsertSingleton({
      model: "qwen2",
      temperatureByTask: { chat: 0.9 },
    });
    expect(patched).toMatchObject({
      provider: "local",
      model: "qwen2",
      apiKey: "sk-1",
      temperature: 0.3,
      temperatureByTask: { chat: 0.9 },
    });
  });

  it("extraModels 里远端条目的独立 apiKey 也加密；字符串候选原样保留", async () => {
    const cfg = await llmConfigRepository.upsertSingleton({
      extraModels: [
        "local-candidate",
        {
          name: "rm",
          baseUrl: "https://r/v1",
          apiKey: "sk-remote",
          kind: "chat",
        },
      ],
    });
    expect(cfg.extraModels).toEqual([
      "local-candidate",
      {
        name: "rm",
        baseUrl: "https://r/v1",
        apiKey: "sk-remote",
        kind: "chat",
      },
    ]);

    const stored = JSON.stringify(tdb.$tables.llmConfig[0]!.extraModels);
    expect(stored).toContain("local-candidate");
    expect(stored).not.toContain("sk-remote");
    expect(stored).toContain("enc:v1:");
  });

  it("显式 apiKey=null 会清空密钥（undefined 才是不动）", async () => {
    await llmConfigRepository.upsertSingleton({ apiKey: "sk-1" });
    const cleared = await llmConfigRepository.upsertSingleton({ apiKey: null });
    expect(cleared.apiKey).toBeNull();
    expect(tdb.$tables.llmConfig[0]!.apiKey).toBeNull();
  });
});
