// 角色立绘入库走 CAS 唯一入口：不再按角色 id 写旧目录；原任务产物保留；
// 删除角色目录 / 单张立绘只删逻辑引用，不删共享 CAS blob。
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/lib/core/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import {
  copyIntoCharacterStore,
  removeCharacterPortrait,
  removeCharacterStoreDir,
} from "./character-store";
import { casArtifactUrl, casObjectDiskPath } from "~/lib/media/output-paths";

const ORIGINAL_CWD = process.cwd();
let tempRoot = "";

function sha256Of(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

beforeEach(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "character-store-"));
  process.chdir(tempRoot);
});

afterEach(async () => {
  process.chdir(ORIGINAL_CWD);
  await fs.rm(tempRoot, { recursive: true, force: true });
});

describe("copyIntoCharacterStore —— 立绘入 CAS", () => {
  it("任务产物存入 CAS，返回内容寻址地址，原文件保留且不写旧角色目录", async () => {
    const dir = path.join(tempRoot, "generated", "task-1");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "img_0.png"), "png-bytes");

    const url = await copyIntoCharacterStore("/api/generated/task-1/img_0.png", "char-1");
    const hash = sha256Of("png-bytes");
    expect(url).toBe(casArtifactUrl(hash));
    const stored = casObjectDiskPath(hash, path.join(tempRoot, "generated"));
    await expect(fs.readFile(stored ?? "", "utf8")).resolves.toBe("png-bytes");
    await expect(
      fs.access(path.join(tempRoot, "generated", "task-1", "img_0.png")),
    ).resolves.toBeUndefined();
    await expect(
      fs.access(path.join(tempRoot, "generated", "character-library")),
    ).rejects.toThrow();
  });

  it("来源文件不存在 / 越出产物根 / 非产物地址 → null（调用方按失败回写处置）", async () => {
    expect(await copyIntoCharacterStore("/api/generated/missing/img.png", "char-2")).toBeNull();
    expect(await copyIntoCharacterStore("https://example.com/x.png", "char-2")).toBeNull();
    expect(await copyIntoCharacterStore("not-a-product-url", "char-2")).toBeNull();
  });
});

describe("removeCharacterStoreDir / removeCharacterPortrait —— 不删共享 blob", () => {
  it("移除角色目录后 CAS 立绘仍可读", async () => {
    const dir = path.join(tempRoot, "generated", "task-1");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "img_0.png"), "png-bytes");
    const url = await copyIntoCharacterStore("/api/generated/task-1/img_0.png", "char-3");
    const hash = sha256Of("png-bytes");
    const stored = casObjectDiskPath(hash, path.join(tempRoot, "generated"));
    await removeCharacterStoreDir("char-3");
    await expect(fs.readFile(stored ?? "", "utf8")).resolves.toBe("png-bytes");
    expect(url).toBe(casArtifactUrl(hash));
  });

  it("移除单张立绘不删共享 CAS 对象", async () => {
    const dir = path.join(tempRoot, "generated", "task-1");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "img_0.png"), "png-bytes");
    const url = await copyIntoCharacterStore("/api/generated/task-1/img_0.png", "char-4");
    const hash = sha256Of("png-bytes");
    await removeCharacterPortrait(url ?? "", "char-4");
    await removeCharacterPortrait("https://example.com/secret.png", "char-4");
    const stored = casObjectDiskPath(hash, path.join(tempRoot, "generated"));
    await expect(fs.readFile(stored ?? "", "utf8")).resolves.toBe("png-bytes");
  });
});
