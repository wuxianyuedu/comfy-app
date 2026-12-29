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

/* ── 3501 供应商：一行 = 一套 Base URL / 接口格式 / 密钥 ──────────────────
 * 这一族判的是「密钥落盘形态」与「删供应商不留下孤儿模型」两件事，都必须读
 * **原始表行**：返回值的明文只能证明读侧解密，证明不了落盘不是明文。 */
describe("LlmProviderRepository（3501 供应商）", () => {
  it("save 新建：名称 / Base URL 裁空白、apiFormat 按白名单收窄、密钥落库密文读侧明文", async () => {
    const provider = await llmProviderRepository.save({
      name: " Agnes ",
      baseUrl: " https://platform.agnes-ai.com ",
      apiFormat: "anthropic-messages",
      apiKey: " sk-provider ",
    });
    expect(provider).toMatchObject({
      name: "Agnes",
      baseUrl: "https://platform.agnes-ai.com",
      apiFormat: "anthropic-messages",
      apiKey: "sk-provider",
    });

    const rawKey = tdb.$tables.llmProviders.find((r) => r["id"] === provider.id)?.["apiKey"];
    expect(typeof rawKey, "密钥必须以密文落库").toBe("string");
    expect(String(rawKey).startsWith("enc:v1:")).toBe(true);

    // 读侧解密：findById 与 list 都拿得到明文
    expect((await llmProviderRepository.findById(provider.id))?.apiKey).toBe("sk-provider");
    expect((await llmProviderRepository.list())[0]?.apiKey).toBe("sk-provider");

    // 未知格式退回最通用的一支；没给密钥就是 null（不是空串）
    const fallback = await llmProviderRepository.save({
      name: "旧网关",
      baseUrl: "https://old.example.com",
      apiFormat: "not-a-format",
    });
    expect(fallback.apiFormat).toBe("chat-completions");
    expect(fallback.apiKey).toBeNull();
    expect(await llmProviderRepository.findById("nope")).toBeNull();
  });

  it("save 更新是 apiKey 三态：缺键原样继承密文、null / 空白清空、非空串写新值", async () => {
    const provider = await llmProviderRepository.save({
      name: "Agnes",
      baseUrl: "https://agnes/v1",
      apiFormat: "chat-completions",
      apiKey: "sk-keep",
    });
    /* 读原始行（不是返回值）：继承要求密文一个字节都不变 —— 重新加密会换 IV，
     * 而二次加密的那份读出来解不开（`decryptLlmKey` 只解一层）。 */
    const cipher = () =>
      tdb.$tables.llmProviders.find((r) => r["id"] === provider.id)?.["apiKey"] ?? null;

    const before = cipher();
    const updated = await llmProviderRepository.save({
      id: provider.id,
      name: "Agnes 2",
      baseUrl: "https://agnes/v2",
      apiFormat: "responses",
    });
    expect(updated).toMatchObject({
      name: "Agnes 2",
      baseUrl: "https://agnes/v2",
      apiFormat: "responses",
      apiKey: "sk-keep",
    });
    expect(cipher(), "缺键必须原样继承既有密文").toBe(before);

    // 显式 null = 用户按了「清除密钥」
    const cleared = await llmProviderRepository.save({
      id: provider.id,
      name: "Agnes 2",
      baseUrl: "https://agnes/v2",
      apiFormat: "responses",
      apiKey: null,
    });
    expect(cleared.apiKey).toBeNull();
    expect(cipher()).toBeNull();

    // 全空白与 null 同义（表单里把字段删空的形态）
    await llmProviderRepository.save({
      id: provider.id,
      name: "Agnes 2",
      baseUrl: "https://agnes/v2",
      apiFormat: "responses",
      apiKey: "sk-again",
    });
    expect((await llmProviderRepository.findById(provider.id))?.apiKey).toBe("sk-again");
    await llmProviderRepository.save({
      id: provider.id,
      name: "Agnes 2",
      baseUrl: "https://agnes/v2",
      apiFormat: "responses",
      apiKey: "   ",
    });
    expect(cipher()).toBeNull();
  });

  it("空名与重名都当场拒绝（唯一索引在库上，不只靠 UI）", async () => {
    await expect(
      llmProviderRepository.save({
        name: "   ",
        baseUrl: "https://a",
        apiFormat: "chat-completions",
      }),
    ).rejects.toThrow("供应商名称不能为空");

    await llmProviderRepository.save({
      name: "Agnes",
      baseUrl: "https://a",
      apiFormat: "chat-completions",
    });
    const failure = await llmProviderRepository
      .save({ name: "Agnes", baseUrl: "https://b", apiFormat: "chat-completions" })
      .then(() => null)
      .catch(errorText);
    expect(failure, "重名必须失败得看得见").not.toBeNull();
    /* 3866：约束冲突在仓储层转成可读的 409 冲突错误，失败形态不再是驱动原文，
     * 但「重名当场拒绝」的语义不变。 */
    expect(`${failure?.message ?? ""} ${failure?.cause?.message ?? ""}`).toContain("已被使用");
  });

  it("delete 在同一事务里删掉名下模型，不留下「无主」条目", async () => {
    const keep = await llmProviderRepository.save({
      name: "保留",
      baseUrl: "https://keep",
      apiFormat: "chat-completions",
    });
    const drop = await llmProviderRepository.save({
      name: "删除",
      baseUrl: "https://drop",
      apiFormat: "chat-completions",
    });
    await remoteModelRepository.saveModel({ name: "甲的模型", providerId: drop.id });
    await remoteModelRepository.saveModel({ name: "乙的模型", providerId: drop.id });
    await remoteModelRepository.saveModel({ name: "留的模型", providerId: keep.id });
    // 历史遗留行（providerId IS NULL）不该被供应商删除波及
    seedRemoteModel(tdb, { name: "遗留" });

    tdb.$sqlTrace.length = 0;
    await llmProviderRepository.delete(drop.id);

    const heads = tdb.$sqlTrace.map((s) => (s.trim().split(/\s+/)[0] ?? "").toLowerCase());
    const commit = heads.indexOf("commit");
    expect(commit, "删除要收在 commit 上").toBeGreaterThan(0);
    expect(heads.slice(0, commit + 1)).toEqual(["begin", "delete", "delete", "commit"]);

    expect((await llmProviderRepository.list()).map((p) => p.name)).toEqual(["保留"]);
    const names = (await remoteModelRepository.list()).map((m) => m.name).sort();
    expect(names).toEqual(["留的模型", "遗留"].sort());
    expect(await remoteModelRepository.findByName("甲的模型")).toBeNull();
  });

  it("syncProviderCatalog 只补缺：已有的一行不动，新名字插成停用行并按名推断用途（3577）", async () => {
    const provider = await llmProviderRepository.save({
      name: "agnes",
      baseUrl: "https://apihub.agnes-ai.com/v1",
      apiFormat: "chat-completions",
    });
    /* 用户已启用并配置过的模型行 */
    await remoteModelRepository.saveModel({
      name: "agnes-3.0-flash",
      providerId: provider.id,
      enabled: true,
      contextWindow: 524_288,
    });

    /* 第一轮：目录里 3 个名字 → 只有 2 个是新名字 */
    const inserted = await remoteModelRepository.syncProviderCatalog(provider.id, [
      "agnes-3.0-flash",
      "agnes-video-2.5-flash",
      " agnes-image-2.5-flash ",
    ]);
    expect(inserted.sort()).toEqual(["agnes-image-2.5-flash", "agnes-video-2.5-flash"]);

    const rows = await remoteModelRepository.list();
    const byName = new Map(rows.map((r) => [r.name, r]));
    /* 已配置行原样保留：启停、窗口、用途都没被目录覆盖 */
    const kept = byName.get("agnes-3.0-flash");
    expect(kept?.enabled).toBe(true);
    expect(kept?.contextWindow).toBe(524_288);
    /* 新行默认停用，用途按名字推断 */
    expect(byName.get("agnes-video-2.5-flash")?.enabled).toBe(false);
    expect(byName.get("agnes-video-2.5-flash")?.kind).toBe("video");
    expect(byName.get("agnes-image-2.5-flash")?.kind).toBe("image");

    /* 第二轮同样的目录：零新增（幂等，反复点测试连接不重复插行） */
    expect(
      await remoteModelRepository.syncProviderCatalog(provider.id, [
        "agnes-3.0-flash",
        "agnes-video-2.5-flash",
        "agnes-image-2.5-flash",
      ]),
    ).toEqual([]);

    /* 同名行挂在别的供应商下也跳过（name 全局唯一） */
    const other = await llmProviderRepository.save({
      name: "另一家",
      baseUrl: "https://other/v1",
      apiFormat: "chat-completions",
    });
    expect(await remoteModelRepository.syncProviderCatalog(other.id, ["agnes-3.0-flash"])).toEqual(
      [],
    );
  });

  it("syncProviderCatalog：空清单 / 全空白清单不做任何写入", async () => {
    const provider = await llmProviderRepository.save({
      name: "空目录",
      baseUrl: "https://x/v1",
      apiFormat: "chat-completions",
    });
    expect(await remoteModelRepository.syncProviderCatalog(provider.id, [])).toEqual([]);
    expect(await remoteModelRepository.syncProviderCatalog(provider.id, ["  ", ""])).toEqual([]);
    expect(await remoteModelRepository.list()).toEqual([]);
  });

  it("ensureLegacyProvider：没有孤儿行时什么都不做", async () => {
    tdb.$sqlTrace.length = 0;
    await llmProviderRepository.ensureLegacyProvider();
    // 只该有一次探测查询（幂等靠「无孤儿立刻返回」，不靠每次建供应商）
    expect(tdb.$sqlTrace.map((s) => (s.trim().split(/\s+/)[0] ?? "").toLowerCase())).toEqual([
      "select",
    ]);
    expect(await llmProviderRepository.list()).toEqual([]);
    expect(tdb.$tables.llmProviders).toEqual([]);
  });

  it("ensureLegacyProvider：孤儿行迁进「默认供应商」，继承全局 Base URL 且幂等", async () => {
    await llmConfigRepository.upsertSingleton({ baseUrl: "https://legacy-llm/v1" });
    seedRemoteModel(tdb, { name: "甲", apiKey: "sk-legacy" });
    seedRemoteModel(tdb, { name: "乙" });

    await llmProviderRepository.ensureLegacyProvider();
    const providers = await llmProviderRepository.list();
    expect(providers).toHaveLength(1);
    expect(providers[0]).toMatchObject({
      name: "默认供应商",
      baseUrl: "https://legacy-llm/v1",
      apiFormat: "chat-completions",
    });
    expect(providers[0]?.apiKey).toBeNull();

    const migrated = await remoteModelRepository.list();
    expect(migrated.every((m) => m.providerId === providers[0]!.id)).toBe(true);
    // 迁移只改归属，不动密钥
    expect(migrated.find((m) => m.name === "甲")?.apiKey).toBe("sk-legacy");

    // 幂等：再跑一次不新造第二个「默认供应商」、也不改已迁移的归属
    await llmProviderRepository.ensureLegacyProvider();
    expect(await llmProviderRepository.list()).toHaveLength(1);
    expect(
      (await remoteModelRepository.list()).every((m) => m.providerId === providers[0]!.id),
    ).toBe(true);
  });

  it("ensureLegacyProvider：已有供应商时挂到最早创建的那一个，不新造默认供应商", async () => {
    const existing = await llmProviderRepository.save({
      name: "Agnes",
      baseUrl: "https://agnes/v1",
      apiFormat: "anthropic-messages",
    });
    seedRemoteModel(tdb, { name: "甲" });

    await llmProviderRepository.ensureLegacyProvider();
    expect((await llmProviderRepository.list()).map((p) => p.id)).toEqual([existing.id]);
    expect((await remoteModelRepository.findByName("甲"))?.providerId).toBe(existing.id);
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
void saveLlmSettings;
void parseAdaptersDocJson;
void decryptLlmKey;
void db;
void SETTINGS_DB_WRITE;
void postRepository;
void armStatementFailure;
void seedUser;
void seedWorkflowTemplate;

void filmRepository;
void filmShotRepository;
