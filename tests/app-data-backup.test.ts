/**
 * `scripts/db/app-data-backup.mjs`（本机应用数据的备份 / 恢复 / 导入，ISSUE #3732）的判据。
 * 全部对着「真动了哪个文件」：备份把 `data/` 顶层文件拷进
 * `data/backups/app-data-backup-<时刻>/`（机器本地文件 `data/storage.json` 不进清单，
 * 恢复也跳过它、`app-settings.json` 的机器本地键取目标机当前值）；恢复把它们拷回 `data/` 且先存退路；
 * 导入从指定目录认 `db-backup-*.sqlite` 与 `app-data-backup-` 目录，坏的跳过、
 * 同名不覆盖。`process.cwd()` 指到临时目录（与 setting-backup.test.ts 同一口径）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  MACHINE_LOCAL_APP_DATA_FILES,
  MACHINE_LOCAL_SETTING_KEYS,
  createAppDataBackup,
  importBackupFromDir,
  listAppDataBackups,
  listAppDataFiles,
  pruneAppDataBackups,
  restoreAppDataBackup,
} from "../scripts/db/app-data-backup.mjs";
import { readAppDataEntries, verifyAppDataBackupDir } from "../scripts/db/app-data-entries.mjs";
import { DEFAULTS } from "~/lib/app-settings/index";
import { verifyBackupFile } from "../scripts/db/db-backup-core.mjs";

let root: string;
let realCwd: string;

/** 失败结果 → 原因文本；成功时给一句空串（断言永远无条件跑，不看分支）。 */
function reasonOf(result: { ok: boolean; reason?: string }): string {
  return result.ok ? "" : (result.reason ?? "");
}

/** 把 `createAppDataBackup` 的产物变成快照清单里 `appData` 那一段的形状。
 *  （`verifyAppDataBackupDir` 认的是清单段，不是裸的 entries 数组。） */
function expectationOf(made: {
  bytes: number;
  entries: Array<{ bytes: number; name: string; sha256: string }>;
  files: number;
  name: string;
}) {
  return { dir: made.name, files: made.files, bytes: made.bytes, entries: made.entries };
}

/** data/ 里放两份应用数据文件（模拟真实内容）。 */
function seedAppData(): void {
  fs.mkdirSync(path.join(root, "data"), { recursive: true });
  fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"theme":"light"}');
  fs.writeFileSync(path.join(root, "data", "llm-secret.key"), "secret-bytes");
}

/** 造一份有数据的真库（与 setting-backup.test.ts 同款）。 */
function seedDb(): void {
  const db = new DatabaseSync(path.join(root, "db.sqlite"));
  try {
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
    db.exec("INSERT INTO t (v) VALUES ('seed')");
  } finally {
    db.close();
  }
}

beforeEach(() => {
  realCwd = process.cwd();
  root = fs.mkdtempSync(path.join(os.tmpdir(), "app-data-backup-"));
  process.chdir(root);
  seedAppData();
  seedDb();
});

