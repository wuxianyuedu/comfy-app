/**
 * 启动链路 schema 自检（`scripts/db/db-schema-state.mjs::ensureSchemaCurrent`）：钉「拉含 schema 变更的代码后**不必记得**跑 `pnpm db:push`」的三条出口 —— ①指纹一致毫秒过、不起 drizzle；②不一致且只增表/索引/列 → 自动应用；③不一致且含删列/重建表 → **不许自动应用**，交人工。
 * ③是核心：`drizzle.config.ts` 开 `strict: true`，无 TTY 时列出语句→要求确认→原地退出，于是那输出就是 dry-run，白名单建在它上面；失败方向必须是「不自动应用」（格式变了最多多跑一次命令，不会替人删列）。
 * `push` 一律注入 stub：这里验分类与分支，真实 diff 行为另有 `tests/db-push-noninteractive.test.ts` 与手测（跑一次十几秒，放进单测等于每次 `pnpm test` 多等半分钟）。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const root = process.cwd();

let tmp: string;
let dbFile: string;
let databaseUrl: string;

type PushResult = {
  alreadyCurrent: boolean;
  blockedByTty: boolean;
  converged: boolean;
  error: Error | null;
  finalOutput: string;
  firstOutput: string;
  invocationFailed: boolean;
};

/** drizzle-kit 被 TTY 挡下时的真实输出形态（含它接在后面的报错堆栈）。 */
const DRY_RUN_OUTPUT = `No config path provided, using default 'drizzle.config.ts'
Reading config file 'drizzle.config.ts'
[⣷] Pulling schema from database...
[✓] Pulling schema from database...

 Warning  You are about to execute current statements:

ALTER TABLE \`user\` ADD \`color\` text;

Error: Interactive prompts require a TTY terminal (process.stdin.isTTY or process.stdout.isTTY is false).
    at render10 (/x/node_modules/drizzle-kit/bin.cjs:1450:31)
    at sqlitePush (/x/node_modules/drizzle-kit/bin.cjs:82817:70)
`;

const NO_CHANGES_OUTPUT = `[✓] Pulling schema from database...

[i] No changes detected
`;

/** force 前那次 dry-run 的默认形态：含一句保不了数据的删列（不是 falsy-0 清表）。 */
const RISKY_DROP_OUTPUT = `[✓] Pulling schema from database...

 Warning  You are about to execute current statements:

ALTER TABLE \`user\` DROP COLUMN \`legacy\`;

Error: Interactive prompts require a TTY terminal (process.stdin.isTTY or process.stdout.isTTY is false).
`;

/** falsy-0 加列形态：清表 + 同表带 DEFAULT 的 ADD（ISSUE #6156 的现场）：
 * 清表那一步是 drizzle 误判，跳过它、只执行 ADD 就能保数据收敛。 */
const PRESERVING_DRY_OUTPUT = `[✓] Pulling schema from database...

 Warning  You are about to execute current statements:

delete from task;
ALTER TABLE \`task\` ADD \`sortOrder\` integer DEFAULT 0 NOT NULL;
CREATE INDEX \`task_claim_order_idx\` ON \`task\` (\`status\`,\`sortOrder\`);

Error: Interactive prompts require a TTY terminal (process.stdin.isTTY or process.stdout.isTTY is false).
`;

/**
 * **空库**上 `drizzle-kit push`（不带 `--force`）的真实输出（实测 drizzle-kit 0.31.10）：先列待执行语句，再被无 TTY 挡下、库不动。这一档是 ISSUE 现场：库文件在、一张表都没有（无 TTY 上留下的就是 0 字节文件）。
 * 过去 `ensureSchemaCurrent` 直接 `return missing` ⇒ `/api/health` 恒 503、启动器空等 180s 再回收整棵树；现在必须能自动建起来 —— 首次建表只产生下面这两类语句，全在自动应用白名单里。
 */
