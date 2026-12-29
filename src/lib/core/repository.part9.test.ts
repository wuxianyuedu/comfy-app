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

/* ── 3501 供应商下的模型：新增 / 编辑 / 启停 / 删除 ──────────────────── */
describe("RemoteModelRepository.saveModel / deleteModel / setEnabled（3501）", () => {
  const makeProvider = () =>
    llmProviderRepository.save({
      name: "Agnes",
      baseUrl: "https://platform.agnes-ai.com",
      apiFormat: "anthropic-messages",
      apiKey: "sk-provider",
    });

  it("saveModel 新建：extraBody（3626）原文往返；空串 / 未给 → null", async () => {
    const provider = await makeProvider();
    const model = await remoteModelRepository.saveModel({
      name: "agnes-image-2.5-flash",
      providerId: provider.id,
      kind: "image",
      extraBody: '{\n  "extra_body": { "response_format": { "type": "json_object" } }\n}',
    });
    expect(model.extraBody).toBe(
      '{\n  "extra_body": { "response_format": { "type": "json_object" } }\n}',
    );

    const empty = await remoteModelRepository.saveModel({
      name: "空透传",
      providerId: provider.id,
      extraBody: "   ",
    });
    expect(empty.extraBody).toBeNull();

    const missing = await remoteModelRepository.saveModel({
      name: "不给透传",
      providerId: provider.id,
    });
    expect(missing.extraBody).toBeNull();
  });

  it("saveModel 新建：JSON 列原样往返、enabled 默认 true、密钥落库密文读侧明文", async () => {
    const provider = await makeProvider();
    const model = await remoteModelRepository.saveModel({
      name: " claude-sonnet-4 ",
      providerId: provider.id,
      baseUrl: " https://model-override/v1 ",
      apiFormat: "responses",
      apiKey: " sk-model ",
      contextWindow: 200_000,
      maxOutputTokens: 8192,
      inputTypes: ["text", "image", "pdf"],
      capabilities: ["structured-output", "system-messages"],
      reasoningLevels: ["low", "high"],
      reasoningParamMapping: { param: "reasoning_effort", values: { low: "low", high: "high" } },
      smartConfig: false,
    });
    expect(model).toMatchObject({
      name: "claude-sonnet-4",
      providerId: provider.id,
      baseUrl: "https://model-override/v1",
      apiFormat: "responses",
      apiKey: "sk-model",
      enabled: true,
      contextWindow: 200_000,
      maxOutputTokens: 8192,
      inputTypes: ["text", "image", "pdf"],
      capabilities: ["structured-output", "system-messages"],
      reasoningLevels: ["low", "high"],
      reasoningParamMapping: { param: "reasoning_effort", values: { low: "low", high: "high" } },
      smartConfig: false,
    });

    const raw = tdb.$tables.remoteModels.find((r) => r["id"] === model.id);
    expect(typeof raw?.["apiKey"]).toBe("string");
    expect(String(raw?.["apiKey"]).startsWith("enc:v1:")).toBe(true);
    // 原始行的 JSON 列（test-db 已按 schema 解析）
    expect(raw?.["inputTypes"]).toEqual(["text", "image", "pdf"]);
    expect(raw?.["reasoningParamMapping"]).toEqual({
      param: "reasoning_effort",
      values: { low: "low", high: "high" },
    });

    // 只给名字时其余列取默认：kind=chat、enabled=true、数值 / 词表为 null
    const minimal = await remoteModelRepository.saveModel({
      name: "裸模型",
      providerId: provider.id,
    });
    expect(minimal).toMatchObject({
      kind: "chat",
      apiFormat: null,
      enabled: true,
      baseUrl: null,
      contextWindow: null,
      maxOutputTokens: null,
      inputTypes: null,
      smartConfig: true,
    });
    expect(minimal.apiKey).toBeNull();

    /* 非法格式折成 null（跟随供应商），不在写侧猜一个：猜错的表现是「请求发到了
     * 一个不存在的端点」，比回落更难查。 */
    const badFormat = await remoteModelRepository.saveModel({
      name: "坏格式",
      providerId: provider.id,
      apiFormat: "grpc",
    });
    expect(badFormat.apiFormat).toBeNull();

    await expect(
      remoteModelRepository.saveModel({ name: "   ", providerId: provider.id }),
    ).rejects.toThrow("模型名称不能为空");
  });

  it("saveModel 更新：apiKey 缺键保留密文、null / 空白清空；不存在的 id 抛错", async () => {
    const provider = await makeProvider();
    const model = await remoteModelRepository.saveModel({
      name: "claude-sonnet-4",
      providerId: provider.id,
      baseUrl: "https://model-override/v1",
      apiKey: "sk-keep",
      contextWindow: 100_000,
    });
    const cipher = () =>
      tdb.$tables.remoteModels.find((r) => r["id"] === model.id)?.["apiKey"] ?? null;
    const before = cipher();

    const updated = await remoteModelRepository.saveModel({
      id: model.id,
      name: "claude-sonnet-4",
      providerId: provider.id,
      baseUrl: "https://model-override/v1",
      contextWindow: 200_000,
      maxOutputTokens: 4096,
    });
    expect(updated).toMatchObject({ contextWindow: 200_000, maxOutputTokens: 4096 });
    expect(cipher(), "缺键必须原样继承既有密文").toBe(before);
    expect(updated.apiKey).toBe("sk-keep");

    await remoteModelRepository.saveModel({
      id: model.id,
      name: "claude-sonnet-4",
      providerId: provider.id,
      apiKey: null,
    });
    expect(cipher()).toBeNull();

    await remoteModelRepository.saveModel({
      id: model.id,
      name: "claude-sonnet-4",
      providerId: provider.id,
      apiKey: "sk-again",
    });
    await remoteModelRepository.saveModel({
      id: model.id,
      name: "claude-sonnet-4",
      providerId: provider.id,
      apiKey: "  ",
    });
    expect(cipher()).toBeNull();

    await expect(
      remoteModelRepository.saveModel({ id: "nope", name: "x", providerId: provider.id }),
    ).rejects.toThrow("模型不存在");
  });

  it("setEnabled 只改启停；deleteModel 删行；不存在的 id 抛错", async () => {
    const provider = await makeProvider();
    const model = await remoteModelRepository.saveModel({
      name: "claude-sonnet-4",
      providerId: provider.id,
    });

    const disabled = await remoteModelRepository.setEnabled(model.id, false);
    expect(disabled.enabled).toBe(false);
    expect(tdb.$tables.remoteModels.find((r) => r["id"] === model.id)?.["enabled"]).toBe(0);
    expect((await remoteModelRepository.setEnabled(model.id, true)).enabled).toBe(true);
    await expect(remoteModelRepository.setEnabled("nope", false)).rejects.toThrow("模型不存在");

    await remoteModelRepository.deleteModel(model.id);
    expect(await remoteModelRepository.findByName("claude-sonnet-4")).toBeNull();
    // 删不存在的行是幂等的（供应商页并发删两次不该报错）
    await expect(remoteModelRepository.deleteModel("nope")).resolves.toBeUndefined();
  });

  it("replaceAll 只管遗留行：供应商名下的同名模型不被覆盖、也不被删除", async () => {
    const provider = await makeProvider();
    const owned = await remoteModelRepository.saveModel({
      name: "甲",
      providerId: provider.id,
      baseUrl: "https://provider-owned/v1",
      apiKey: "sk-owned",
    });
    await remoteModelRepository.replaceAll([{ name: "乙" }]);

    const rows = await remoteModelRepository.replaceAll([
      { name: "甲", baseUrl: "https://hijack/v1", apiKey: "sk-hijack" },
      { name: "丙" },
    ]);

    const byName = new Map(rows.map((r) => [r.name, r]));
    expect([...byName.keys()].sort()).toEqual(["丙", "甲"]);
    // 供应商模型原样保留（含归属与密钥），整份清单保存碰不到它
    expect(byName.get("甲")).toMatchObject({
      id: owned.id,
      providerId: provider.id,
      baseUrl: "https://provider-owned/v1",
      apiKey: "sk-owned",
    });
    // 遗留清单按「整份覆盖」：没给出的乙被删、新给的丙落成遗留行
    expect(byName.get("乙")).toBeUndefined();
    expect(byName.get("丙")?.providerId).toBeNull();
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
void llmConfigRepository;
void saveLlmSettings;
void parseAdaptersDocJson;
void decryptLlmKey;
void db;
void SETTINGS_DB_WRITE;
void postRepository;
void armStatementFailure;
void seedUser;
void seedRemoteModel;
void seedWorkflowTemplate;
void errorText;

void filmRepository;
void filmShotRepository;