afterEach(() => {
  process.chdir(realCwd);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("listAppDataFiles", () => {
  it("列出 data/ 顶层文件；backups/ 与子目录不在清单里", () => {
    fs.mkdirSync(path.join(root, "data", "backups"), { recursive: true });
    fs.writeFileSync(path.join(root, "data", "backups", "db-backup-1.sqlite"), "x");
    fs.mkdirSync(path.join(root, "data", "sub"), { recursive: true });
    fs.writeFileSync(path.join(root, "data", "sub", "nested.txt"), "x");

    const files = listAppDataFiles(root).map((f) => f.name);
    expect(files).toContain("app-settings.json");
    expect(files).toContain("llm-secret.key");
    expect(files).not.toContain("db-backup-1.sqlite");
    expect(files).not.toContain("nested.txt");
  });

  it("机器本地的存储根配置 data/storage.json 不进清单（备份不收它）", () => {
    fs.writeFileSync(
      path.join(root, "data", "storage.json"),
      JSON.stringify({ root: "D:/old-machine-generated" }),
    );

    const names = listAppDataFiles(root).map((f) => f.name);
    expect(names).not.toContain("storage.json");
    expect(names).toContain("app-settings.json");
    expect(MACHINE_LOCAL_APP_DATA_FILES).toContain("storage.json");
  });

  it("data/ 不存在时给空清单（全新安装的合法状态）", () => {
    fs.rmSync(path.join(root, "data"), { recursive: true, force: true });
    expect(listAppDataFiles(root)).toEqual([]);
  });
});

describe("createAppDataBackup", () => {
  it("把 data/ 顶层文件拷进 app-data-backup-<时刻>/，与数据库快照同在 backups/", () => {
    const result = createAppDataBackup(root);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.name).toMatch(/^app-data-backup-\d{8}-\d{6}(?:-\d+)?$/);
    const dir = path.join(root, "data", "backups", result.name);
    expect(fs.readFileSync(path.join(dir, "app-settings.json"), "utf8")).toBe('{"theme":"light"}');
    expect(fs.readFileSync(path.join(dir, "llm-secret.key"), "utf8")).toBe("secret-bytes");
  });

  it("data/ 里没有文件时返回 nothing（不是失败）", () => {
    fs.rmSync(path.join(root, "data"), { recursive: true, force: true });
    const result = createAppDataBackup(root);
    expect(result.ok, JSON.stringify(result)).toBe(false);
    if (result.ok) {
      return;
    }
    expect("nothing" in result && result.nothing).toBe(true);
  });

  it("按保留套数轮转：第 4 套出现后最老的一套被删", () => {
    for (let i = 0; i < 4; i += 1) {
      fs.writeFileSync(path.join(root, "data", "app-settings.json"), `{"n":${String(i)}}`);
      const result = createAppDataBackup(root, { now: new Date(Date.now() + i * 60_000) });
      expect(result.ok).toBe(true);
    }
    expect(listAppDataBackups(root)).toHaveLength(3);
  });
});

describe("listAppDataBackups / pruneAppDataBackups", () => {
  it("清单新→旧；轮转删掉超出保留套数的最老一套", () => {
    for (let i = 0; i < 3; i += 1) {
      createAppDataBackup(root, { now: new Date(Date.now() + i * 60_000) });
    }
    const sets = listAppDataBackups(root);
    expect(sets).toHaveLength(3);
    expect(sets[0]!.name >= sets[1]!.name).toBe(true);

    /* 轮转：删掉最老的一套，保留最近 2 套 */
    const removed = pruneAppDataBackups(root, 2);
    expect(removed).toEqual([sets[2]!.name]);
    expect(listAppDataBackups(root)).toHaveLength(2);
  });
});

describe("restoreAppDataBackup", () => {
  it("把备份套里的文件拷回 data/，并先把当前 data/ 存进退路目录", () => {
    const made = createAppDataBackup(root, {});
    expect(made.ok).toBe(true);

    /* 改动当前 data/，再从备份恢复 */
    fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"theme":"dark"}');
    const result = restoreAppDataBackup(root, "app-data-backup-19700101-000000");
    /* 名字不在清单里 ⇒ 拒绝（fail-closed） */
    expect(result.ok).toBe(false);

    const sets = listAppDataBackups(root);
    const result2 = restoreAppDataBackup(root, sets[0]!.name, {});
    expect(result2.ok).toBe(true);
    expect(fs.readFileSync(path.join(root, "data", "app-settings.json"), "utf8")).toBe(
      '{"theme":"light"}',
    );
    /* 退路目录在 backups/ 里，当前那份没丢 */
    const safetyDirs = fs
      .readdirSync(path.join(root, "data", "backups"))
      .filter((name) => name.startsWith("app-data-pre-restore-"));
    expect(safetyDirs.length).toBeGreaterThan(0);
  });

  it("老备份套里躺着 storage.json 时恢复跳过它：目标机自己的存储根配置不动", () => {
    /* 模拟一份「老版本备份」：套里带着备份那台机器的 storage.json */
    const setName = "app-data-backup-20260101-010101";
    const setDir = path.join(root, "data", "backups", setName);
    fs.mkdirSync(setDir, { recursive: true });
    fs.writeFileSync(
      path.join(setDir, "storage.json"),
      JSON.stringify({ root: "E:/another-machine/generated" }),
    );
    fs.writeFileSync(path.join(setDir, "app-settings.json"), '{"theme":"light"}');

    /* 目标机自己的存储根配置 */
    const targetConfig = JSON.stringify({ root: "shared/primary", previousRoots: ["old-root"] });
    fs.writeFileSync(path.join(root, "data", "storage.json"), targetConfig);

    const result = restoreAppDataBackup(root, setName, {});
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.skipped).toEqual(["storage.json"]);
    expect(result.files).toBe(1);
    /* 目标机的存储根配置逐字节没变 */
    expect(fs.readFileSync(path.join(root, "data", "storage.json"), "utf8")).toBe(targetConfig);
    expect(fs.readFileSync(path.join(root, "data", "app-settings.json"), "utf8")).toBe(
      '{"theme":"light"}',
    );
  });

  it("恢复不把 app-settings 里的本机安装路径换成备份那台机器的值", () => {
    const setName = "app-data-backup-20260202-020202";
    const setDir = path.join(root, "data", "backups", setName);
    fs.mkdirSync(setDir, { recursive: true });
    fs.writeFileSync(
      path.join(setDir, "app-settings.json"),
      JSON.stringify({
        theme: "light",
        comfyuiPath: "D:/old-machine/ComfyUI",
        comfyCliPython: "D:/old-machine/python.exe",
        blenderPath: "D:/old-machine/blender.exe",
      }),
    );

    /* 目标机当前设置：本机安装路径是另一套 */
    fs.writeFileSync(
      path.join(root, "data", "app-settings.json"),
      JSON.stringify({
        comfyuiPath: "/opt/this-machine/ComfyUI",
        blenderPath: "/opt/this-machine/blender",
      }),
    );

    const result = restoreAppDataBackup(root, setName, {});
    expect(result.ok, JSON.stringify(result)).toBe(true);
    /* 非机器本地键随备份回来；机器本地键取目标机当前值，目标机没有的那一格不抄备份路径 */
    expect(
      JSON.parse(fs.readFileSync(path.join(root, "data", "app-settings.json"), "utf8")),
    ).toEqual({
      theme: "light",
      comfyuiPath: "/opt/this-machine/ComfyUI",
      blenderPath: "/opt/this-machine/blender",
    });
  });

  it("机器本地键名单与 AppSettings 默认值同名（两边漂了要在这里红）", () => {
    for (const key of MACHINE_LOCAL_SETTING_KEYS) {
      expect(Object.keys(DEFAULTS)).toContain(key);
    }
  });

  it("名字不是备份套 / 目录不存在 ⇒ 拒绝", () => {
    expect(restoreAppDataBackup(root, "not-a-set").ok).toBe(false);
    expect(restoreAppDataBackup(root, "app-data-backup-19700101-000000").ok).toBe(false);
  });

  it("成功时返回真实拷回的文件数，而不是恒 0", () => {
    const made = createAppDataBackup(root, {});
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    const result = restoreAppDataBackup(root, made.name);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.files).toBe(2);
  });

  it("备份目录被清空 ⇒ 拒绝，data/ 一个文件都不动", () => {
    const made = createAppDataBackup(root, {});
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    const dir = path.join(root, "data", "backups", made.name);
    for (const name of fs.readdirSync(dir)) {
      fs.rmSync(path.join(dir, name));
    }
    fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"v":999}');

    const result = restoreAppDataBackup(root, made.name, { expected: expectationOf(made) });
    expect(result.ok, JSON.stringify(result)).toBe(false);
    expect(reasonOf(result)).toContain("校验失败");
    expect(reasonOf(result)).toContain("一个文件都没有");
    expect(fs.readFileSync(path.join(root, "data", "app-settings.json"), "utf8")).toBe('{"v":999}');
  });

  it("缺一份文件 / 文件数不符 ⇒ 拒绝", () => {
    const made = createAppDataBackup(root, {});
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    fs.rmSync(path.join(root, "data", "backups", made.name, "llm-secret.key"));
    const result = restoreAppDataBackup(root, made.name, { expected: expectationOf(made) });
    expect(result.ok, JSON.stringify(result)).toBe(false);
    expect(reasonOf(result)).toContain("缺少文件：llm-secret.key");
  });

  it("同大小内容被篡改（哈希不符）⇒ 拒绝", () => {
    const made = createAppDataBackup(root, {});
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    const tampered = path.join(root, "data", "backups", made.name, "llm-secret.key");
    const before = fs.readFileSync(tampered, "utf8");
    /* 等长改内容：只判大小的话这一档会被放过 */
    fs.writeFileSync(tampered, "X".repeat(before.length));
    expect(fs.statSync(tampered).size).toBe(before.length);

    const result = restoreAppDataBackup(root, made.name, { expected: expectationOf(made) });
    expect(result.ok, JSON.stringify(result)).toBe(false);
    expect(reasonOf(result)).toContain("内容哈希不符：llm-secret.key");
  });

  it("目录里多出一份清单外的文件 ⇒ 拒绝", () => {
    const made = createAppDataBackup(root, {});
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    fs.writeFileSync(path.join(root, "data", "backups", made.name, "extra.txt"), "x");
    const result = restoreAppDataBackup(root, made.name, { expected: expectationOf(made) });
    expect(result.ok, JSON.stringify(result)).toBe(false);
    expect(reasonOf(result)).toContain("多出文件：extra.txt");
  });

  it("复制中途失败：data/ 回滚到恢复前，退路目录名如实返回（不丢退路位置）", async () => {
    const made = createAppDataBackup(root, {});
    expect(made.ok).toBe(true);
    if (!made.ok) {
      return;
    }
    fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"v":999}');

    /* 让复制「第一份」就失败：只拦应用数据套里那份，其余 copyFileSync 照常。 */
    const { vi } = await import("vitest");
    const original = fs.copyFileSync;
    const spam = vi.spyOn(fs, "copyFileSync").mockImplementation((src, dest, mode) => {
      if (String(src).includes(made.name)) {
        const error = new Error("EACCES: 拒绝访问");
        (error as NodeJS.ErrnoException).code = "EACCES";
        throw error;
      }
      original(src, dest, mode);
    });
    const result = restoreAppDataBackup(root, made.name, { expected: expectationOf(made) });
    spam.mockRestore();

    expect(result.ok, JSON.stringify(result)).toBe(false);
    /* 退路目录名留在读数里：不然人不知道去哪儿取回旧数据 */
    expect(result.safety).not.toBeNull();
    expect(result.safety ?? "").toContain("app-data-pre-restore-");
    expect(fs.existsSync(path.join(root, "data", "backups", result.safety ?? ""))).toBe(true);
    /* data/ 回到恢复前的样子（没被备份里那份覆盖） */
    expect(fs.readFileSync(path.join(root, "data", "app-settings.json"), "utf8")).toBe('{"v":999}');
  });
});