const FRESH_DB_DRY_RUN_OUTPUT = `No config path provided, using default 'drizzle.config.ts'
Reading config file 'drizzle.config.ts'
[⣷] Pulling schema from database...
[✓] Pulling schema from database...

 Warning  You are about to execute current statements:

CREATE TABLE \`task\` (
\t\`id\` text PRIMARY KEY NOT NULL,
\t\`status\` text NOT NULL
);

CREATE INDEX \`task_status_idx\` ON \`task\` (\`status\`);

Error: Interactive prompts require a TTY terminal (process.stdin.isTTY or process.stdout.isTTY is false).
    at render10 (/x/node_modules/drizzle-kit/bin.cjs:1450:31)
`;

function pushStub(options: {
  applyChanges?: () => void;
  dryOutput: string;
}): (root: string, opts?: Record<string, unknown>) => PushResult {
  return (_root, opts) => {
    if (opts?.force !== true) {
      /* 不带 --force 的那次 = dry-run：被 TTY 挡下、库不动。 */
      return {
        converged: /No changes detected/i.test(options.dryOutput),
        alreadyCurrent: false,
        invocationFailed: false,
        blockedByTty: !/No changes detected/i.test(options.dryOutput),
        error: null,
        firstOutput: options.dryOutput,
        finalOutput: options.dryOutput,
      };
    }
    options.applyChanges?.();
    return {
      converged: true,
      alreadyCurrent: false,
      invocationFailed: false,
      blockedByTty: false,
      error: null,
      firstOutput: "[✓] Changes applied\n",
      finalOutput: NO_CHANGES_OUTPUT,
    };
  };
}

function makeDb(file: string, extraSql = ""): void {
  execFileSync(
    process.execPath,
    [
      "-e",
      `const { DatabaseSync } = require("node:sqlite");
       const db = new DatabaseSync(${JSON.stringify(file)});
       db.exec("CREATE TABLE task (id TEXT PRIMARY KEY, status TEXT)");
       db.exec("CREATE TABLE user (id TEXT PRIMARY KEY, name TEXT)");
       ${extraSql}
       db.close();`,
    ],
    { stdio: "pipe" },
  );
}

function columnsOf(file: string, table: string): Array<string> {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    /* 行形状用运行时守卫收窄，不走 `as` 断言（B5 清账）。 */
    return db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((row) => {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
        if (typeof row !== "object" || row === null || !("name" in row)) {
          throw new Error(`PRAGMA table_info(${table}) 的行缺 name`);
        }
        return String(row.name);
      });
  } finally {
    db.close();
  }
}

function countRows(file: string, table: string): number {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row: unknown = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get();
    if (typeof row !== "object" || row === null || !("count" in row)) {
      throw new Error(`COUNT(*) 读不到 ${table} 的行数`);
    }
    return Number(row.count);
  } finally {
    db.close();
  }
}

function readUserVersion(file: string): number {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row: unknown = db.prepare("PRAGMA user_version").get();
    if (typeof row !== "object" || row === null || !("user_version" in row)) {
      throw new Error("PRAGMA user_version 读不到");
    }
    return Number(row.user_version);
  } finally {
    db.close();
  }
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "schema-current-"));
  dbFile = path.join(tmp, "db.sqlite");
  databaseUrl = `file:${dbFile}`;
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

/**
 * 把 `ensureSchemaCurrent` 的进度回吐**收进数组**，别写到 worker 的 stdout：那几句是给用户看的启动进度（「数据库里还没有表…」「结构与 schema 不一致…」「不涉及丢数据，自动应用…」），而 vitest 会把 worker stdout 原样转进跑批日志。
 * 平台对超长日志只保留**尾部**，被挤掉的正是「哪条红、红在哪一行」；收进来的不是丢掉 —— 调用点照样能断言「说了哪一句」，只是不再污染屏幕。
 */
function collectForward(): { forward: (chunk: string) => void; lines: Array<string> } {
  const lines: Array<string> = [];
  return {
    forward: (chunk) => {
      lines.push(chunk);
    },
    lines,
  };
}

describe("pendingStatements —— 只认 SQL 行", () => {
  it("从 dry-run 输出里取出待执行语句，不把报错堆栈当成语句", async () => {
    const { pendingStatements } = await import("../scripts/db/db-push-core.mjs");
    expect(pendingStatements(DRY_RUN_OUTPUT)).toEqual(["ALTER TABLE `user` ADD `color` text;"]);
  });

  it("没有语句列表时给空数组（调用方据此判「不认识 → 交人工」）", async () => {
    const { pendingStatements } = await import("../scripts/db/db-push-core.mjs");
    expect(pendingStatements(NO_CHANGES_OUTPUT)).toEqual([]);
    expect(pendingStatements("")).toEqual([]);
  });
});

