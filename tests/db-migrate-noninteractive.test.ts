/** 回归护栏：**`db:migrate` 在前提不成立时会留下 0 字节库**（ISSUE #1624）。实测（无 TTY）：
 * `drizzle-kit migrate` 在 `drizzle/` 缺失时**先建库文件、再退 1** —— 调用方拿到「迁移失败」退出码
 * + 0 字节空壳，直到起应用才炸 `no such table`（同族 ISSUE #489 的 push 已修、migrate 这条路没有）。
 * 契约：走 `scripts/db/db-migrate.mjs`；在起 drizzle-kit **之前**拦下（事后复核只能发现、不能阻止）；
 * 判据是库里的真事实（表数 + 账本条数）而非退出码。用例在真仓库跑；「前提不成立」靠**沙箱迁移目录**
 * 构造（`COMFY_DB_MIGRATIONS_DIR` 指路，ISSUE #4616），真 `drizzle/` 全程只读、不挪动 —— 旧夹具把真
 * 目录 rename 走，进程死在恢复前就永久丢目录，Windows 上目录 rename 还常年 EPERM。 */
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveSqlitePath } from "../scripts/db/db-schema-state.mjs";

let tmp: string;
let dbFile: string;
/** 真仓库里的迁移目录：所有用例对它**只读**，任何夹具都不得挪动/改写（ISSUE #4616）。 */
const REAL_DRIZZLE = path.join(process.cwd(), "drizzle");

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "db-migrate-"));
  dbFile = path.join(tmp, "db.sqlite");
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** 在真仓库里跑迁移入口（`stdio` 全 pipe：无 TTY，正是要复现的环境）。
 * `extraEnv` 用来把迁移目录指到沙箱（`COMFY_DB_MIGRATIONS_DIR`，ISSUE #4616）。 */
function runMigrate(
  databaseUrl = `file:${dbFile}`,
  extraArgs: Array<string> = [],
  extraEnv: Record<string, string> = {},
) {
  return spawnSync(
    process.execPath,
    [path.join(process.cwd(), "scripts", "db/db-migrate.mjs"), ...extraArgs],
    {
      cwd: process.cwd(),
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: databaseUrl, ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120_000,
    },
  );
}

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

/** drizzle.config 的默认导出类型不展开 `dbCredentials`：运行时守卫取值
 * （B5 清账，不走 `as` 断言 —— 那会同时吃 no-unsafe-assignment/member-access）。 */
function drizzleConfigUrl(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("default" in value)) {
    return undefined;
  }
  const config: unknown = value.default;
  if (typeof config !== "object" || config === null || !("dbCredentials" in config)) {
    return undefined;
  }
  const credentials: unknown = config.dbCredentials;
  if (typeof credentials !== "object" || credentials === null || !("url" in credentials)) {
    return undefined;
  }
  return credentials.url;
}

describe("pnpm db:migrate 非交互可用", () => {
  it("package.json 的 db:migrate 经 scripts/db/db-migrate.mjs，而不是裸 drizzle-kit migrate", () => {
    const scripts = packageScripts();
    // 裸 `drizzle-kit migrate` 在前提不成立时「先建库、再退 1、留空壳」（实测）。
    expect(scripts["db:migrate"]).toBe("node scripts/db/db-migrate.mjs");
    expect(scripts["db:migrate"]).not.toContain("drizzle-kit");
  });

  it("判定依据是库里的真事实（表数 + 账本），不是 drizzle-kit 的退出码", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "scripts", "db/db-migrate.mjs"), "utf8");
    expect(src).toContain("countUserTables");
    expect(src).toContain("appliedMigrations");
    // 退出码在这条链路上不可信（实测：先建 0 字节库、再退 1），源码里必须写明。
    expect(src).toContain("不看退出码");
  });

  it("前置判决按 .sql 筛，而不是「目录在不在」", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "scripts", "db/db-migrate.mjs"), "utf8");
    // 「目录在、但一份迁移都没有」与「目录不在」是同样建不出库的现场，
    // 判据只认前者的话会漏过去。
    expect(src).toContain('.endsWith(".sql")');
    expect(src).toContain("files.length === 0");
  });
});

