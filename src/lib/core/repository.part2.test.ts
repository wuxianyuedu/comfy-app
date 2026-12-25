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
    const rawKey = tdb.$tables.remoteModels.find((r) => r.name === "甲")?.apiKey;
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
      const raw = tdb.$tables.remoteModels.find((r) => r.name === "甲")?.apiKey ?? null;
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
    const raw = seededRow.apiKey;
    if (typeof raw !== "string") {
      throw new Error("remoteModel.apiKey 不是字符串");
    }
    expect(raw).not.toBe("sk-seed");
    expect(raw.startsWith("enc:v1:")).toBe(true);
  });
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

    const rawKey = tdb.$tables.llmProviders.find((r) => r.id === provider.id)?.apiKey;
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
    const cipher = () => tdb.$tables.llmProviders.find((r) => r.id === provider.id)?.apiKey ?? null;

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

    const raw = tdb.$tables.remoteModels.find((r) => r.id === model.id);
    expect(typeof raw?.apiKey).toBe("string");
    expect(String(raw?.apiKey).startsWith("enc:v1:")).toBe(true);
    // 原始行的 JSON 列（test-db 已按 schema 解析）
    expect(raw?.inputTypes).toEqual(["text", "image", "pdf"]);
    expect(raw?.reasoningParamMapping).toEqual({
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
    const cipher = () => tdb.$tables.remoteModels.find((r) => r.id === model.id)?.apiKey ?? null;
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
    expect(tdb.$tables.remoteModels.find((r) => r.id === model.id)?.enabled).toBe(0);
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
    const rawRow = tdb.$tables.remoteModels.find((r) => r.name === "乙");
    expect(String(rawRow?.apiKey).startsWith("enc:v1:")).toBe(true);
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
