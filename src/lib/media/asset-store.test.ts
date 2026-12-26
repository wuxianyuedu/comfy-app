// 内容寻址资产库（CAS）回归测试：整文件 SHA-256、objects/sha256/<前两位>/<hash> 落点、
// 临时文件 + fsync + rename 原子发布、同哈希幂等复用、损坏对象不覆盖、删除不删共享 blob。
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/lib/core/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { copyIntoAssetStore, removeAssetStoreDir, writeBufferIntoAssetStore } from "./asset-store";
import { casArtifactUrl, casObjectDiskPath } from "./output-paths";

const ORIGINAL_CWD = process.cwd();
let tempRoot = "";

function sha256Of(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

async function makeTaskOutput(taskId: string, filename: string, bytes: string): Promise<void> {
  const dir = path.join(tempRoot, "generated", taskId);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, filename), bytes);
}

beforeEach(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "asset-store-"));
  process.chdir(tempRoot);
});

afterEach(async () => {
  process.chdir(ORIGINAL_CWD);
  await fs.rm(tempRoot, { recursive: true, force: true });
});

describe("writeBufferIntoAssetStore —— CAS 写入", () => {
  it("按 SHA-256 落到 objects/sha256/<前两位>/<完整 hash>，返回逻辑地址", async () => {
    const bytes = Buffer.from("png-bytes");
    const url = await writeBufferIntoAssetStore(bytes, "asset-r1", "png");
    const hash = sha256Of(bytes);
    expect(url).toBe(`/api/generated/objects/sha256/${hash.slice(0, 2)}/${hash}`);
    const file = path.join(tempRoot, "generated", "objects", "sha256", hash.slice(0, 2), hash);
    expect(await fs.readFile(file, "utf8")).toBe("png-bytes");
    /* 不再双写旧的 generated/assets/<assetId>/ */
    await expect(fs.access(path.join(tempRoot, "generated", "assets"))).rejects.toThrow();
  });

  it("同内容重复写入幂等复用同一对象，目录里不残留临时文件", async () => {
    const bytes = Buffer.from("same-content");
    const first = await writeBufferIntoAssetStore(bytes, "asset-a", "png");
    const second = await writeBufferIntoAssetStore(bytes, "asset-b", "webp");
    expect(second).toBe(first);
    const hash = sha256Of(bytes);
    const dir = path.join(tempRoot, "generated", "objects", "sha256", hash.slice(0, 2));
    expect(await fs.readdir(dir)).toEqual([hash]);
  });

  it("并发写同一内容只发布一个对象且不残留临时文件", async () => {
    const bytes = Buffer.from("concurrent-content");
    const urls = await Promise.all([
      writeBufferIntoAssetStore(bytes),
      writeBufferIntoAssetStore(bytes),
      writeBufferIntoAssetStore(bytes),
    ]);
    const hash = sha256Of(bytes);
    expect(new Set(urls)).toEqual(new Set([casArtifactUrl(hash)]));
    const dir = path.join(tempRoot, "generated", "objects", "sha256", hash.slice(0, 2));
    expect(await fs.readdir(dir)).toEqual([hash]);
  });

  it("已存在同哈希对象但内容被破坏：报错且不覆盖已有文件", async () => {
    const bytes = Buffer.from("good-content");
    const hash = sha256Of(bytes);
    const dest = path.join(tempRoot, "generated", "objects", "sha256", hash.slice(0, 2), hash);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, "corrupted");
    await expect(writeBufferIntoAssetStore(bytes)).rejects.toThrow("校验不符");
    expect(await fs.readFile(dest, "utf8")).toBe("corrupted");
    const dir = path.dirname(dest);
    expect(await fs.readdir(dir)).toEqual([hash]);
  });

  it("拒绝不合法标识与扩展名（防路径穿越）", async () => {
    await expect(writeBufferIntoAssetStore(Buffer.from("x"), "../escape", "png")).rejects.toThrow();
    await expect(
      writeBufferIntoAssetStore(Buffer.from("x"), "asset-r1", "../../png"),
    ).rejects.toThrow();
  });
});

describe("copyIntoAssetStore —— 来源按产物根解析并入 CAS", () => {
  it("普通任务产物：复制进 CAS，原文件保留，不产生旧 assets 目录", async () => {
    await makeTaskOutput("task-1", "img_0.png", "png-bytes");
    const url = await copyIntoAssetStore("/api/generated/task-1/img_0.png", "asset-1");
    const hash = sha256Of("png-bytes");
    expect(url).toBe(casArtifactUrl(hash));
    const stored = casObjectDiskPath(hash, path.join(tempRoot, "generated"));
    expect(stored).not.toBeNull();
    await expect(fs.readFile(stored ?? "", "utf8")).resolves.toBe("png-bytes");
    await expect(
      fs.access(path.join(tempRoot, "generated", "task-1", "img_0.png")),
    ).resolves.toBeUndefined();
    await expect(fs.access(path.join(tempRoot, "generated", "assets"))).rejects.toThrow();
  });

  it("项目任务产物：/api/generated/projects/<pid>/<taskId>/vid_0.mp4 同样可解析", async () => {
    const dir = path.join(tempRoot, "generated", "projects", "proj-1", "task-2");
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "vid_0.mp4"), "mp4-bytes");
    const url = await copyIntoAssetStore(
      "/api/generated/projects/proj-1/task-2/vid_0.mp4",
      "asset-2",
    );
    expect(url).toBe(casArtifactUrl(sha256Of("mp4-bytes")));
  });

  it("同一内容从不同任务入库只落一份 CAS 对象", async () => {
    await makeTaskOutput("task-a", "a.png", "shared");
    await makeTaskOutput("task-b", "b.png", "shared");
    const first = await copyIntoAssetStore("/api/generated/task-a/a.png", "asset-a");
    const second = await copyIntoAssetStore("/api/generated/task-b/b.png", "asset-b");
    expect(second).toBe(first);
    const hash = sha256Of("shared");
    const dir = path.join(tempRoot, "generated", "objects", "sha256", hash.slice(0, 2));
    expect(await fs.readdir(dir)).toEqual([hash]);
  });

  it("来源文件在盘上不存在 → null（不抛；由调用方按部分成功语义跳过）", async () => {
    const result = await copyIntoAssetStore("/api/generated/missing-task/img_0.png", "asset-3");
    expect(result).toBeNull();
  });

  it("不是产物地址（外链 / 裸串 / 越界）→ null", async () => {
    expect(await copyIntoAssetStore("https://example.com/x.png", "asset-4")).toBeNull();
    expect(await copyIntoAssetStore("not-a-product-url", "asset-4")).toBeNull();
    expect(await copyIntoAssetStore("/api/generated/../escape.png", "asset-4")).toBeNull();
  });
});

describe("removeAssetStoreDir —— 逻辑删除不删共享 blob", () => {
  it("删除资产目录语义变为 no-op：CAS 对象仍可读", async () => {
    const bytes = Buffer.from("keep-blob");
    const url = await writeBufferIntoAssetStore(bytes, "asset-x", "png");
    const hash = sha256Of(bytes);
    const stored = casObjectDiskPath(hash, path.join(tempRoot, "generated"));
    await expect(removeAssetStoreDir("asset-x")).resolves.toBeUndefined();
    expect(url).toBe(casArtifactUrl(hash));
    await expect(fs.readFile(stored ?? "", "utf8")).resolves.toBe("keep-blob");
  });
});
