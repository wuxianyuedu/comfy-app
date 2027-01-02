/**
 * 恢复**只成了一半**那一档（库已换好、同套的本机应用数据没换成）的判据。
 *
 * 现场：应用数据备份目录被清空 / 缺文件 / 内容被改。那条路原先只折成
 * `appDataNote` 一行、启动日志写一句就没了，设置页看不到 —— 结论仍是
 * `status: "restored"`。现在必须落成 `failed` + `databaseRestored`（不冒充成功、
 * 标记保留待下次启动重试），且三个出口都说得出来：返回值、启动链的告警句、
 * 落盘的 `last-restore.json`（设置页读它）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyPendingRestoreAtBoot,
  createBackup,
  requestRestore,
  restoreNotice,
} from "../scripts/db/db-backup-core.mjs";

let root: string;
let databaseUrl: string;

/** 造一份有数据的真库（与 db-backup.test.ts 同款）。 */
function seedDb(rows: Array<string>): void {
  const db = new DatabaseSync(path.join(root, "db.sqlite"));
  try {
    db.exec("CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, v TEXT)");
    db.exec("DELETE FROM t");
    for (const v of rows) {
      db.exec(`INSERT INTO t (v) VALUES ('${v}')`);
    }
  } finally {
    db.close();
  }
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "db-backup-partial-"));
  databaseUrl = `file:${path.join(root, "db.sqlite")}`;
  fs.mkdirSync(path.join(root, "data"), { recursive: true });
  fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"theme":"light"}');
  /* 第二份（非设置文件）：恢复时它走普通复制路径 —— mock 就拦在它身上。 */
  fs.writeFileSync(path.join(root, "data", "llm-secret.key"), "secret-bytes");
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("partial：库换了、应用数据没换", () => {
  it("启动链的告警句第一句就说出「库换了、应用数据没恢复」，并点出退路目录", () => {
    seedDb(["老数据"]);
    const made = createBackup(root, { databaseUrl });
    if (!made.ok) {
      throw new Error("备份失败");
    }
    const appDirName = made.appData?.ok === true ? made.appData.name : "";
    expect(appDirName).not.toBe("");
    expect(requestRestore(root, made.name).ok).toBe(true);

    /* 让换库之后那次复制失败：只拦应用数据套里的那一份。 */
    const original = fs.copyFileSync;
    const spam = vi.spyOn(fs, "copyFileSync").mockImplementation((src, dest, mode) => {
      if (String(src).includes(appDirName)) {
        const error = new Error("EACCES: 拒绝访问");
        (error as NodeJS.ErrnoException).code = "EACCES";
        throw error;
      }
      original(src, dest, mode);
    });
    const lines: Array<string> = [];
    const result = applyPendingRestoreAtBoot(root, { write: (l) => lines.push(l) });
    spam.mockRestore();

    expect(result.status).toBe("failed");
    if (result.status !== "failed") {
      return;
    }
    expect(result.databaseRestored).toBe(true);
    const text = lines.join("\n");
    expect(text).toContain("数据库已换好");
    expect(text).toContain("本机应用数据没能恢复");
    expect(text).toContain("app-data-pre-restore-");
  });

  it("库换了但应用数据没换时，启动句与落盘读数都说清「只有数据库恢复了」", () => {
    const notice = restoreNotice({
      status: "failed",
      from: "db-backup-a.sqlite",
      reason:
        "本机应用数据没能恢复：这份本机应用数据备份校验失败：缺少文件：llm-secret.key" +
        "（恢复前的 data/ 已存进 app-data-pre-restore-20270101-120000；标记保留，下次启动重试）",
      databaseRestored: true,
    });
    expect(notice?.level).toBe("warn");
    const text = notice?.lines.join("\n") ?? "";
    expect(notice?.lines[0]).toContain("数据库已换好");
    expect(text).toContain("缺少文件：llm-secret.key");
    expect(text).toContain("app-data-pre-restore-20270101-120000");
    expect(text).toContain("db-backup-a.sqlite");
  });

  it("成功那一档不许混进「应用数据没恢复」这类告警句", () => {
    const restored = restoreNotice({
      status: "restored",
      from: "db-backup-a.sqlite",
      safetyBackup: "db-backup-b.sqlite",
    });
    expect(restored?.lines.join("")).not.toContain("没有恢复");
  });
});