describe("readAppDataEntries / verifyAppDataBackupDir", () => {
  it("清单只收顶层普通文件，按名字排序，含字节与 sha256", () => {
    const dir = path.join(root, "data", "backups", "app-data-backup-20270101-120000");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "b.txt"), "bb");
    fs.writeFileSync(path.join(dir, "a.txt"), "a");
    const read = readAppDataEntries(dir);
    expect(read.ok, JSON.stringify(read)).toBe(true);
    if (!read.ok) {
      return;
    }
    expect(read.entries.map((entry) => entry.name)).toEqual(["a.txt", "b.txt"]);
    expect(read.entries[0]?.bytes).toBe(1);
    expect(read.entries[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("目录里有子目录 / 符号链接等非普通文件项 ⇒ 判失败", () => {
    const dir = path.join(root, "data", "backups", "app-data-backup-20270101-120000");
    fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
    const read = readAppDataEntries(dir);
    expect(read.ok, JSON.stringify(read)).toBe(false);
    expect(reasonOf(read)).toContain("非普通文件项");
  });

  it("旧清单没有逐文件 entries 时退化成「数量 + 总大小」判据", () => {
    const dir = path.join(root, "data", "backups", "app-data-backup-20270101-120000");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "a.txt"), "abc");
    expect(verifyAppDataBackupDir(dir, { files: 1, bytes: 3 }).ok).toBe(true);
    const mismatch = verifyAppDataBackupDir(dir, { files: 2, bytes: 3 });
    expect(mismatch.ok).toBe(false);
    expect(reasonOf(mismatch)).toContain("文件数不符");
    const sizeMismatch = verifyAppDataBackupDir(dir, { files: 1, bytes: 99 });
    expect(sizeMismatch.ok).toBe(false);
    expect(reasonOf(sizeMismatch)).toContain("总大小不符");
  });
});

