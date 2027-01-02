/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
/**
 * `setting.backupList` / `backupCreate` / `backupRestore` / `backupImportFromDir` 的契约（D6 / ISSUE #1611 / #3732）。都不是「调了函数就完事」：
 * ① `backupCreate` 失败**返回 `{ ok: false, reason }` 而不抛**（磁盘满/库被独占是可预期一档，界面要能看见为什么没成）；② `backupRestore` **只写待恢复标记、绝不就地换文件**（多进程持库，就地覆盖不可逆；同时断言库文件一字节没动）；
 * ③ 备份名是请求方给的字符串，必须过「本目录认得出的备份名」闸，否则恢复＝任意文件覆盖库；走真实现且 `process.cwd()` 指到临时目录（错法都在「真动了哪个文件」上）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* 这两个替身与 `setting.test.ts` 同口径（该文件头解释了为什么必须：tRPC 的
 * context 构造会连带加载 better-auth，而它的 env 校验要求一份 `.env`）。
 * 本文件要验的是备份那三条 procedure，与认证 / 数据库无关。 */
vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);

import { createCallerFactory } from "~/server/api/trpc";
import { settingRouter } from "~/server/api/routers/setting";
import { makeCtx } from "../../../../tests/helpers/trpc";
import { BACKUP_DIR } from "../../../../scripts/db/db-backup-core.mjs";

const createCaller = createCallerFactory(settingRouter);

let root: string;
let realCwd: string;

/** 造一份有数据的真库（`db.sqlite` 落在「应用根」那一层）。 */
function seedDb(): void {
  const db = new DatabaseSync(path.join(root, "db.sqlite"));
  try {
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
    db.exec("INSERT INTO t (v) VALUES ('seed')");
  } finally {
    db.close();
  }
}

beforeEach(() => {
  realCwd = process.cwd();
  root = fs.mkdtempSync(path.join(os.tmpdir(), "setting-backup-"));
  /* 产品代码一律按 `process.cwd()` 解析应用根（`backupDir` / `resolveSqlitePath`），
   * 所以这里把 cwd 指到临时目录 —— 不碰仓库的真实 `db.sqlite` 与 `data/`。 */
  process.chdir(root);
  seedDb();
});

afterEach(() => {
  process.chdir(realCwd);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("setting.backupCreate", () => {
  it("成功时回 ok + 名字，且清单里立刻看得到", async () => {
    const caller = createCaller(makeCtx());
    const result = await caller.backupCreate();
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.name).toMatch(/^db-backup-\d{8}-\d{6}(?:-\d+)?\.sqlite$/);

    const listed = await caller.backupList();
    expect(listed.backups.map((b) => b.name)).toContain(result.name);
  });

  it("数据库不存在时**返回失败原因**，不抛", async () => {
    fs.rmSync(path.join(root, "db.sqlite"));
    const caller = createCaller(makeCtx());
    const result = await caller.backupCreate();
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.reason).toContain("不存在");
  });
});

describe("setting.backupList", () => {
  it("没有备份时回空清单、也没有待恢复标记（不是报错）", async () => {
    const caller = createCaller(makeCtx());
    const listed = await caller.backupList();
    expect(listed.backups).toEqual([]);
    expect(listed.pending).toBeNull();
    /* 上一次恢复的读数：没恢复过就是 null（设置页据此不弹那条告警）。 */
    expect(listed.lastRestore).toBeNull();
  });

  it("同秒多份备份按快照键精确下发配对，不按时刻子串误标", async () => {
    const dir = path.join(root, BACKUP_DIR);
    fs.mkdirSync(dir, { recursive: true });
    for (const suffix of ["", "-2"]) {
      const seeded = new DatabaseSync(path.join(dir, `db-backup-20261113-010000${suffix}.sqlite`));
      try {
        seeded.exec("CREATE TABLE t (id INTEGER PRIMARY KEY)");
      } finally {
        seeded.close();
      }
      const appDir = path.join(dir, `app-data-backup-20261113-010000${suffix}`);
      fs.mkdirSync(appDir, { recursive: true });
      fs.writeFileSync(path.join(appDir, "marker.txt"), suffix);
    }
    /* 再放一套只有 base 名字前缀匹配、但没有对应 -2 目录的干扰项 */
    const caller = createCaller(makeCtx());
    const listed = await caller.backupList();
    const byName = new Map(listed.backups.map((b) => [b.name, b]));
    expect(byName.get("db-backup-20261113-010000-2.sqlite")).toMatchObject({
      hasAppData: true,
      pairedAppDataDir: "app-data-backup-20261113-010000-2",
    });
    expect(byName.get("db-backup-20261113-010000.sqlite")).toMatchObject({
      hasAppData: true,
      pairedAppDataDir: "app-data-backup-20261113-010000",
    });
  });

  it("把启动失败结果与损坏标记带回界面，且支持取消登记", async () => {
    const caller = createCaller(makeCtx());
    const dir = path.join(root, BACKUP_DIR);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "restore-result.json"),
      JSON.stringify({
        at: new Date().toISOString(),
        status: "failed",
        from: "db-backup-20261113-010000.sqlite",
        reason: "待恢复的那份备份读不通",
      }),
    );
    fs.writeFileSync(path.join(dir, "restore-request.json"), "{not json");

    const listed = await caller.backupList();
    expect(listed.pending).toBeNull();
    expect(listed.pendingMarkerError).toContain("不是合法 JSON");
    expect(listed.lastRestoreResult).toMatchObject({
      status: "failed",
      reason: "待恢复的那份备份读不通",
    });

    expect((await caller.backupCancelRestore()).ok).toBe(true);
    const after = await caller.backupList();
    expect(after.pendingMarkerError).toBeNull();
    expect(after.pending).toBeNull();
  });
});

