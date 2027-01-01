import { mkdirSync, mkdtempSync, promises as fs, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { rollbackSavedArtifacts } from "./executor-finalize-rollback";

describe("rollbackSavedArtifacts：成功收口未落库时回滚已下载产物", () => {
  let dir = "";

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "finalize-rollback-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("按 localPath 的 basename 删除本次下载的文件，目录里不留孤儿", async () => {
    writeFileSync(path.join(dir, "img_0.png"), "artifact-a");
    writeFileSync(path.join(dir, "vid_1.mp4"), "artifact-b");
    const failures = await rollbackSavedArtifacts(dir, [
      { localPath: "/api/generated/image/T/T2I/task-1/img_0.png" },
      { localPath: "/api/generated/video/T/T2V/task-1/vid_1.mp4" },
    ]);
    expect(failures).toEqual([]);
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it("文件已不存在时 force 删除不报错", async () => {
    const failures = await rollbackSavedArtifacts(dir, [
      { localPath: "/api/generated/image/T/T2I/task-1/missing.png" },
    ]);
    expect(failures).toEqual([]);
  });

  it("单个文件删除失败时记录失败项并继续清理其余产物", async () => {
    mkdirSync(path.join(dir, "stuck.png"));
    writeFileSync(path.join(dir, "stuck.png", "inner"), "x");
    writeFileSync(path.join(dir, "ok.png"), "artifact");
    const failures = await rollbackSavedArtifacts(dir, [
      { localPath: "/api/generated/image/T/T2I/task-1/stuck.png" },
      { localPath: "/api/generated/image/T/T2I/task-1/ok.png" },
    ]);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.file).toBe(path.join(dir, "stuck.png"));
    expect(failures[0]?.error).toBeInstanceOf(Error);
    expect(await fs.readdir(dir)).toEqual(["stuck.png"]);
  });
});
