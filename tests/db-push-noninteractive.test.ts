/**
 * 回归护栏：**Linux / CI 首次上手链路的两个静默失败**（ISSUE #489）。缺陷 2：`pnpm db:push` 无 TTY 时报
 * `Interactive prompts require a TTY terminal` 后 **exit 0**、`db.sqlite` 留成 **0 字节** —— 调用方看到「成功」、
 * `/` 与 `/api/health` 都 200，只有业务路由 500。契约：① 走 `scripts/db/db-push.mjs`（`--force` 复核有无表）；② `.mjs`/`.ts` 探测同源。
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

let tmp: string;
let dbFile: string;

function createSchema(file: string): void {
  execFileSync(
    process.execPath,
    [
      "-e",
      `const { DatabaseSync } = require("node:sqlite");
       const db = new DatabaseSync(${JSON.stringify(file)});
       db.exec("CREATE TABLE task (id TEXT PRIMARY KEY, status TEXT)");
       db.close();`,
    ],
    { stdio: "pipe" },
  );
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "db-push-"));
  dbFile = path.join(tmp, "db.sqlite");
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** package.json 的 scripts 段：`JSON.parse` 的 any 用运行时守卫收窄（B5 清账，不走 `as` 断言）。 */
function packageScripts(): Record<string, string> {
  const parsed: unknown = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
  );
  if (typeof parsed !== "object" || parsed === null || !("scripts" in parsed)) {
    throw new Error("package.json 形状不对（缺 scripts）");
  }
  const scripts: unknown = parsed.scripts;
  if (typeof scripts !== "object" || scripts === null) {
    throw new Error("package.json 形状不对（scripts 不是对象）");
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(scripts)) {
    if (typeof value === "string") {
      out[key] = value;
    }
  }
  return out;
}