describe("setting.backupRestore", () => {
  it("只写标记：库文件一个字节都没动", async () => {
    const caller = createCaller(makeCtx());
    const made = await caller.backupCreate();
    /* 断言而不是抛：本文件被 `src/server/api/routers/**` 那条 lint 规则扫到，
     * 裸 `throw new Error` 会被判成「router 里抛裸 Error」（§11.2.1 第七条）。
     * 这里本来也不是在测失败路径。 */
    expect(made.ok, JSON.stringify(made)).toBe(true);
    if (!made.ok) {
      return;
    }
    const before = fs.readFileSync(path.join(root, "db.sqlite"));

    const result = await caller.backupRestore({ name: made.name });
    expect(result.ok).toBe(true);

    // ① 标记写下了
    const listed = await caller.backupList();
    expect(listed.pending?.file).toBe(made.name);
    // ② 库文件**没动**（换文件在下次启动，不是在这一刻）
    expect(fs.readFileSync(path.join(root, "db.sqlite")).equals(before)).toBe(true);
  });

  it("拒绝任意路径 / 穿越 / 不存在的名字（恢复不是「用任意文件覆盖数据库」）", async () => {
    const caller = createCaller(makeCtx());
    await caller.backupCreate();
    for (const bad of [
      "../../../etc/passwd",
      "db.sqlite",
      "not-a-backup.sqlite",
      "db-backup-19990101-000000.sqlite",
    ]) {
      const result = await caller.backupRestore({ name: bad });
      expect(result.ok, `${bad} 不该被接受`).toBe(false);
    }
    // 一次都不该留下标记
    const listed = await caller.backupList();
    expect(listed.pending).toBeNull();
  });
});

describe("setting.backupImportFromDir", () => {
  it("从指定目录导入：认得出的件进清单，恢复那一步复用同一份清单", async () => {
    const caller = createCaller(makeCtx());
    /* 来源目录里摆一份「别的机器的备份」：一份真库快照 + 一套应用数据目录 */
    const from = path.join(root, "from-other-machine");
    fs.mkdirSync(path.join(from, "app-data-backup-20261113-000000"), { recursive: true });
    fs.writeFileSync(path.join(from, "app-data-backup-20261113-000000", "app-settings.json"), "{}");
    const seeded = new DatabaseSync(path.join(from, "db-backup-20261113-000000.sqlite"));
    try {
      seeded.exec("CREATE TABLE t (id INTEGER PRIMARY KEY)");
    } finally {
      seeded.close();
    }

    const result = await caller.backupImportFromDir({ dir: from });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.imported).toContain("db-backup-20261113-000000.sqlite");
    expect(result.imported).toContain("app-data-backup-20261113-000000");

    const listed = await caller.backupList();
    expect(listed.backups.map((b) => b.name)).toContain("db-backup-20261113-000000.sqlite");
    expect(listed.appDataBackups.map((s) => s.name)).toContain("app-data-backup-20261113-000000");
  });

  it("读不到的目录：返回失败原因，不抛", async () => {
    const caller = createCaller(makeCtx());
    const result = await caller.backupImportFromDir({ dir: path.join(root, "no-such-dir") });
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.reason).toContain("读不到");
  });
});

describe("落点", () => {
  it("备份落在 <应用根>/data/backups/，不在项目根旁边", async () => {
    const caller = createCaller(makeCtx());
    const made = await caller.backupCreate();
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    expect(fs.existsSync(path.join(root, BACKUP_DIR, made.name))).toBe(true);
    expect(fs.existsSync(path.join(root, made.name))).toBe(false);
  });
});

describe("setting.backupArtifactsCheck", () => {
  it("主动体检返回读数并写入最近一次结果", async () => {
    const caller = createCaller(makeCtx());
    const result = await caller.backupArtifactsCheck();
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.status).toBe("ok");
    expect(result.total).toBe(0);

    const listed = await caller.backupList();
    expect(listed.lastArtifactsCheck?.status).toBe("ok");
  });
});
