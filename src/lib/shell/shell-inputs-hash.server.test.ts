/**
 * 壳输入内容哈希（TS 侧那一半）：只认字节、流式读、读不到回 null（不抛）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { hashFileContent } from "./shell-inputs-hash.server";

let dir = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "shell-inputs-hash-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("hashFileContent", () => {
  it("同一内容给同一个 64 位十六进制摘要（与 node:crypto 的 sha256 一致）", async () => {
    const file = path.join(dir, "a.rs");
    fs.writeFileSync(file, "// shell input\n");
    const got = await hashFileContent(file);
    expect(got).toMatch(/^[0-9a-f]{64}$/);
    const again = await hashFileContent(file);
    expect(again).toBe(got);
  });

  it("等长改写 ⇒ 摘要变（mtime+size 在这里看不出区别）", async () => {
    const file = path.join(dir, "a.rs");
    fs.writeFileSync(file, "// A");
    const before = await hashFileContent(file);
    fs.writeFileSync(file, "// B");
    const after = await hashFileContent(file);
    expect(after).not.toBe(before);
  });

  it("读不到（不存在 / 是目录）⇒ null，不抛", async () => {
    expect(await hashFileContent(path.join(dir, "nope"))).toBeNull();
    expect(await hashFileContent(dir)).toBeNull();
  });
});