describe("pnpm db:push 非交互可用", () => {
  it("package.json 的 db:push 经 scripts/db/db-push.mjs，而不是裸 drizzle-kit push", () => {
    const scripts = packageScripts();
    // 裸 `drizzle-kit push` 在无 TTY 上「报错 + exit 0 + 留空库」，是本条缺陷的形态。
    expect(scripts["db:push"]).toBe("node scripts/db/db-push.mjs");
    expect(scripts["db:push"]).not.toContain("drizzle-kit");
  });

  it("以 --force 运行 drizzle-kit，且判定依据不是它的退出码", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "scripts", "db/db-push.mjs"), "utf8");
    const core = fs.readFileSync(
      path.join(process.cwd(), "scripts", "db/db-push-core.mjs"),
      "utf8",
    );
    /* `--force` 与「命令起没起来 / 跑完落没落地」的判据自 2026-09-20 起收在
     * db-push-core.mjs：`pnpm db:push`（force: true）与启动链路的按需同步
     * （force: false）共用它 —— 两处各判一次必然分叉。 */
    expect(core).toContain('"--force"');
    expect(src).toContain("force: true");
    expect(src).toContain("countUserTables");
    // 判定依据必须是「库里到底有什么」，不能是 drizzle-kit 的退出码
    //（无 TTY 上正是「报错但 exit 0」）。用例用「退出码被显式忽略」的写法钉住这条。
    expect(src).toContain("刻意不看");
    expect(src).not.toMatch(/result\.status\s*===/);
  });

  it("写库前先 dry-run 判危险语句（#5103：误判的清表计划不能靠 --force 悄悄执行）", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "scripts", "db/db-push.mjs"), "utf8");
    expect(src).toContain("pendingStatements");
    expect(src).toContain("canAutoApply");
    expect(src).toContain("describeRiskyChanges");
    /* 护栏必须在 --force 那次 push **之前** —— 写在后面等于数据已经没了才报警。
     * 锚点取真正的调用行，而不是注释里的 `pushSchema(root, { force: true })`。 */
    const guardAt = src.indexOf("const probe = pushSchema(root, { force: false");
    const forceAt = src.indexOf("const result = pushSchema(root, {");
    expect(guardAt, "护栏调用不在场").toBeGreaterThan(-1);
    expect(forceAt, "force 那次 push 不在场").toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(forceAt);
  });

  it("无 TTY 真跑：库文件建不出来时非零退出，而不是留个空库当成功", () => {
    // 指向一个不存在的目录 → drizzle-kit 建不了库，脚本必须失败退出。
    const result = spawnSync(
      process.execPath,
      [path.join(process.cwd(), "scripts", "db/db-push.mjs")],
      {
        cwd: process.cwd(),
        encoding: "utf8",
        env: {
          ...process.env,
          DATABASE_URL: `file:${path.join(tmp, "no-such-dir", "db.sqlite")}`,
        },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 120_000,
      },
    );
    expect(result.status, "建不出库时必须非零退出（旧实现此处 exit 0）").not.toBe(0);
    expect(result.stderr).toContain("db:push");
  }, 150_000);

  it("认不出的旗标 ⇒ 非零退出，且**一个字节都没往库里写**（ISSUE #1956）", () => {
    /* 立案现场：这个入口不解析 argv，于是 `node scripts/db/db-push.mjs --dry-run`
     * 被当成「没有参数的那次调用」照跑 —— 而它默认动的是 `push --force`（真写库、
     * 自动批准会丢数据的语句）。实测那一跑落了库，只因为那批里唯一的 DROP 恰好
     * 打在一张 0 行的表上才没造成损失；方向不该由「恰好表是空的」来兜。
     * 破坏性入口遇到不认识的旗标，唯一不猜的答复是不作动。 */
    const result = spawnSync(
      process.execPath,
      [path.join(process.cwd(), "scripts", "db/db-push.mjs"), "--dry-run"],
      {
        cwd: process.cwd(),
        encoding: "utf8",
        env: { ...process.env, DATABASE_URL: `file:${dbFile}` },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 60_000,
      },
    );
    expect(result.status, "未知参数必须退非零").not.toBe(0);
    expect(result.stderr).toContain("不接受参数");
    // 说清它默认动的是什么，并给出「要一份不写库的清单」该跑哪一条。
    expect(result.stderr).toContain("drizzle-kit push --force");
    expect(result.stderr).toContain("pnpm exec drizzle-kit push");
    /* 真正的那一条判据：库没被建出来。上面那几条话术漂了也会被这条抓住 ——
     * 「打印了拒绝的话」与「没动库」是两件事，这里要的是后者。 */
    expect(fs.existsSync(dbFile), "拒绝参数那一跑不许留下库文件").toBe(false);
  }, 70_000);
});

describe("db:push 的空转档：库已经是这一版 schema 建的就不再起 drizzle", () => {
  /**
   * 平台侧每条 PR 都跑 `同步数据库表结构`，而绝大多数 PR 一行 schema 都没碰 —— 那一趟 drizzle 只回
   * `No changes detected`，却要十几秒（CI 更久）。判据收在 `probeSchemaFresh()`（只读、毫秒级）：指纹对不上
   * ⇒ 交给 drizzle 说；判据失效（库不在 / 读不到指纹 / 读不到 schema 源）⇒「拿不到结论」不是「已一致」。
   */
  it("库里登记的指纹与源码一致 ⇒ synced（空转档的判据）", async () => {
    const state = await import("../scripts/db/db-schema-state.mjs");
    const url = `file:${dbFile}`;
    /* 造一份「schema 源目录」：指纹算的是那份目录里 .ts 的内容哈希，与仓库
     * 自己的 src/server/db 无关，所以这里能用最小夹具把两侧对齐。 */
    const schemaDir = path.join(tmp, "src", "server", "db");
    fs.mkdirSync(schemaDir, { recursive: true });
    fs.writeFileSync(path.join(schemaDir, "schema.ts"), "export const t = 1;\n");
    createSchema(dbFile);

    /* 表在、但库里从没登记过指纹（\`PRAGMA user_version\` 读出来是 0）⇒ 判据
     * 失效那一档：没有基线就不构成「库落后了」的结论，所以不跳。 */
    expect(state.probeSchemaFresh(tmp, url).state).toBe("unknown");
    const fingerprint = state.schemaFingerprint(tmp);
    expect(fingerprint).not.toBeNull();
    state.writeSchemaFingerprint(tmp, url, fingerprint!);
    expect(state.probeSchemaFresh(tmp, url).state).toBe("synced");

    // 指纹对不上 ⇒ outdated（照跑，由 drizzle 说要不要改）
    state.writeSchemaFingerprint(tmp, url, fingerprint! + 1);
    expect(state.probeSchemaFresh(tmp, url).state).toBe("outdated");
  });

  it("库不在 / 空库 / 读不到 schema 源 ⇒ 都是 unknown（不据此跳过）", async () => {
    const state = await import("../scripts/db/db-schema-state.mjs");
    const url = `file:${dbFile}`;
    // 库文件都不在
    expect(state.probeSchemaFresh(tmp, url).state).toBe("unknown");
    // 库在但一张表都没有（等价于「从没建过」）
    fs.writeFileSync(dbFile, "");
    expect(state.probeSchemaFresh(tmp, url).state).toBe("unknown");
    // 表在、库里有指纹，但读不到 schema 源
    createSchema(dbFile);
    state.writeSchemaFingerprint(tmp, url, 12_345);
    expect(state.probeSchemaFresh(tmp, url).state).toBe("unknown");
  });

  it("db-push 的入口用的是共享判据（不是在本文件里另判一次指纹）", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "scripts", "db/db-push.mjs"), "utf8");
    expect(src).toContain("probeSchemaFresh");
    expect(src).toContain('fresh.state === "synced"');
    // 判据失效时不许跳：只认 "synced" 这一档（写成 `!== "outdated"` 会把 unknown 也放过）。
    expect(src).not.toMatch(/fresh\.state\s*!==\s*"outdated"/);
  });
});