/** 参数契约（ISSUE #2096）：认不出的旗标**不许**被吞掉之后照旧落库。修之前这个入口一句 `argv` 都不读，
 * `node scripts/db/db-migrate.mjs --dry-run` 被当成无参调用照跑 —— 临时库建 23 张表、`__drizzle_migrations`
 * 记 1/1、退出码 0。⚠️ 这一档不碰真 `drizzle/`（下面沙箱那格同样全程只读）：判的正是「迁移文件在场、写库
 * 那条路是活的」，拿「前提不成立」的早退当「它没写库」的证据会把缺陷读成不存在。断言重心是库里的事实
 * （库文件没被建出来），不是话术里有没有那两个字。 */
describe("参数契约：未知旗标拦下，且一个字节都不写", () => {
  it("`--dry-run` ⇒ 非零退出，库文件**根本没被创建**", () => {
    const r = runMigrate(`file:${dbFile}`, ["--dry-run"]);
    expect(r.status, "认不出的参数必须退非零").not.toBe(0);
    expect(r.stderr).toContain("不接受参数");
    // 话术要把「它默认动的是什么」说出来：只说「参数不对」等于让人再猜一轮。
    expect(r.stderr).toContain("drizzle-kit migrate");
    expect(r.stderr).toContain("__drizzle_migrations");
    expect(
      fs.existsSync(dbFile),
      "拦下那一跑不许留下库文件（这一格的存在意义就是「不作动」）",
    ).toBe(false);
  }, 150_000);

  it("不带参数时**不**被这道守卫拦住（守卫不是「永远退非零」）", () => {
    /* 反向的一半必须有：把守卫写成无条件 fail，上面那条照样绿。
     * 这里只要求「走过 ⓪ 步」—— 真跑会去起 drizzle-kit，所以判的是它**没有**
     * 报「不接受参数」，而不是判它最终红绿（那由库里的事实决定）。 */
    const r = runMigrate(`file:${path.join(tmp, "no-such-dir", "db.sqlite")}`);
    expect(r.stderr).not.toContain("不接受参数");
  }, 150_000);
});

describe("前提不成立时：非零退出，且不产出 0 字节库", () => {
  it("没有迁移文件 → 前置判决拦下，库文件**根本没被创建**", () => {
    /* 沙箱造「目录在、但一份 .sql 都没有」（ISSUE #4616）：迁移目录经 `COMFY_DB_MIGRATIONS_DIR`
     * 指到临时目录，真仓库 `drizzle/` 全程不动。空沙箱比「目录不在」更严一格 —— 前置判决按 .sql 筛。 */
    const sandboxDrizzle = path.join(tmp, "drizzle");
    fs.mkdirSync(sandboxDrizzle);

    const r = runMigrate(`file:${dbFile}`, [], { COMFY_DB_MIGRATIONS_DIR: sandboxDrizzle });

    expect(r.status, "前提不成立必须非零退出").not.toBe(0);
    expect(r.stderr).toContain("db:migrate");
    // 核心断言：**不留 0 字节库**。裸 drizzle-kit 在这里会先建文件、再退 1。
    expect(
      fs.existsSync(dbFile),
      "前置判决必须在起 drizzle-kit 之前拦下 —— 否则它会先建出 0 字节的库",
    ).toBe(false);
    // 真仓库目录必须原封不动（旧夹具的事故形态：drizzle/ 消失 + 孤儿备份目录）。
    expect(fs.existsSync(REAL_DRIZZLE), "真 drizzle/ 必须全程在场").toBe(true);
    expect(
      fs.readdirSync(process.cwd()).some((entry) => entry.startsWith("drizzle.test-bak-")),
      "不许留下 rename 夹具的备份孤儿",
    ).toBe(false);
  }, 150_000);

  it("库不可写（父目录不存在）→ 非零退出并指名原因", () => {
    const r = runMigrate(`file:${path.join(tmp, "no-such-dir", "db.sqlite")}`);
    expect(r.status, "建不出库时必须非零退出").not.toBe(0);
    expect(r.stderr).toContain("db:migrate");
  }, 150_000);
});

/** 库地址那一档（同一批实测挖出，比「留 0 字节库」更隐蔽）：`drizzle.config.ts` 原先无条件剥 `file:`，
 * 但 drizzle-kit@0.31.11 的 sqlite 驱动是 `@libsql/client`，libsql 把裸串按 URL 解析 —— 绝对 Windows
 * 路径 `C:\...\db.sqlite` 读成 scheme="C:" 当场 `URL_SCHEME_NOT_SUPPORTED`，且**报错后仍然 exit 0**。
 * 日常 `.env` 是 `file:./db.sqlite`（剥完无冒号）才长期没暴露；运行期装配的地址与本文件临时库都是绝对形式。
 * 三档：① 五种形态不许退化成裸盘符且剥完落回 `resolveSqlitePath`；② 绝对库真建表；③ 失败话术带原话。 */
