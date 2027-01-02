import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { listBackups } from "../scripts/db/db-backup-core.mjs";

let root: string;

function makeDb(dir: string): string {
  const dbPath = path.join(dir, "db.sqlite");
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, v TEXT)");
  db.exec("INSERT INTO t (v) VALUES ('ok')");
  db.close();
  return dbPath;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function runBackupOnce(
  cwd: string,
): Promise<{ code: number | null; stderr: string; stdout: string }> {
  const scriptPath = pathToFileURL(path.join(cwd, "scripts/db/db-backup-core.mjs")).href;
  const script = `
    import { createBackup } from ${JSON.stringify(scriptPath)};
    const res = createBackup(process.cwd(), { includeCas: false, now: new Date("2026-01-01T00:00:00Z") });
    console.log(JSON.stringify(res));
  `;
  return await new Promise((resolve) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
      cwd: root,
      env: { ...process.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("close", (code) => {
      resolve({ code, stderr, stdout });
    });
  });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "db-backup-concurrency-"));
  fs.mkdirSync(path.join(root, "data"), { recursive: true });
  makeDb(root);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("createBackup 并发互斥", () => {
  it("同刻并发备份不会互相覆盖或删掉已发布快照", async () => {
    const [a, b] = await Promise.all([runBackupOnce(process.cwd()), runBackupOnce(process.cwd())]);
    const parse = (out: string): { name?: string; ok: boolean; reason?: string } => {
      const line = out.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? "{}";
      const raw: unknown = JSON.parse(line);
      if (!isRecord(raw)) {
        return { ok: false, reason: "bad json" };
      }
      const name = typeof raw["name"] === "string" ? raw["name"] : undefined;
      const reason = typeof raw["reason"] === "string" ? raw["reason"] : undefined;
      return {
        ok: raw["ok"] === true,
        ...(name === undefined ? {} : { name }),
        ...(reason === undefined ? {} : { reason }),
      };
    };
    const ra = parse(a.stdout);
    const rb = parse(b.stdout);

    // 至少一个成功；另一个要么成功（不同名）要么给出明确失败原因（拿不到锁/目标已存在）
    const oks = [ra, rb].filter((r) => r.ok);
    const fails = [ra, rb].filter((r) => !r.ok);
    expect(
      oks.length,
      JSON.stringify({ ra, rb, aerr: a.stderr, berr: b.stderr }),
    ).toBeGreaterThanOrEqual(1);
    for (const f of fails) {
      expect(String(f.reason ?? "")).toMatch(/备份|锁|存在|并发/);
    }

    // 已发布的备份文件都必须真实存在且可列出（不能出现清单悬空/被删）
    const listed = listBackups(root);
    expect(listed.length).toBe(oks.length);
    for (const item of listed) {
      expect(fs.existsSync(item.file)).toBe(true);
      expect(item.size).toBeGreaterThan(0);
    }
  });
});
