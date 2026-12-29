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

  it("成片+镜头创建在同一事务内：镜头插入失败时不残留孤儿成片（3853/3848）", async () => {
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
    expect(plainRow["shots"]).toBeUndefined();

    const withShots = await filmRepository.findByIdForUser("u1", f.id, {
      includeShots: true,
    });
    const withShotsRow: unknown = withShots;
    if (!isRecord(withShotsRow) || !Array.isArray(withShotsRow["shots"])) {
      throw new Error("findByIdForUser(includeShots) 未返回 shots 数组");
    }
    const orders = withShotsRow["shots"].map((shot: unknown) => {
      if (!isRecord(shot) || typeof shot["order"] !== "number") {
        throw new Error("filmShot 行缺少数值 order");
      }
      return shot["order"];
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
    /* 终态保护（ISSUE 3894）：DONE 之后 markFailed / markCancelled 都不再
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

  it("终态守卫：CANCELLED / FAILED 不再被改写，非终态照常流转（ISSUE 3894）", async () => {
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

  it("FAILED 影片可被重新认领合成（4251 恢复出口）；CANCELLED 仍不可（3867 抢跑）", async () => {
    const f = await filmRepository.create(CREATE);
    await filmRepository.claimGenerating(f.id); // PARSING → GENERATING
    await filmRepository.markFailed(f.id, "合成失败（ffmpeg 缺失）");
    /* 重新合成是文档承诺的恢复出口：FAILED → COMPOSING 必须走得通，
     * 否则按钮点了静默空转、影片永久卡 FAILED（ISSUE 4251）。 */
    expect(await filmRepository.claimComposing(f.id)).toBe(true);
    expect(await filmRepository.findById(f.id)).toMatchObject({ status: "COMPOSING" });

    const g = await filmRepository.create(CREATE);
    await filmRepository.claimGenerating(g.id); // PARSING → GENERATING
    await filmRepository.markCancelled(g.id); // GENERATING → CANCELLED
    /* 取消抢跑保护（3867）保持：CANCELLED 不被合成认领。 */
    expect(await filmRepository.claimComposing(g.id)).toBe(false);
    expect(await filmRepository.findById(g.id)).toMatchObject({ status: "CANCELLED" });
  });

  it("GENERATING 影片仍可被认领合成（监看循环自动合成的入口；4736 闸门收在路由层）", async () => {
    const f = await filmRepository.create(CREATE);
    await filmRepository.claimGenerating(f.id); // PARSING → GENERATING
    /* 全部镜头落定后，监看循环直调 composeFilm → claimComposing 完成自动合成，
     * 此刻影片仍是 GENERATING —— 这一步必须保持可走。4736 评审结论：把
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
void DrizzleRepository;
void NotFoundError;
void projectRepository;
void taskRepository;
void workflowTemplateRepository;
void workflowModelTagRepository;
void modelRepository;
void skillRepository;
void llmConfigRepository;
void llmProviderRepository;
void remoteModelRepository;
void saveLlmSettings;
void parseAdaptersDocJson;
void decryptLlmKey;
void SETTINGS_DB_WRITE;
void postRepository;
void armStatementFailure;
void seedRemoteModel;
void seedWorkflowTemplate;
void errorText;
