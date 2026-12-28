import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  assertWorkshopSchemaWritable,
  buildSchemaAwareInstructions,
  readSchemaStatus,
  schemaWriteBlockMessage,
  type SchemaSyncStatus,
} from "./schema-status";

const dirs: Array<string> = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "schema-status-"));
  dirs.push(dir);
  return dir;
}

function statusFileOf(dir: string, payload: unknown): string {
  const file = path.join(dir, "schema-sync.json");
  fs.writeFileSync(file, typeof payload === "string" ? payload : JSON.stringify(payload), "utf8");
  return file;
}

function makeDb(file: string, tables: Array<string>): void {
  const db = new DatabaseSync(file);
  try {
    for (const table of tables) {
      db.exec(`CREATE TABLE \`${table}\` (\`id\` text PRIMARY KEY)`);
    }
  } finally {
    db.close();
  }
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

describe("schema-status —— 状态读取", () => {
  it("透出 stale 相位 / detail / canPush，并保持 /api/schema 的读数形状", () => {
    const dir = tempDir();
    const file = statusFileOf(dir, {
      phase: "stale",
      detail: "含「会丢数据」的语句 1 条",
      at: "2026-12-28T00:00:00.000Z",
    });
    expect(readSchemaStatus({ root: dir, statusFile: file, canPush: true })).toEqual({
      ok: true,
      canPush: true,
      phase: "stale",
      detail: "含「会丢数据」的语句 1 条",
      at: "2026-12-28T00:00:00.000Z",
    });
  });

  it("文件缺失 / 坏 JSON / 非对象 / 未知相位一律回落 unknown（不抛）", () => {
    const dir = tempDir();
    expect(
      readSchemaStatus({ root: dir, statusFile: path.join(dir, "nope.json"), canPush: false }),
    ).toEqual({
      ok: false,
      phase: "unknown",
      canPush: false,
    });
    for (const bad of ["{ 坏", '"synced"', JSON.stringify({ phase: "???", detail: "x" })]) {
      const file = statusFileOf(dir, bad);
      expect(readSchemaStatus({ root: dir, statusFile: file, canPush: true })).toEqual({
        ok: false,
        phase: "unknown",
        canPush: true,
      });
    }
  });
});

describe("schema-status —— 可行动阻断文案", () => {
  const stale: SchemaSyncStatus = {
    ok: true,
    canPush: true,
    phase: "stale",
    detail: "含「会丢数据」的语句 8 条（删列 / 重建表）",
  };

  it("stale 明说写剧本 / 分镜会失败、需要人点立即同步，并给出 GET /api/schema 读数", () => {
    const message = schemaWriteBlockMessage(stale);
    expect(message).not.toBeNull();
    expect(message).toContain("库结构陈旧（schema stale）");
    expect(message).toContain("写剧本 / 分镜会失败");
    expect(message).toContain("立即同步");
    expect(message).toContain("GET /api/schema 读数：");
    expect(message).toContain(stale.detail ?? "");
  });

  it("missing / syncing 各自给出说明；stale 即使会话表在也拦（状态文件优先）", () => {
    expect(schemaWriteBlockMessage({ ok: true, canPush: true, phase: "missing" })).toContain(
      "schema missing",
    );
    expect(schemaWriteBlockMessage({ ok: true, canPush: true, phase: "syncing" })).toContain(
      "schema syncing",
    );
    expect(schemaWriteBlockMessage(stale, { missingTables: [], state: "ready" })).not.toBeNull();
  });

  it("状态文件 unknown 时靠现场探测兜底：缺 scene / shot 仍拦并列出缺表", () => {
    const message = schemaWriteBlockMessage(
      { ok: false, canPush: true, phase: "unknown" },
      { missingTables: ["scene", "shot"], state: "missing" },
    );
    expect(message).toContain("库结构未就绪");
    expect(message).toContain("缺少表：scene、shot");
    expect(message).toContain("立即同步");
  });

  it("initialize instructions 在 stale 时附带库结构状态与 /api/schema 读数", () => {
    const instructions = buildSchemaAwareInstructions("BASE", stale);
    expect(instructions).toContain("BASE");
    expect(instructions).toContain("【当前库结构状态：stale】");
    expect(instructions).toContain("写剧本 / 分镜会失败");
    expect(instructions).toContain("立即同步");
    expect(instructions).toContain("GET /api/schema 读数：");
    expect(
      buildSchemaAwareInstructions("BASE", { ok: true, canPush: true, phase: "ready" }),
    ).toContain("【当前库结构状态：ready】");
  });
});

describe("assertWorkshopSchemaWritable —— 写前守卫", () => {
  it("stale 状态直接抛出可行动错误（不依赖表探测）", () => {
    const dir = tempDir();
    const file = statusFileOf(dir, { phase: "stale", detail: "重建 filmShot" });
    expect(() => {
      assertWorkshopSchemaWritable({ root: dir, statusFile: file, canPush: true });
    }).toThrow(/schema stale[\s\S]*立即同步[\s\S]*GET \/api\/schema/);
  });

  it("状态 unknown 但库里缺 scene / shot 时也拦；关键表齐全则放行", () => {
    const dir = tempDir();
    const missingDb = path.join(dir, "missing.sqlite");
    makeDb(missingDb, ["task", "production", "workshopSession"]);
    expect(() => {
      assertWorkshopSchemaWritable({
        root: dir,
        statusFile: path.join(dir, "none.json"),
        canPush: true,
        databaseUrl: missingDb,
      });
    }).toThrow(/缺少表：scene、shot/);

    const readyDb = path.join(dir, "ready.sqlite");
    makeDb(readyDb, ["task", "production", "workshopSession", "scene", "shot"]);
    expect(() => {
      assertWorkshopSchemaWritable({
        root: dir,
        statusFile: path.join(dir, "none.json"),
        canPush: true,
        databaseUrl: readyDb,
      });
    }).not.toThrow();
  });
});