describe("canAutoApply —— 白名单", () => {
  it("加表 / 加索引 / 加列可以自动应用", async () => {
    const { canAutoApply } = await import("../scripts/db/db-push-core.mjs");
    expect(
      canAutoApply([
        "ALTER TABLE `user` ADD `color` text;",
        "CREATE TABLE `tag` (`id` text PRIMARY KEY);",
        "CREATE UNIQUE INDEX `tag_id_uniq` ON `tag` (`id`);",
      ]),
    ).toBe(true);
  });

  it("删列 / 重建表不在白名单里（判据的失败方向必须是「不自动应用」）", async () => {
    const { canAutoApply, riskyStatements } = await import("../scripts/db/db-push-core.mjs");
    const drop = ["ALTER TABLE `user` DROP COLUMN `color`;", "DROP TABLE `task`;"];
    expect(canAutoApply(drop)).toBe(false);
    expect(riskyStatements(drop)).toEqual(drop);
    /* 混在一起也要挡住：只要有一条危险语句，整批交人工。 */
    expect(canAutoApply(["ALTER TABLE `user` ADD `a` text;", ...drop.slice(0, 1)])).toBe(false);
  });

  it("describeRiskyChanges 把危险语句翻成「哪个表哪列会丢」，完整列出", async () => {
    const { describeRiskyChanges } = await import("../scripts/db/db-push-core.mjs");
    expect(
      describeRiskyChanges([
        "ALTER TABLE `user` DROP COLUMN `color`;",
        "DROP TABLE `task`;",
        /* SQLite 的重建表三件套：建 __new、搬数据、删旧表再改名。 */
        "CREATE TABLE `__new_workflowTemplate` (`id` text PRIMARY KEY);",
        "INSERT INTO `__new_workflowTemplate`(`id`) SELECT `id` FROM `workflowTemplate`;",
        "DROP TABLE `workflowTemplate`;",
        "ALTER TABLE `__new_workflowTemplate` RENAME TO `workflowTemplate`;",
        /* 白名单内的语句不描述（它不丢数据）。 */
        "ALTER TABLE `user` ADD `a` text;",
      ]),
    ).toEqual([
      "user.color（删列，该列的数据会丢）",
      "task（删表，整张表的数据会丢）",
      "workflowTemplate（重建表，对不上的列的数据会丢）",
    ]);
  });

  it("describeRiskyChanges：认不出的语句原样列出（描述不出来 ≠ 不列出来）", async () => {
    const { describeRiskyChanges } = await import("../scripts/db/db-push-core.mjs");
    expect(describeRiskyChanges(["UPDATE `user` SET `a` = 1;"])).toEqual([
      "「UPDATE `user` SET `a` = 1」",
    ]);
  });

  it("空列表不算「可以自动应用」（不认识就交人工）", async () => {
    const { canAutoApply } = await import("../scripts/db/db-push-core.mjs");
    expect(canAutoApply([])).toBe(false);
  });
});

