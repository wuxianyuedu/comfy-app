/**
 * `/api/update-check` 的判据面（内容指纹判脏）：`touch` 不算改过、等长同刻度的
 * 内容改写必须算改过、删文件算改过。时间型判据在这三格上给出相反结论，所以这一组
 * 用「改内容 + 把 mtime 钉回去」把那条反例做成确定性事件。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { diffGroup, scanGroup } from "./update-check-scan.server";

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "update-check-scan-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** @param {string} rel @param {string} body */
function write(rel: string, body: string): void {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body);
}

describe("diffGroup：判脏只认内容指纹", () => {
  it("内容没变、只是 touch 过（mtime 推后）⇒ 不判脏", async () => {
    write("src-tauri/src/lib.rs", "// a");
    const base = await scanGroup(["src-tauri"], root);
    fs.utimesSync(
      path.join(root, "src-tauri/src/lib.rs"),
      new Date(),
      new Date(Date.now() + 60_000),
    );
    const r = await diffGroup(["src-tauri"], base, root);
    expect(r.dirty).toBe(false);
    expect(r.files).toEqual([]);
  });

  it("等长改写 + 把 mtime 钉回原值 ⇒ 仍判脏（时间型判据在这里漏报）", async () => {
    write("src-tauri/src/lib.rs", "// A");
    const pinned = new Date("2020-01-01T00:00:00Z");
    fs.utimesSync(path.join(root, "src-tauri/src/lib.rs"), pinned, pinned);
    const base = await scanGroup(["src-tauri"], root);
    write("src-tauri/src/lib.rs", "// B");
    fs.utimesSync(path.join(root, "src-tauri/src/lib.rs"), pinned, pinned);
    const r = await diffGroup(["src-tauri"], base, root);
    expect(r.dirty).toBe(true);
    expect(r.files).toEqual(["src-tauri/src/lib.rs"]);
  });

  it("换回旧版本内容（mtime 更新、字节回旧）⇒ 不判脏", async () => {
    write("package.json", '{"a":1}');
    const base = await scanGroup(["package.json"], root);
    write("package.json", '{"a":1}');
    fs.utimesSync(path.join(root, "package.json"), new Date(), new Date(Date.now() + 60_000));
    const r = await diffGroup(["package.json"], base, root);
    expect(r.dirty).toBe(false);
  });

  it("新增 / 删除文件都算脏", async () => {
    write("src-tauri/build.rs", "// x");
    const base = await scanGroup(["src-tauri"], root);
    write("src-tauri/src/new.rs", "// new");
    let r = await diffGroup(["src-tauri"], base, root);
    expect(r.files).toEqual(["src-tauri/src/new.rs"]);

    const base2 = await scanGroup(["src-tauri"], root);
    fs.rmSync(path.join(root, "src-tauri/src/new.rs"));
    r = await diffGroup(["src-tauri"], base2, root);
    expect(r.files).toEqual(["src-tauri/src/new.rs"]);
  });

  it("首轮（没有基线）不判脏，并把当前指纹交回去做基线", async () => {
    write("src-tauri/tauri.conf.json", "{}");
    const r = await diffGroup(["src-tauri"], undefined, root);
    expect(r.dirty).toBe(false);
    expect(r.current.has("src-tauri/tauri.conf.json")).toBe(true);
  });

  it("缺件的根记 missing、不抛（`.env` 缺席是常态）", async () => {
    const got = await scanGroup([".env"], root);
    expect(got.get(".env")).toBe("missing");
  });

  it("target / node_modules / .next 被跳过（编译产物不算「源码更新」）", async () => {
    write("src-tauri/target/release/app.exe", "bin");
    write("src-tauri/node_modules/x.js", "x");
    write("src-tauri/.next/y", "y");
    write("src-tauri/src/lib.rs", "// a");
    const got = await scanGroup(["src-tauri"], root);
    expect([...got.keys()]).toEqual(["src-tauri/src/lib.rs"]);
  });
});