describe("探测判据跨实现同源", () => {
  it("scripts/db/db-schema-state.mjs 与 src/lib/db-schema-ready.ts 认同一张哨兵表", async () => {
    const mjs = await import("../scripts/db/db-schema-state.mjs");
    const ts = await import("../src/lib/db-schema-ready");
    const tsSrc = fs.readFileSync(
      path.join(process.cwd(), "src", "lib", "db-schema-ready.ts"),
      "utf8",
    );
    // TS 侧的哨兵表名从源码里读出来，避免「两边各自改名后互不知情」。
    const m = /const SENTINEL_TABLE = "(?<table>[^"]+)"/.exec(tsSrc);
    expect(m, "TS 侧必须保留单一定义的 SENTINEL_TABLE").toBeTruthy();
    /* SAFETY: 类型断言已复核 */
    expect((mjs as { SENTINEL_TABLE: string }).SENTINEL_TABLE).toBe(m?.groups?.["table"]);
    // 探针名也要对得上，否则「在不在」的语义无从对照。
    expect(
      /* SAFETY: 类型断言已复核 */
      typeof (ts as { probeSchemaSync: unknown }).probeSchemaSync,
    ).toBe("function");
  });

  it("同一批真实库状态下，两份实现给出同一结论", async () => {
    const mjs = await import("../scripts/db/db-schema-state.mjs");
    const ts = await import("../src/lib/db-schema-ready");

    // 状态一：库文件不存在
    expect(mjs.probeSchemaSync(tmp, `file:${dbFile}`)).toBe("unknown");
    expect(ts.probeSchemaSync(`file:${dbFile}`)).toBe("unknown");

    // 状态二：库存在但哨兵表没建
    fs.writeFileSync(dbFile, "");
    expect(mjs.probeSchemaSync(tmp, `file:${dbFile}`)).toBe("missing");
    expect(ts.probeSchemaSync(`file:${dbFile}`)).toBe("missing");

    // 状态三：表建好了（不能把「永远 missing」当成修好了）
    createSchema(dbFile);
    expect(mjs.probeSchemaSync(tmp, `file:${dbFile}`)).toBe("ready");
    expect(ts.probeSchemaSync(`file:${dbFile}`)).toBe("ready");
  });
});