describe("库地址形态：交给 drizzle-kit 的必须是 libsql 认的那一份", () => {
  /** 数一遍临时库里的用户表（读不到就返回 -1，让断言自己说清是哪种缺件）。 */
  function countTables(file: string): number {
    if (!fs.existsSync(file)) {
      return -1;
    }
    const db = new DatabaseSync(file, { readOnly: true, open: true });
    try {
      const row = db
        .prepare(
          "SELECT count(*) AS c FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations'",
        )
        .get();
      return Number(row?.c ?? 0);
    } finally {
      db.close();
    }
  }

  it("五种 DATABASE_URL 形态都不退化成裸盘符，且与 resolveSqlitePath 同一锚点", async () => {
    /* 绝对路径取自本用例自己的临时目录（不是写死的 `C:\`）：这样 POSIX 上同样跑得通，
     * 而盘符那一档要靠**内容里有没有冒号**复现 —— 临时绝对路径在 Windows 上就是
     * `C:\Users\…`，在 Linux 上是 `/tmp/…`，两种都必须被补成带 scheme 的地址。 */
    const abs = dbFile;
    const cases: Array<[string, string]> = [
      ["file:./db.sqlite", path.resolve(process.cwd(), "db.sqlite")],
      ["./db.sqlite", path.resolve(process.cwd(), "db.sqlite")],
      /* 空串这一档不是假想：`SKIP_ENV_VALIDATION=1` 时它就是会出现（`src/server/db.ts`
       * 为此写了 `url || DEFAULT_DB_FILE`，`tests/db-push-noninteractive.test.ts` 里
       * 有那一格的源码级判据）。两侧都必须回到同一个默认库，谁兜不住都会分叉。 */
      ["", path.resolve(process.cwd(), "db.sqlite")],
      [`file:${abs}`, abs],
      [abs, abs],
    ];
    const previous = process.env.DATABASE_URL;
    const problems: Array<string> = [];
    try {
      for (const [value, expectedFile] of cases) {
        process.env.DATABASE_URL = value;
        /* 配置在 **import 时**读环境变量，所以每一档都要重新求值模块，
         * 否则第一档的常量会被 module 缓存带到后面四档去（那是自证式的假绿）。 */
        vi.resetModules();
        // oxlint-disable-next-line no-await-in-loop -- 用例逐轮 await 以保持断言顺序与桩状态
        const url = drizzleConfigUrl(await import("../drizzle.config"));
        if (typeof url !== "string" || url === "") {
          problems.push(`DATABASE_URL="${value}" → 配置里拿不到 dbCredentials.url`);
          continue;
        }
        if (!url.startsWith("file:")) {
          problems.push(
            `DATABASE_URL="${value}" → 配置给出 "${url}"：` +
              '裸的盘符/绝对路径会被 libsql 读成 scheme="C:" 并抛 URL_SCHEME_NOT_SUPPORTED' +
              "（而 drizzle-kit 报错后仍然 exit 0）。",
          );
        }
        /* 「同一个库」这件事必须现算，不许两边各自解释：剥掉 scheme 后按项目根/CWD
         * 解析，要落到期望那个文件，也要与 `resolveSqlitePath`（应用与探测那侧的
         * 唯一口径）给出同一个路径。 */
        const fromConfig = path.resolve(
          process.cwd(),
          url.startsWith("file:") ? url.slice("file:".length) : url,
        );
        if (fromConfig !== path.resolve(expectedFile)) {
          problems.push(
            `DATABASE_URL="${value}" → 配置指向 "${fromConfig}"，期望 "${expectedFile}"`,
          );
        }
        const fromResolver = resolveSqlitePath(process.cwd(), value);
        if (fromConfig !== fromResolver) {
          problems.push(
            `DATABASE_URL="${value}" → 两条锚点分叉：配置侧 "${fromConfig}" vs resolveSqlitePath "${fromResolver}"`,
          );
        }
      }
    } finally {
      process.env.DATABASE_URL = previous;
      vi.resetModules();
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("绝对临时库 + 真 drizzle/ → 迁移真的落地（不是「退 0 而库里没有表」）", () => {
    /* 这一条判的是**结果**，不看 drizzle-kit 的退出码（它报错时也退 0）：
     * 修之前 `runMigrate()` 用的是 `file:<绝对临时路径>`，被 config 剥成裸盘符 →
     * 地址被拒 → 表数 0 → 本条红。 */
    const r = runMigrate();
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(
      countTables(dbFile),
      `迁移说成功了，但 ${dbFile} 里没有用户表（stdout:\n${r.stdout}\n）`,
    ).toBeGreaterThan(0);
  }, 300_000);

  it("失败话术里带着 drizzle 自己的输出，「输出见上」不是一句可行动的话", () => {
    /* 建不出库那一档：上面那条只判「非零」，在地址被拒的旧形态下它也是非零 ——
     * 于是话术里有没有真原因是**另一件事**，要单独钉。 */
    const r = runMigrate(`file:${path.join(tmp, "no-such-dir", "db.sqlite")}`);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("drizzle-kit 的输出");
    const after = r.stderr.slice(r.stderr.indexOf("drizzle-kit 的输出"));
    expect(
      after.split("\n").filter((line) => line.trim().length > 0).length,
      `失败话术里那一段必须是内容而不是一句标题：\n${r.stderr}`,
    ).toBeGreaterThan(1);
  }, 300_000);
});

/** push 管的既有检出（ISSUE #3665）：账本恒空、但结构已与 schema.ts 收敛。 */
describe("push 管的检出：账本空但 schema 已收敛", () => {
  it("不再报「迁移没应用全、别直接起应用」，按读数返回并可直接起应用", () => {
    // 先用 db:push 建出与当前 schema 一致、且已登记指纹的库（push 管的检出形态）。
    const push = spawnSync(
      process.execPath,
      [path.join(process.cwd(), "scripts", "db/db-push.mjs")],
      {
        cwd: process.cwd(),
        encoding: "utf8",
        env: { ...process.env, DATABASE_URL: `file:${dbFile}` },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 300_000,
      },
    );
    expect(push.status, `${push.stdout}\n${push.stderr}`).toBe(0);

    // 此时 __drizzle_migrations 为空（push 不写账），但 schema 已收敛；
    // 再跑 migrate 不应误报「半途状态、别直接起应用」。
    const r = runMigrate();
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(r.stdout).toContain("本检出的库由 `pnpm db:push` 管理");
    expect(r.stdout).toContain("迁移账本为空、结构已收敛，可直接起应用");
    expect(r.stderr).not.toContain("迁移没应用全");
    expect(r.stderr).not.toContain("别直接起应用");
  }, 600_000);
});

/** 账本为空 + 结构**未**收敛（#6077）：push 建的库在 schema 变更后还没 push。
 * 这不是「迁移中途停了」—— 它的断点在账本里根本不存在；话术必须指向 db:push。 */
describe("账本为空但结构落后（push 建的库 + 待同步 schema）", () => {
  it("不再报「迁移没应用全 / 别直接起应用」，而是指向 db:push", () => {
    const push = spawnSync(
      process.execPath,
      [path.join(process.cwd(), "scripts", "db", "db-push.mjs")],
      {
        cwd: process.cwd(),
        encoding: "utf8",
        env: { ...process.env, DATABASE_URL: `file:${dbFile}` },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 300_000,
      },
    );
    expect(push.status, `${push.stdout}\n${push.stderr}`).toBe(0);

    /* 把库里的 schema 指纹改成不可能命中的值，模拟「源码已改、还没 push」。 */
    const db = new DatabaseSync(dbFile);
    try {
      db.exec("PRAGMA user_version = 1");
    } finally {
      db.close();
    }

    const r = runMigrate();
    expect(r.status, `${r.stdout}\n${r.stderr}`).not.toBe(0);
    expect(r.stderr).toContain("迁移账本为空，但库里已有");
    expect(r.stderr).toContain("不是由这");
    expect(r.stderr).toContain("pnpm db:push");
    expect(r.stderr).not.toContain("迁移没应用全");
    expect(r.stderr).not.toContain("别直接起应用");
    expect(r.stderr).toContain("schema 指纹：源码的 schema 指纹与库里登记的不一致");
  }, 600_000);
});
