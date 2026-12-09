/**
 * E2E 专用库准备（ISSUE #6386）：每次跑前清掉主文件与 WAL 旁文件，返回固定 `DATABASE_URL`。
 * 本机开发库里的暂停状态 / 残留 QUEUED 任务曾让主链路 60s 内到不了终态（基线红）。
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { E2E_DATABASE_URL, prepareE2EDatabase } from "../e2e/support/e2e-database.mjs";

describe("prepareE2EDatabase", () => {
  it("清掉主文件与 -wal / -shm，返回固定的 e2e 库地址", () => {
    const root = mkdtempSync(path.join(tmpdir(), "e2e-db-"));
    const dir = path.join(root, ".tmp", "e2e-db");
    mkdirSync(dir, { recursive: true });
    for (const suffix of ["", "-wal", "-shm"]) {
      writeFileSync(path.join(dir, `e2e.sqlite${suffix}`), "stale");
    }
    try {
      expect(prepareE2EDatabase(root)).toBe(E2E_DATABASE_URL);
      for (const suffix of ["", "-wal", "-shm"]) {
        expect(existsSync(path.join(dir, `e2e.sqlite${suffix}`))).toBe(false);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