describe("importBackupFromDir", () => {
  it("从指定目录导入 db 快照（过 integrity_check）与 app-data 备份套", () => {
    /* 先在「来源目录」里摆一份别的机器的备份 */
    const from = path.join(root, "from-machine");
    fs.mkdirSync(path.join(from, "app-data-backup-20261113-000000"), { recursive: true });
    fs.writeFileSync(path.join(from, "app-data-backup-20261113-000000", "app-settings.json"), "{}");
    const db = new DatabaseSync(path.join(from, "db-backup-20261113-000000.sqlite"));
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY)");
    db.close();

    const result = importBackupFromDir(root, from, { verify: verifyBackupFile });
    expect(result.ok).toBe(true);
    expect(result.imported).toContain("db-backup-20261113-000000.sqlite");
    expect(result.imported).toContain("app-data-backup-20261113-000000");
    /* 导入的件进了 data/backups/ */
    expect(
      fs.existsSync(path.join(root, "data", "backups", "db-backup-20261113-000000.sqlite")),
    ).toBe(true);
  });

  it("坏的 sqlite（读不通）跳过并记原因；同名不覆盖", () => {
    const from = path.join(root, "from-2");
    fs.mkdirSync(from, { recursive: true });
    fs.writeFileSync(path.join(from, "db-backup-20261113-000000.sqlite"), "not a sqlite");
    fs.mkdirSync(path.join(root, "data", "backups", "app-data-backup-20261113-000000"), {
      recursive: true,
    });

    const result = importBackupFromDir(root, from, { verify: verifyBackupFile });
    expect(result.ok).toBe(true);
    expect(result.imported).toEqual([]);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]).toContain("file is not a database");
  });

  it("目录里没有认得出的备份件 ⇒ 失败并说明", () => {
    const empty = path.join(root, "empty-dir");
    fs.mkdirSync(empty, { recursive: true });
    const result = importBackupFromDir(root, empty, { verify: verifyBackupFile });
    expect(result.ok, JSON.stringify(result)).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.reason).toContain("没有认得出的备份件");
  });

  it("读不到的目录 ⇒ 失败并说明", () => {
    const result = importBackupFromDir(root, path.join(root, "no-such-dir"), {
      verify: verifyBackupFile,
    });
    expect(result.ok, JSON.stringify(result)).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.reason).toContain("读不到这个目录");
  });

  it("非 db-backup-*.sqlite 命名的 .sqlite 文件不导入", () => {
    const from = path.join(root, "from-dir");
    fs.mkdirSync(from, { recursive: true });
    fs.writeFileSync(path.join(from, "foo.sqlite"), "not-even-sqlite");
    const result = importBackupFromDir(root, from, { verify: verifyBackupFile });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(result.imported).toEqual([]);
    expect(
      result.skipped.some((s) => s.includes("foo.sqlite") && s.includes("不是认得出的备份名")),
    ).toBe(true);
    expect(fs.existsSync(path.join(root, "data", "backups", "foo.sqlite"))).toBe(false);
  });
});

describe("归档前 JSON 可读性校验", () => {
  it("坏的 JSON 文件仍被归档，但在结果里给出可读告警而不是静默通过", () => {
    fs.writeFileSync(path.join(root, "data", "app-settings.json"), "{broken");
    const result = createAppDataBackup(root);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.warnings.length).toBe(1);
    expect(result.warnings[0]).toContain("app-settings.json 不是合法 JSON");
  });

  it("全部 JSON 合法时告警为空", () => {
    const result = createAppDataBackup(root);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.warnings).toEqual([]);
  });
});
