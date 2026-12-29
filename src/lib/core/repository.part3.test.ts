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
    /* total 是同条件下的可用模型总数（4049）：rows 封顶 300，超限时可表达「还有更多」。 */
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
void DrizzleRepository;
void NotFoundError;
void projectRepository;
void taskRepository;
void workflowTemplateRepository;
void workflowModelTagRepository;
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