describe("ensureSchemaCurrent —— 空库（一张表都没有）", () => {
  /** 建出哨兵表，模拟「drizzle 这轮真的把表建起来了」。 */
  function createSentinelTable(): void {
    execFileSync(
      process.execPath,
      [
        "-e",
        `const { DatabaseSync } = require("node:sqlite");
         const db = new DatabaseSync(${JSON.stringify(dbFile)});
         db.exec("CREATE TABLE task (id TEXT PRIMARY KEY, status TEXT)");
         db.close();`,
      ],
      { stdio: "pipe" },
    );
  }

  it("库文件都不存在时也自动建表（不再交给用户 / 不再等超时）", async () => {
    const { ensureSchemaCurrent, schemaFingerprint } =
      await import("../scripts/db/db-schema-state.mjs");
    expect(fs.existsSync(dbFile)).toBe(false);
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      push: pushStub({
        dryOutput: FRESH_DB_DRY_RUN_OUTPUT,
        applyChanges: createSentinelTable,
      }),
    });
    expect(state.state).toBe("synced");
    expect(readUserVersion(dbFile), "建完必须登记指纹，否则每次启动都要再跑一轮 drizzle").toBe(
      schemaFingerprint(root),
    );
  });

  it("0 字节空库（drizzle-kit 在无 TTY 上留下的形态）同样自动建起来", async () => {
    const { ensureSchemaCurrent, schemaFingerprint } =
      await import("../scripts/db/db-schema-state.mjs");
    fs.writeFileSync(dbFile, "");
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      push: pushStub({
        dryOutput: FRESH_DB_DRY_RUN_OUTPUT,
        applyChanges: createSentinelTable,
      }),
    });
    expect(state.state).toBe("synced");
    expect(readUserVersion(dbFile)).toBe(schemaFingerprint(root));
  });

  it("自动建表没落地（报了 applied 但库没变）→ missing，且不登记指纹", async () => {
    const { ensureSchemaCurrent } = await import("../scripts/db/db-schema-state.mjs");
    fs.writeFileSync(dbFile, "");
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      push: pushStub({ dryOutput: FRESH_DB_DRY_RUN_OUTPUT }),
    });
    /* 表从来没建起来 —— 说法必须是 missing（「跑 pnpm db:push」），不是 stale。 */
    expect(state.state).toBe("missing");
    expect(readUserVersion(dbFile)).toBe(0);
  });

  it("空库 + 认不出待执行语句 → missing，绝不猜着执行", async () => {
    const { ensureSchemaCurrent } = await import("../scripts/db/db-schema-state.mjs");
    fs.writeFileSync(dbFile, "");
    const applyChanges = vi.fn();
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      push: pushStub({
        dryOutput: "Error: 什么都认不出来\n",
        applyChanges,
      }),
    });
    expect(state.state).toBe("missing");
    expect(state.detail).toContain("没能从 drizzle 的输出里认出");
    expect(applyChanges, "认不出就交人工，不许盲执行").not.toHaveBeenCalled();
  });
});

