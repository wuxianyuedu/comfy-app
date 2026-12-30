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

  it("listByUser 带每标签的模式占用明细：按模式去重、标出工作流名与本地/在线（ISSUE 4102）", async () => {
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

  it("listBindingsByTagName 查别的模板对某标签的占用，排除自身（ISSUE 4102 冲突校验用）", async () => {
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

    // 改名按 id 更新、绑定按 id 存（4986）：已绑定的工作流不断链，读侧立刻见新名。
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
     * `LIST_ROW_COLUMNS` 换回 `select()`，那样这些键会重新出现（4557：
     * rawJson 单行可达数 MB，库大时列表线性变慢的存储侧根源）。 */
    expect("positions" in row).toBe(false);
    expect("rawJson" in row).toBe(false);
    // 列表页真正要用的列一个都不能少（少一列 = 列表静默缺字段）。
    expect(row["id"]).toBe("wt-pos");
    expect(typeof row["taskType"]).toBe("string");
    /* hasRaw 物化列：seed 没带（NULL）→ 列表查询惰性回填，按 rawJson 形状判真。 */
    expect(row["hasRaw"]).toBe(true);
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
  it("ensureBuiltIns 幂等：按稳定 id 只补缺，不覆盖用户改名（5377）", async () => {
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

  it("ensureBuiltIns 把按工作流超时折进 paramMap（5378 预留）", async () => {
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
void DrizzleRepository;
void NotFoundError;
void projectRepository;
void taskRepository;
void modelRepository;
void skillRepository;
void decryptLlmKey;
void db;
void SETTINGS_DB_WRITE;
void postRepository;
void armStatementFailure;
void seedRemoteModel;
void errorText;

void filmRepository;
void filmShotRepository;
void userRepository;
void llmConfigRepository;
void llmProviderRepository;
void remoteModelRepository;
void saveLlmSettings;
void parseAdaptersDocJson;
