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
    const raw = configRow["apiKey"];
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

    const stored = JSON.stringify(tdb.$tables.llmConfig[0]!["extraModels"]);
    expect(stored).toContain("local-candidate");
    expect(stored).not.toContain("sk-remote");
    expect(stored).toContain("enc:v1:");
  });

  it("显式 apiKey=null 会清空密钥（undefined 才是不动）", async () => {
    await llmConfigRepository.upsertSingleton({ apiKey: "sk-1" });
    const cleared = await llmConfigRepository.upsertSingleton({ apiKey: null });
    expect(cleared.apiKey).toBeNull();
    expect(tdb.$tables.llmConfig[0]!["apiKey"]).toBeNull();
  });
});

describe("RemoteModelRepository", () => {
  it("replaceAll 是全量同步：新增 / 更新 / 删除，并去重与裁剪空白", async () => {
    await remoteModelRepository.replaceAll([
      {
        name: " 甲 ",
        baseUrl: " https://a/v1 ",
        apiKey: " sk-a ",
        kind: "chat",
      },
      { name: "甲", baseUrl: "https://dup/v1" },
      { name: "   " },
    ]);
    let rows = await remoteModelRepository.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: "甲",
      baseUrl: "https://a/v1",
      kind: "chat",
    });
    /* 读侧解密（3509：此前只在写侧加密，读出来的密文被当密钥发给上游）。 */
    expect(rows[0]!.apiKey).toBe("sk-a");
    // 密钥**不以明文落盘**（`llmConfig` 那条路径一直如此；`remoteModel` 此前直接
    // 落明文，而 `db.sqlite` 会被 next build 复制进 standalone 产物 —— 硬规则 17）
    const rawKey = tdb.$tables.remoteModels.find((r) => r["name"] === "甲")?.["apiKey"];
    expect(String(rawKey).startsWith("enc:v1:")).toBe(true);

    /* 第二次保存没带 `apiKey` 键（= 服务端脱敏下发后原样回写的形态）→ 继承既有那把，
     * 不是清空。这正是台账 A11 修掉的语义，与 `workshopAdapters` 的继承同源。 */
    rows = await remoteModelRepository.replaceAll([
      { name: "甲", baseUrl: "https://b/v1" },
      { name: "乙", kind: "video" },
    ]);
    expect(rows.map((r) => r.name)).toEqual(["甲", "乙"]);
    expect(rows.find((r) => r.name === "甲")).toMatchObject({
      baseUrl: "https://b/v1",
    });
    expect(decryptLlmKey(rows.find((r) => r.name === "甲")!.apiKey)).toBe("sk-a");
    expect(rows.find((r) => r.name === "乙")?.apiKey).toBeNull();
    expect(rows.find((r) => r.name === "乙")?.kind).toBe("video");

    // 未给出的条目被删
    rows = await remoteModelRepository.replaceAll([{ name: "乙" }]);
    expect(rows.map((r) => r.name)).toEqual(["乙"]);
    // 空条目列表 → 不新增、不报错
    expect(await remoteModelRepository.replaceAll([])).toEqual([]);
  });

  it("replaceAll 保留已有的工坊适配器存档（不被配置同步清掉）", async () => {
    const doc: RemoteModelAdaptersDoc = {
      endpointPath: "/v1/images/generations",
      adapters: [
        {
          mode: "t2i",
          inputs: [{ type: "prompt", field: "prompt" }],
          outputField: "data.0.url",
        },
      ],
    };
    const created = await remoteModelRepository.replaceAll([{ name: "甲" }]);
    await remoteModelRepository.saveWorkshopAdaptersDoc("甲", doc);
    expect(await remoteModelRepository.getWorkshopAdaptersDoc("甲")).toEqual({
      endpointPath: "/v1/images/generations",
      adapters: [
        {
          mode: "T2I",
          inputs: [{ type: "prompt", field: "prompt" }],
          outputField: "data.0.url",
        },
      ],
    });

    await remoteModelRepository.replaceAll([{ name: "甲", baseUrl: "https://new/v1" }]);
    expect(await remoteModelRepository.getWorkshopAdaptersDoc("甲")).toEqual({
      endpointPath: "/v1/images/generations",
      adapters: [
        {
          mode: "T2I",
          inputs: [{ type: "prompt", field: "prompt" }],
          outputField: "data.0.url",
        },
      ],
    });
    expect((await remoteModelRepository.list())[0]!.id).toBe(created[0]!.id);
  });

  it("replaceAll 的 apiKey 三态：缺键=继承既有、null/空串=清空、非空串=写新值（台账 A11）", async () => {
    /* 上一条验的是「保存一次会不会把密钥弄丢」，这一条把三种意图分开钉死。
     * 起因：`getConfigForClient` 下发的条目不带 `apiKey`（A4 的脱敏），而设置页保存
     * 是整份覆盖 —— 两态写法（「没带」和「清空」都成 null）会让用户原样保存一次
     * 就把所有远端密钥清掉。同一条批量语句里 `workshopAdapters` 早就在继承了，
     * 语义必须对齐。 */
    await remoteModelRepository.replaceAll([
      { name: "甲", baseUrl: "https://a/v1", apiKey: "sk-keep-me" },
    ]);
    /* 读**原始表行**（不是 `findByName`，那条现在会解密）：继承要求密文一个字节
     * 都不变 —— 重新加密会换 IV，而二次加密的东西读出来解不开。 */
    const cipherOf = (): string | null => {
      const raw = tdb.$tables.remoteModels.find((r) => r["name"] === "甲")?.["apiKey"] ?? null;
      return typeof raw === "string" ? raw : null;
    };

    // ① 缺键 → 继承既有那份
    const before = cipherOf();
    await remoteModelRepository.replaceAll([{ name: "甲", baseUrl: "https://a2/v1" }]);
    const after = cipherOf();
    /* 继承必须是**原样搬运**：重新加密会换 IV、字节必然不同，而那份「二次加密」的
     * 东西读出来就解不开（`decryptLlmKey` 只解一层）。所以这里比的不是「能解出同一个
     * 明文」，而是「一个字节都没变」。 */
    expect(after).toBe(before);
    expect(decryptLlmKey(after)).toBe("sk-keep-me");

    // ② 显式 null → 清空（这才是「用户按了清除密钥」的形状）
    await remoteModelRepository.replaceAll([{ name: "甲", apiKey: null }]);
    expect(cipherOf()).toBeNull();

    // ③ 空串 / 全空白同样按清空处理（表单里「把字段删空」的形态）
    await remoteModelRepository.replaceAll([{ name: "甲", apiKey: "sk-again" }]);
    expect(decryptLlmKey(cipherOf())).toBe("sk-again");
    await remoteModelRepository.replaceAll([{ name: "甲", apiKey: "   " }]);
    expect(cipherOf()).toBeNull();
  });

  /* ── 事务性（ISSUE 2586）──────────────────────────────────────────
   * 这三条是本仓**第一处事务站点**的锚点，没有现成形状可照抄，所以每条自带反证：
   * 「中途失败」与「撞锁」都必须由测试宿主的语句钩子造出来（`armStatementFailure`），
   * 而不是靠构造某种会让 SQL 失败的输入 —— 约束面已经被仓储自己去重挡掉了，
   * 拿巧合当夹具的话，这条用例会在某一天因为仓储变好而静默失去意义。 */
  it("replaceAll 把读、删、写三条语句都放进同一个事务（顺序由宿主的 SQL trace 判）", async () => {
    await remoteModelRepository.replaceAll([{ name: "甲" }]);
    tdb.$sqlTrace.length = 0;
    await remoteModelRepository.replaceAll([{ name: "乙" }]);

    const head = (s: string) => (s.trim().split(/\s+/)[0] ?? "").toLowerCase();
    const heads = tdb.$sqlTrace.map(head);
    const commit = heads.indexOf("commit");
    expect(commit, "事务要收在 commit 上").toBeGreaterThan(0);
    /* begin 与 commit **之间**只许有那三条：读（继承来源）、删、批量 upsert。
     * 写成整段等式而不是逐条 toBeGreaterThan，是因为「多一条藏在事务里」与
     * 「少一条被挪到外面」都必须当场红——只比顺序的话，把 commit 之前塞进
     * 一次额外读也照样绿。 */
    expect(heads.slice(0, commit + 1)).toEqual(["begin", "select", "delete", "insert", "commit"]);
    expect(heads.at(-1), "返回给调用方的那份是 commit **之后**重读的").toBe("select");
  });

  it("第二条写失败 ⇒ 第一条不残留：整份配置与其中的密钥都还在（2586 的正案）", async () => {
    await remoteModelRepository.replaceAll([
      { name: "甲", baseUrl: "https://a/v1", apiKey: "sk-lost" },
      { name: "丙", baseUrl: "https://c/v1" },
    ]);
    /* 注入一个**非锁族**错误：那样有界重试会「认不出原因就原样抛」，
     * 这条用例测到的才是回滚，而不是重试成功后又落了一遍。 */
    const gate = armStatementFailure((sql) => sql.toLowerCase().startsWith("insert"));
    const failure = await remoteModelRepository
      .replaceAll([{ name: "乙" }])
      .then(() => null)
      .catch(errorText);
    expect(failure, "第二条写失败必须让整条调用失败得看得见").not.toBeNull();
    /* drizzle 会把宿主抛的东西包成 `Failed query: …`，原因挂在 `cause` 上——
     * 比的正是这两段合起来（只看 message 会读不到注入的那句，那正是 1250 记的形态）。
     * `failure` 若真是 null，拼出来的是空串、下面那条照样红，所以这里用 `?.` 不是放宽断言。 */
    expect(
      `${failure?.message ?? ""} ${failure?.cause?.message ?? ""}`,
      "包装层不许把原因吞掉",
    ).toContain("测试注入");
    expect(gate.hits(), "非锁族错误不许重试，只该撞一次").toBe(1);

    const rows = await remoteModelRepository.list();
    expect(rows.map((r) => r.name).sort()).toEqual(["丙", "甲"]);
    expect(
      decryptLlmKey(rows.find((r) => r.name === "甲")?.apiKey ?? null),
      "删掉的那条带着加密密钥，回滚不成就会永久找不回来",
    ).toBe("sk-lost");
  });

  it("起事务撞锁 ⇒ 按 SETTINGS_DB_WRITE 的预算重试，成功后一次落定", async () => {
    const busy = () => {
      const e: Error & { code?: string } = new Error("database is locked");
      e.code = "SQLITE_BUSY";
      return e;
    };
    /* 前 maxAttempts-1 次让 `begin immediate` 撞锁，第三次放行：既验「认锁码才重试」，
     * 也验重试的是**整条事务**而不是某一条语句（每次重试都重新起一次 begin）。
     * 事务显式 `immediate` 是 3171 的条件 1（node:sqlite 单连接没有租约，必须一开始就拿写锁）。 */
    const gate = armStatementFailure(
      (sql) => sql.trim().toLowerCase() === "begin immediate",
      busy,
      SETTINGS_DB_WRITE.maxAttempts - 1,
    );
    const rows = await remoteModelRepository.replaceAll([{ name: "甲" }]);
    expect(gate.hits()).toBe(SETTINGS_DB_WRITE.maxAttempts - 1);
    expect(rows.map((r) => r.name)).toEqual(["甲"]);
  });

  it("findByName / 适配器存档读写 / 模型不存在时的空档返回", async () => {
    expect(await remoteModelRepository.findByName("nope")).toBeNull();
    expect(await remoteModelRepository.getWorkshopAdaptersDoc("nope")).toEqual({
      endpointPath: "",
      adapters: [],
    });
    expect(
      await remoteModelRepository.saveWorkshopAdaptersDoc("nope", {
        endpointPath: "",
        adapters: [],
      }),
    ).toEqual({ endpointPath: "", adapters: [] });

    await remoteModelRepository.replaceAll([{ name: "甲" }]);
    expect((await remoteModelRepository.findByName("甲"))?.name).toBe("甲");
    expect(await remoteModelRepository.getWorkshopAdaptersDoc("甲")).toEqual({
      endpointPath: "",
      adapters: [],
    });
  });

  it("parseAdaptersDocJson 对坏数据（非 JSON / 非对象非数组）给空档而不是抛错", () => {
    expect(parseAdaptersDocJson(null)).toEqual({ endpointPath: "", adapters: [] });
    expect(parseAdaptersDocJson("")).toEqual({ endpointPath: "", adapters: [] });
    expect(parseAdaptersDocJson("{")).toEqual({ endpointPath: "", adapters: [] });
    expect(parseAdaptersDocJson("null")).toEqual({ endpointPath: "", adapters: [] });
    /* 旧版裸数组形状兼容读取（3622）：端点视为未配置 */
    expect(
      parseAdaptersDocJson('[{"mode":"T2I","inputs":[{"type":"prompt","field":"p"}]}]'),
    ).toEqual({
      endpointPath: "",
      adapters: [{ mode: "T2I", inputs: [{ type: "prompt", field: "p" }], outputField: "" }],
    });
  });

  it("seedRemoteModel 落库的是密文（测试基建与生产写入同形）", () => {
    seedRemoteModel(tdb, { name: "甲", apiKey: "sk-seed" });
    const seededRow = tdb.$tables.remoteModels[0];
    if (!seededRow) {
      throw new Error("remoteModel 未落库");
    }
    const raw = seededRow["apiKey"];
    if (typeof raw !== "string") {
      throw new Error("remoteModel.apiKey 不是字符串");
    }
    expect(raw).not.toBe("sk-seed");
    expect(raw.startsWith("enc:v1:")).toBe(true);
  });
});
void DrizzleRepository;
void NotFoundError;
void projectRepository;
void taskRepository;
void workflowTemplateRepository;
void workflowModelTagRepository;
void modelRepository;
void filmRepository;
void filmShotRepository;
void skillRepository;
void userRepository;
void llmProviderRepository;
void saveLlmSettings;
void db;
void postRepository;
void seedUser;
void seedWorkflowTemplate;