describe("ensureSchemaCurrent —— 三条出口", () => {
  it("指纹一致时直接 ready，**不起 drizzle**", async () => {
    const { ensureSchemaCurrent, schemaFingerprint } =
      await import("../scripts/db/db-schema-state.mjs");
    makeDb(dbFile);
    const fingerprint = schemaFingerprint(root);
    expect(fingerprint, "项目根的 schema 源必须可读").not.toBeNull();
    execFileSync(
      process.execPath,
      [
        "-e",
        `const { DatabaseSync } = require("node:sqlite");
         const db = new DatabaseSync(${JSON.stringify(dbFile)});
         db.exec("PRAGMA user_version = ${fingerprint}");
         db.close();`,
      ],
      { stdio: "pipe" },
    );

    const push = vi.fn();
    expect(ensureSchemaCurrent(root, { databaseUrl, push }).state).toBe("ready");
    expect(push, "指纹一致时不该有任何 drizzle 调用").not.toHaveBeenCalled();
  });

  it("指纹缺登记、但库其实已经一致：登记指纹并判 ready（不打扰用户）", async () => {
    const { ensureSchemaCurrent, schemaFingerprint } =
      await import("../scripts/db/db-schema-state.mjs");
    makeDb(dbFile);
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      push: pushStub({ dryOutput: NO_CHANGES_OUTPUT }),
    });
    expect(state.state).toBe("ready");
    expect(readUserVersion(dbFile)).toBe(schemaFingerprint(root));
  });

  it("安全变更（加列）自动应用，并把指纹登记上", async () => {
    const { ensureSchemaCurrent, schemaFingerprint } =
      await import("../scripts/db/db-schema-state.mjs");
    makeDb(dbFile);
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      push: pushStub({
        dryOutput: DRY_RUN_OUTPUT,
        applyChanges: () => {
          execFileSync(
            process.execPath,
            [
              "-e",
              `const { DatabaseSync } = require("node:sqlite");
               const db = new DatabaseSync(${JSON.stringify(dbFile)});
               db.exec("ALTER TABLE user ADD COLUMN color text");
               db.close();`,
            ],
            { stdio: "pipe" },
          );
        },
      }),
    });
    expect(state.state).toBe("synced");
    expect(columnsOf(dbFile, "user")).toContain("color");
    expect(readUserVersion(dbFile)).toBe(schemaFingerprint(root));
  });

  it("危险变更（删列）不自动应用：判 stale，且**库里的列还在**", async () => {
    const { ensureSchemaCurrent, schemaFingerprint } =
      await import("../scripts/db/db-schema-state.mjs");
    makeDb(dbFile, "db.exec('ALTER TABLE user ADD COLUMN color text')");
    const applyChanges = vi.fn();
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      push: pushStub({
        dryOutput: DRY_RUN_OUTPUT.replace("ADD `color` text;", "DROP COLUMN `color`;"),
        applyChanges,
      }),
    });
    expect(state.state).toBe("stale");
    expect(state.detail, "要讲清是「会丢数据」这一类").toContain("会丢数据");
    /* detail 要把「哪个表哪列会丢」完整列出（toast / 确认弹窗共用这一句）。 */
    expect(state.detail).toContain("user.color（删列，该列的数据会丢）");
    expect(applyChanges, "危险变更不许走到应用那一步").not.toHaveBeenCalled();
    /* 这条是这次改动真正要保住的东西：数据没被启动链路悄悄删掉。 */
    expect(columnsOf(dbFile, "user")).toContain("color");
    expect(readUserVersion(dbFile), "没成功就不许登记指纹").not.toBe(schemaFingerprint(root));
  });

  it("drizzle 说「已应用」但库结构没变时判 stale（不许错写指纹）", async () => {
    const { ensureSchemaCurrent } = await import("../scripts/db/db-schema-state.mjs");
    makeDb(dbFile);
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      push: pushStub({ dryOutput: DRY_RUN_OUTPUT }),
    });
    expect(state.state).toBe("stale");
    expect(state.detail).toContain("结构没有变化");
  });

  it("混合危险批次：先安全建出缺失的 scene 表，保留 task 数据，剩余重建仍判 stale", async () => {
    const { ensureSchemaCurrent } = await import("../scripts/db/db-schema-state.mjs");
    makeDb(dbFile, "db.exec(\"INSERT INTO task (id, status) VALUES ('t1', 'DONE')\")");
    const mixedOutput = `Reading config file
Warning  You are about to execute current statements:
CREATE TABLE \`scene\` (
\t\`id\` text PRIMARY KEY NOT NULL,
\t\`title\` text
);
CREATE TABLE \`__new_task\` (
\t\`id\` text PRIMARY KEY NOT NULL,
\t\`status\` text NOT NULL
);
INSERT INTO \`__new_task\`(\`id\`, \`status\`) SELECT \`id\`, \`status\` FROM \`task\`;
DROP TABLE \`task\`;
ALTER TABLE \`__new_task\` RENAME TO \`task\`;
Error: Interactive prompts require a TTY terminal.`;
    const applyChanges = vi.fn();
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      push: pushStub({ dryOutput: mixedOutput, applyChanges }),
    });
    expect(state.state).toBe("stale");
    expect(state.detail).toContain("已先应用不丢数据的建表：scene");
    expect(state.detail).toContain("task（重建表");
    expect(applyChanges, "剩余危险变更仍交人工，不跑 --force").not.toHaveBeenCalled();
    expect(countRows(dbFile, "task"), "原 task 数据与表都还在").toBe(1);
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      const names = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => String(row.name));
      expect(names).toContain("scene");
      expect(
        names.some((name) => name.startsWith("__new_")),
        "不留下重建临时表",
      ).toBe(false);
    } finally {
      db.close();
    }
  });
});

