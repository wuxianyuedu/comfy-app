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

/* ── saveLlmSettings：一次设置保存跨两张表（ISSUE 2592）─────────────────────
 * 2586 那组判的是 `replaceAll` **内部**三条语句；这一组判的是**调用它的那条链**
 * 跨 `remoteModel` ⇄ `llmConfig` 那一层。这一族在本仓没有现成锚点可照抄，所以
 * 每条都自带反证：「中途失败」一律由测试宿主的语句钩子造出来。
 *
 * ⚠️ 单子期望 3 里那句「并发两次保存」在这里只能是**串行**：宿主是一条
 * `:memory:` 连接，第二次 `begin` 会直接撞上第一条还没提交的事务并报 SQLite 自己的
 * 错 —— 那是测试的形状，不是生产的并发语义（生产是每进程一条 node:sqlite 连接，
 * 同一进程里的语句按事件循环串行；跨进程才靠 SQLite 的写锁）。
 * 真正要的那条性质（「别的保存在这两次写之间插不进来」）由下面那条 trace 用例证明：
 * 一次保存的 `begin…commit` 之间语句连续、且不出现第二个 begin。 */
describe("saveLlmSettings —— 远端清单与 llmConfig 单例在同一次事务里落定", () => {
  const head = (s: string) => (s.trim().split(/\s+/)[0] ?? "").toLowerCase();
  /** 只认「往 llmConfig 写」那两条；同一张表上那条 select 是 read-modify-write 的读。 */
  const llmConfigWrite = (sql: string) => /^(?:insert into|update)\s+"llmconfig"/i.test(sql);
  const remoteModelInsert = (sql: string) => /^insert into "remotemodel"/i.test(sql);

  /** 起态：库里已有一份单例配置与两条远端模型 —— 回滚的断言要有对照物。 */
  async function seedState(): Promise<void> {
    await llmConfigRepository.upsertSingleton({
      model: "旧模型",
      apiKey: "sk-old",
    });
    await remoteModelRepository.replaceAll([
      { name: "甲", baseUrl: "https://a/v1", apiKey: "sk-a" },
      { name: "丙", baseUrl: "https://c/v1" },
    ]);
  }
  const names = async () => (await remoteModelRepository.list()).map((r) => r.name).sort();

  it("一次保存的全部语句落在同一个 begin…commit 里（顺序整段相等，不多不少）", async () => {
    await seedState();
    tdb.$sqlTrace.length = 0;
    await saveLlmSettings({
      model: "新模型",
      extraModels: ["llama3", { name: "乙", baseUrl: "https://b/v1", apiKey: "sk-b" }],
    });
    expect(tdb.$sqlTrace.map(head)).toEqual([
      "begin",
      /* remoteModel 那一侧：读（继承来源）→ 删（本次未给出的甲、丙）→ 批量 upsert */
      "select",
      "delete",
      "insert",
      /* llmConfig 那一侧：读—改—写也在同一次 begin…commit 内。
       * 写成**整段等式**而不是「都比第一个 commit 小」，是因为两种改法都必须当场红：
       * ① 拆回两个事务（本单的症状）⇒ 数组里会多出第二个 begin…commit 段；
       * ② 在提交后补一次重读 ⇒ 尾巴上多一条 select。
       * （2586 那一族用的是 slice，那两种写法在那里都判不出第二条事务 —— 这里不沿用。）
       * ⚠️ 本条**不**证明「单例那次读用的是事务而不是模块级连接」：宿主只有一条连接，
       * 两者在 trace 上逐字相同。那一格由下面那条按身份判的用例钉。 */
      "select",
      "update",
      "commit",
    ]);
  });

  it("llmConfig 那一写失败 ⇒ remoteModel 表保持原样（含密钥），单例行也没动", async () => {
    await seedState();
    /* 注入**非锁族**错误：有界重试会「认不出原因就原样抛」，这条测到的才是回滚。 */
    const gate = armStatementFailure(llmConfigWrite);
    const failure = await saveLlmSettings({
      model: "坏模型",
      extraModels: [{ name: "乙", baseUrl: "https://b/v1", apiKey: "sk-b" }],
    })
      .then(() => null)
      .catch(errorText);
    expect(failure, "第二条写失败必须让整条保存失败得看得见").not.toBeNull();
    expect(
      `${failure?.message ?? ""} ${failure?.cause?.message ?? ""}`,
      "包装层不许把原因吞掉",
    ).toContain("测试注入");
    expect(gate.hits(), "非锁族错误不许重试，整条事务只该撞一次").toBe(1);

    /* 这就是 2592 的症状本体：此前 `replaceAll` 已经提交，这里会是「远端清单已换」。 */
    const rows = await remoteModelRepository.list();
    expect(rows.map((r) => r.name).sort()).toEqual(["丙", "甲"]);
    expect(
      decryptLlmKey(rows.find((r) => r.name === "甲")?.apiKey ?? null),
      "删掉的那条带着加密密钥，回滚不成就会永久找不回来",
    ).toBe("sk-a");
    expect((await llmConfigRepository.findSingleton())?.model).toBe("旧模型");
  });

  it("反向那一半：remoteModel 的批量写失败 ⇒ llmConfig 一个字都没写", async () => {
    await seedState();
    const gate = armStatementFailure(remoteModelInsert);
    /* 包装层与 2586 那条同形：drizzle 把宿主抛的东西放进 `Failed query: …`，
     * 注入的那句挂在 `cause` 上 —— 只看 message 会读不到原因（1250 记的形态）。 */
    const failure = await saveLlmSettings({
      provider: "remote",
      extraModels: [{ name: "乙", baseUrl: "https://b/v1" }],
    })
      .then(() => null)
      .catch(errorText);
    expect(failure, "远端那一写失败必须让整条保存失败").not.toBeNull();
    expect(`${failure?.message ?? ""} ${failure?.cause?.message ?? ""}`).toContain("测试注入");
    expect(gate.hits()).toBe(1);
    expect((await llmConfigRepository.findSingleton())?.provider).toBe("local");
    expect((await llmConfigRepository.findSingleton())?.model).toBe("旧模型");
    expect(await names()).toEqual(["丙", "甲"]);
  });

  it("没给 extraModels ⇒ 事务里一条 remoteModel 语句都没有（不是「按空清单覆盖」）", async () => {
    await seedState();
    tdb.$sqlTrace.length = 0;
    await saveLlmSettings({ model: "新模型" });
    expect(
      tdb.$sqlTrace.some((s) => /remotemodel/i.test(s)),
      "缺键就是「本次不动这张表」——按空清单覆盖等于替用户清空远端模型与其密钥（A11）",
    ).toBe(false);
    expect(await names()).toEqual(["丙", "甲"]);
    expect((await llmConfigRepository.findSingleton())?.model).toBe("新模型");
  });

  it("成功那一跑：本地候选名进 llmConfig、远端条目进 remoteModel，两份是同一次的新态", async () => {
    await saveLlmSettings({
      extraModels: ["llama3", { name: "乙", baseUrl: "https://b/v1", apiKey: "sk-b" }],
    });
    const cfg = await llmConfigRepository.findSingleton();
    expect(cfg?.extraModels).toEqual(["llama3"]);
    const rows = await remoteModelRepository.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "乙", baseUrl: "https://b/v1" });
    // 读侧解密；落盘仍是密文（两条断言各判一侧）。
    expect(rows[0]!.apiKey).toBe("sk-b");
    const rawRow = tdb.$tables.remoteModels.find((r) => r["name"] === "乙");
    expect(String(rawRow?.["apiKey"]).startsWith("enc:v1:")).toBe(true);
  });

  it("起事务撞锁 ⇒ 整条跨表事务按 SETTINGS_DB_WRITE 重试（与 2586 同一份预算）", async () => {
    await seedState();
    const busy = () => {
      const e: Error & { code?: string } = new Error("database is locked");
      e.code = "SQLITE_BUSY";
      return e;
    };
    const gate = armStatementFailure(
      /* 与 2586 那条同形；`immediate` 是 3171 条件 1 的显式事务行为。 */
      (sql) => sql.trim().toLowerCase() === "begin immediate",
      busy,
      SETTINGS_DB_WRITE.maxAttempts - 1,
    );
    /* 起态那份 `replaceAll` 自己也是一条事务（一个 begin…commit），不在这里的账上：
     * 断言的是**这一次保存**重试了几回，不清零就会把起态那次一起数进来。 */
    tdb.$sqlTrace.length = 0;
    await saveLlmSettings({
      model: "新模型",
      extraModels: [{ name: "乙", baseUrl: "https://b/v1" }],
    });
    expect(gate.hits()).toBe(SETTINGS_DB_WRITE.maxAttempts - 1);
    const heads = tdb.$sqlTrace.map(head);
    /* 每次重试都重新起一条**完整**事务（begin 数 = 尝试数），而只有成功那一次落到
     * commit ——「重试的是某一条语句」的写法会在这里红。 */
    expect(heads.filter((h) => h === "begin")).toHaveLength(SETTINGS_DB_WRITE.maxAttempts);
    expect(heads.filter((h) => h === "commit")).toHaveLength(1);
  });

  it("两次保存按顺序整体生效：终态等于后一次，不留前一次的远端残行", async () => {
    await saveLlmSettings({
      model: "A",
      extraModels: [{ name: "甲" }, "llama-A"],
    });
    await saveLlmSettings({
      model: "B",
      extraModels: [{ name: "乙" }, "llama-B"],
    });
    expect(await names()).toEqual(["乙"]);
    const cfg = await llmConfigRepository.findSingleton();
    expect(cfg?.model).toBe("B");
    expect(cfg?.extraModels).toEqual(["llama-B"]);
  });

  /* 期望 2「单例那次读也落在同一个 executor 上」在**本宿主里只能按身份判**：
   * 测试宿主是一条 `:memory:` 连接，`db` 与 `tx` 打的是同一个实例，所以「读走模块级
   * 连接还是走事务」在 SQL trace 上**看不出区别** —— 上面那条 trace 用例证明不了它。
   * 生产侧这个区别现在也是**接口约定**而不是「另一条连接」：sqlite-proxy 的 `tx` 与
   * 模块级 `db` 共用同一条 node:sqlite 连接（3171），把 `tx` 传下去才是让这次读参与
   * 当前事务边界、而不是碰巧同库。于是这条钉的是「传进来的到底是谁」。 */
  it("单例的 read-modify-write 把事务对象交给读，而不是让它回落模块级连接", async () => {
    await seedState();
    const original = llmConfigRepository.findSingleton.bind(llmConfigRepository);
    const seen: Array<DbExecutor | undefined> = [];
    const spy = vi
      .spyOn(llmConfigRepository, "findSingleton")
      .mockImplementation(async (executor?: DbExecutor) => {
        seen.push(executor);
        return original(executor);
      });
    await saveLlmSettings({ model: "新模型" });
    spy.mockRestore();
    expect(seen, "这一次保存里，那份 read-modify-write 的读只发生一次").toHaveLength(1);
    expect(seen[0], "读必须拿到调用方传下来的 executor —— 缺省就回落到模块级连接").toBeDefined();
    expect(seen[0], "而且拿到的不是模块级那个 db，是事务本身").not.toBe(tdb);
  });
});

/* ─────────────────────────────── Post ─────────────────────────────── */

describe("PostRepository", () => {
  it("getLatest 取最新一条；create 落库", async () => {
    seedUser(tdb, { id: "u1", email: "u1@test.dev" });
    expect(await postRepository.getLatest()).toBeNull();

    await postRepository.create({ name: "旧公告", createdById: "u1" });
    // sleep-ok: 必须走真挂钟：要 createdAt / updatedAt 拉开真实的毫秒差，假定时器会把被测的时间戳逻辑一起冻住。
    await new Promise((r) => setTimeout(r, 5));
    const latest = await postRepository.create({
      name: "新公告",
      createdById: "u1",
    });
    expect(latest.name).toBe("新公告");
    expect(latest.createdAt).toBeInstanceOf(Date);
    expect((await postRepository.getLatest())?.id).toBe(latest.id);
  });
});
void DrizzleRepository;
void NotFoundError;
void projectRepository;
void taskRepository;
void workflowTemplateRepository;
void workflowModelTagRepository;
void modelRepository;
void skillRepository;
void userRepository;
void llmProviderRepository;
void parseAdaptersDocJson;
void db;
void seedRemoteModel;
void seedWorkflowTemplate;

void filmRepository;
void filmShotRepository;