describe("构建期缺 DATABASE_URL 不得把构建打死", () => {
  /**
   * CI 的 Build 跑 `SKIP_ENV_VALIDATION=1 pnpm build`，**不注入 `DATABASE_URL`**：`env.js` 跳过校验后
   * `env.DATABASE_URL` 是 `undefined`，`resolveDbPath` 里 `url.startsWith(...)` 抛 TypeError —— `db.ts` 被每条
   * 路由的模块图拉到，build 死在 `Collecting page data`。契约：缺值时退到 drizzle-kit 同一锚点默认库文件。
   */
  it("resolveDbPath 的判据对缺值/空值都成立（源码级，避免真起 next build）", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src", "server", "db.ts"), "utf8");
    // 不得只写 `url.startsWith` —— 必须先兜住 undefined/"" 的输入形态。
    expect(
      src.includes("const value = url || DEFAULT_DB_FILE;"),
      "resolveDbPath 必须先兜住 undefined / 空串再 startsWith",
    ).toBe(true);
    // 该模块在构建期模块图上、且会被 code frame 渲染，必须保持纯 ASCII
    //（否则下一个踩中的偏移会把 next build 用一个指不到原因的 Rust panic 打死）。
    const nonAscii = [...src].filter((c) => c.charCodeAt(0) > 127).length;
    expect(nonAscii, "src/server/db.ts 必须保持纯 ASCII（AGENTS 硬规则 15）").toBe(0);
  });

  it("db-push 与 db.ts 认同一套默认库文件锚点", () => {
    const pushSrc = fs.readFileSync(path.join(process.cwd(), "scripts", "db/db-push.mjs"), "utf8");
    const dbSrc = fs.readFileSync(path.join(process.cwd(), "src", "server", "db.ts"), "utf8");
    /* 默认锚点（`file:./db.sqlite`）的**唯一实现**在 `db-schema-state.mjs` 的 `resolveSqlitePath` ——
       `db-push.mjs` 与 `db-migrate.mjs` 都 import 它。此前断言「`db-push.mjs` 源码里含这个字面量」是在钉
       实现位置而非意图：锚点一经收口（ISSUE #1624 收掉一份逐字重复的 `resolveDbPath`）这条就红了，而两处
       仍认同一个锚点。改成按意图断言：① 共享实现里有字面量；② 两入口都 import；③ TS 侧默认值逐字相同。 */
    const stateSrc = fs.readFileSync(
      path.join(process.cwd(), "scripts", "db/db-schema-state.mjs"),
      "utf8",
    );
    expect(stateSrc).toContain('"file:./db.sqlite"');
    expect(pushSrc).toContain("resolveSqlitePath");
    // db-push 自己**不该**再抄一份默认值（那正是 #1624 收掉的那份重复）。
    expect(pushSrc).not.toContain('"file:./db.sqlite"');
    expect(dbSrc).toContain('"./db.sqlite"');
  });
});

describe("spawn 失败原因的两种形状都念得出来（ISSUE #2724）", () => {
  /* 内核只读 stdout / stderr / error 三件；注入者给的是 `spawnSettled` 的形状
   * （error = code 字符串）还是 `runPnpmSync` 的形状（ErrnoException），
   * 「起 pnpm 失败（…）」那一行都必须说出原因 —— 此前串形状读 `.code` 双双
   * 兜底成 UNKNOWN。判据打在渲染出的那一行上（ISSUE #2660 的口径）。 */
  it("error 为串（spawnSettled 形状）⇒ 原文出现，不降级成 UNKNOWN", async () => {
    const { pushSchema, describeSpawnFailure } = await import("../scripts/db/db-push-core.mjs");
    const result = pushSchema(process.cwd(), {
      run: () => ({ status: null, stdout: "", stderr: "", error: "ENOENT" }),
    });
    expect(result.invocationFailed).toBe(true);
    expect(describeSpawnFailure(result.error)).toBe("ENOENT");
  });

  it("error 为 ErrnoException 形状 ⇒ 仍读 .code", async () => {
    const { pushSchema, describeSpawnFailure } = await import("../scripts/db/db-push-core.mjs");
    const err = Object.assign(new Error("spawn pnpm ENOENT"), {
      code: "ENOENT",
    });
    const result = pushSchema(process.cwd(), {
      run: () => ({ status: null, stdout: "", stderr: "", error: err }),
    });
    expect(result.invocationFailed).toBe(true);
    expect(describeSpawnFailure(result.error)).toBe("ENOENT");
  });
});