describe("ensureSchemaCurrent —— force 路径（状态栏「立即同步」）", () => {
  /**
   * force 路径的 stub：先用不带 --force 的调用拿清单（ISSUE #6156：能保数据
   * 就不清表），确认保不了数据才进 --force。`dryOutput` 默认是「保不了数据的
   * 删列」，于是照旧走 force；要判保数据路径就传 falsy-0 形态。
   */
  function forceStub(options: {
    applyChanges?: () => void;
    /** drizzle 说 No changes detected（并发的那份同步先做完了）。 */
    dryOutput?: string;
    noChanges?: boolean;
  }): (root: string, opts?: Record<string, unknown>) => PushResult {
    const dryOutput = options.dryOutput ?? RISKY_DROP_OUTPUT;
    return (_root, opts) => {
      if (options.noChanges === true) {
        return {
          converged: true,
          alreadyCurrent: true,
          invocationFailed: false,
          blockedByTty: false,
          error: null,
          firstOutput: NO_CHANGES_OUTPUT,
          finalOutput: NO_CHANGES_OUTPUT,
        };
      }
      if (opts?.force !== true) {
        return {
          converged: /No changes detected/i.test(dryOutput),
          alreadyCurrent: false,
          invocationFailed: false,
          blockedByTty: !/No changes detected/i.test(dryOutput),
          error: null,
          firstOutput: dryOutput,
          finalOutput: dryOutput,
        };
      }
      options.applyChanges?.();
      return {
        converged: true,
        alreadyCurrent: false,
        invocationFailed: false,
        blockedByTty: false,
        error: null,
        firstOutput: "[✓] Changes applied\n",
        finalOutput: NO_CHANGES_OUTPUT,
      };
    };
  }

  it("falsy-0 清表计划：跳过清表先补列，再 force 收剩余（数据不丢，#6156）", async () => {
    const { ensureSchemaCurrent, schemaFingerprint } =
      await import("../scripts/db/db-schema-state.mjs");
    makeDb(
      dbFile,
      "db.exec(\"INSERT INTO task (id, status) VALUES ('t1', 'DONE'), ('t2', 'DONE')\")",
    );
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      force: true,
      push: forceStub({
        dryOutput: PRESERVING_DRY_OUTPUT,
        applyChanges: () => {
          /* 补列由 ensureSchemaCurrent 自己做；这里只模拟 drizzle 把剩下的
           * 安全语句（建索引）应用掉。 */
          execFileSync(
            process.execPath,
            [
              "-e",
              `const { DatabaseSync } = require("node:sqlite");
               const db = new DatabaseSync(${JSON.stringify(dbFile)});
               db.exec("CREATE INDEX task_claim_order_idx ON task (status, sortOrder)");
               db.close();`,
            ],
            { stdio: "pipe" },
          );
        },
      }),
    });
    expect(state.state).toBe("synced");
    expect(columnsOf(dbFile, "task"), "补列成功").toContain("sortOrder");
    expect(countRows(dbFile, "task"), "清表被跳过，存量行不丢").toBe(2);
    expect(readUserVersion(dbFile)).toBe(schemaFingerprint(root));
  });

  it("用户确认后，含丢数据的变更也按 --force 应用并登记指纹", async () => {
    const { ensureSchemaCurrent, schemaFingerprint } =
      await import("../scripts/db/db-schema-state.mjs");
    /* 库里多出一列（schema 已删掉它 → dry-run 判 stale 的那批语句），force
     * 这一路必须真的把它删掉 —— 这是用户在弹窗里确认过的那件事。 */
    makeDb(dbFile, "db.exec('ALTER TABLE user ADD COLUMN legacy text')");
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      force: true,
      push: forceStub({
        applyChanges: () => {
          execFileSync(
            process.execPath,
            [
              "-e",
              `const { DatabaseSync } = require("node:sqlite");
               const db = new DatabaseSync(${JSON.stringify(dbFile)});
               db.exec("ALTER TABLE user DROP COLUMN legacy");
               db.close();`,
            ],
            { stdio: "pipe" },
          );
        },
      }),
    });
    expect(state.state).toBe("synced");
    expect(columnsOf(dbFile, "user")).not.toContain("legacy");
    expect(readUserVersion(dbFile)).toBe(schemaFingerprint(root));
  });

  it("库已一致（点按钮时并发的同步先做完了）→ ready，不误报失败", async () => {
    const { ensureSchemaCurrent, schemaFingerprint } =
      await import("../scripts/db/db-schema-state.mjs");
    makeDb(dbFile);
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      force: true,
      push: forceStub({ noChanges: true }),
    });
    expect(state.state).toBe("ready");
    expect(readUserVersion(dbFile)).toBe(schemaFingerprint(root));
  });

  it("报了 applied 但库结构没动、指纹也没登记 → stale（不许错写「已同步」）", async () => {
    const { ensureSchemaCurrent } = await import("../scripts/db/db-schema-state.mjs");
    makeDb(dbFile);
    const state = ensureSchemaCurrent(root, {
      databaseUrl,
      forward: collectForward().forward,
      force: true,
      push: forceStub({}),
    });
    expect(state.state).toBe("stale");
    expect(state.detail).toContain("结构没有变化");
    expect(readUserVersion(dbFile), "没成功就不许登记指纹").toBe(0);
  });
});

describe("schemaNotice —— 只在该说话时说话", () => {
  it("ready 不打印任何东西", async () => {
    const { schemaNotice } = await import("../scripts/db/db-schema-state.mjs");
    expect(schemaNotice({ state: "ready" })).toBeNull();
  });

  it("stale 要把「跑哪条命令」讲清楚（启动链路不替用户做丢数据的决定）", async () => {
    const { schemaNotice } = await import("../scripts/db/db-schema-state.mjs");
    const notice = schemaNotice({
      state: "stale",
      detail: "含「会丢数据」的语句",
    });
    expect(notice?.level).toBe("warn");
    expect(notice?.lines.join("\n")).toContain("pnpm db:push");
  });

  it("missing 要说清是「自动建表没成功」（不是「你忘了建库」）", async () => {
    const { schemaNotice } = await import("../scripts/db/db-schema-state.mjs");
    const notice = schemaNotice({ state: "missing" });
    expect(notice?.level).toBe("warn");
    const text = notice?.lines.join("\n") ?? "";
    expect(text).toContain("pnpm db:push");
    expect(text, "建表是启动链路自己试过的，别把责任推给用户").toContain("自动建表");
  });
});

describe("spawnSchemaSync —— 脚本路径必须跟 db-sync.mjs 的实际落点对齐（ISSUE #4144）", () => {
  /** #3958 把 db-sync.mjs 归进 scripts/db/ 域目录，#4111 删掉了顶层的兼容垫片；
   *  spawnSchemaSync 的查找路径没跟上时表现为「每次启动 WARN 找不到脚本、后台同步
   *  静默 no-op」。这两条用例在临时工作区里钉住解析行为，不依赖本检出的真实落点。 */
  /** Windows 上 spawnSchemaSync 起的子进程以 tmpSpawn 为 cwd，进程退出前目录句柄
   *  未释放，紧跟的 rmSync 会撞 EPERM —— 有界重试（每 150ms 一试，最多 10 次），
   *  仍失败只留给临时目录（os.tmpdir() 下，不影响仓库）。 */
  const rmTempWithRetry = (dir: string): void => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        return;
      } catch {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
      }
    }
  };

  it("域目录形态（scripts/db/db-sync.mjs）找得到并起得起来", async () => {
    const tmpSpawn = fs.mkdtempSync(path.join(os.tmpdir(), "schema-spawn-"));
    try {
      fs.mkdirSync(path.join(tmpSpawn, "scripts", "db"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpSpawn, "scripts", "db", "db-sync.mjs"),
        "process.exit(0);\n",
        "utf8",
      );
      const { spawnSchemaSync } = await import("../scripts/db/db-schema-state.mjs");
      const result = spawnSchemaSync(tmpSpawn);
      expect(result.started, `应在 scripts/db/ 找到脚本：${JSON.stringify(result)}`).toBe(true);
    } finally {
      rmTempWithRetry(tmpSpawn);
    }
  });

  it("没有脚本时如实返回 started:false（生产产物不含 db-sync 的那一档）", async () => {
    const tmpSpawn = fs.mkdtempSync(path.join(os.tmpdir(), "schema-spawn-"));
    try {
      const { spawnSchemaSync } = await import("../scripts/db/db-schema-state.mjs");
      const result = spawnSchemaSync(tmpSpawn);
      expect(result.started).toBe(false);
      /* 判别联合先收窄：只有 started=false 那一支带 reason（ISSUE #4283 的类型面）。 */
      if (result.started) {
        throw new Error("不应起成功：该临时根里没有 db-sync.mjs");
      }
      expect(result.reason).toContain("db-sync.mjs");
    } finally {
      rmTempWithRetry(tmpSpawn);
    }
  });
});
