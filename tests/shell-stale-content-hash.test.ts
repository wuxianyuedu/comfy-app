/**
 * `shellStaleWarning()` 按**内容指纹**判壳时效（原判据是 mtime，会被 touch /
 * git checkout 换回旧版本骗过）。钉四件：
 *   ① 有戳记时只认内容：touch 不算旧、等长同刻度的改写算旧、
 *   ② 戳记描述的已不是这只 exe（被换过）时退回 mtime（降级而不是失效），
 *   ③ 没有戳记时照旧按 mtime（手动 cargo build / 从 nightly 取回的壳），
 *   ④ 戳记读写：往返一致、坏 JSON / 缺字段回 null、exe 不存在不写。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  SHELL_INPUTS_STAMP,
  readShellInputsStamp,
  recordShellInputsStamp,
  shellInputTargets,
  shellInputsHash,
  shellInputsStampPath,
  writeShellInputsStamp,
} from "../scripts/launcher-core/shell-inputs.mjs";
import { shellStaleWarning } from "../scripts/launcher-core/preflight.mjs";

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "shell-stale-hash-"));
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

/** 造最小壳检出：五类输入齐 + 一只 exe；time 控制新旧。 */
function fixture(opts: { exeTime?: Date; inputTime?: Date } = {}): string {
  const inputTime = opts.inputTime ?? new Date("2020-01-01T00:00:00Z");
  const inputs: Array<[string, string]> = [
    ["src-tauri/tauri.conf.json", "{}\n"],
    ["src-tauri/build.rs", "// fixture\n"],
    ["src-tauri/src/lib.rs", "// fixture\n"],
    ["src-tauri/splash-assets/index.html", "<html></html>\n"],
  ];
  for (const [rel, body] of inputs) {
    write(rel, body);
    fs.utimesSync(path.join(root, rel), inputTime, inputTime);
  }
  const exe = path.join(root, "src-tauri", "target", "release", "app.exe");
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, "MZ-fixture");
  const exeTime = opts.exeTime ?? new Date(inputTime.getTime() + 3_600_000);
  fs.utimesSync(exe, exeTime, exeTime);
  return exe;
}

describe("shellStaleWarning：有戳记时只认内容", () => {
  it("戳记与当前内容一致、此后 touch 过（mtime 推后）⇒ 不报旧壳", () => {
    const exe = fixture();
    const rec = recordShellInputsStamp(exe, root);
    expect(rec?.inputsHash).toHaveLength(64);
    const lib = path.join(root, "src-tauri", "src", "lib.rs");
    fs.utimesSync(lib, new Date(), new Date(Date.now() + 60_000));
    expect(shellStaleWarning(exe, root)).toBeNull();
  });

  it("等长改写 + mtime 钉回原值 ⇒ 仍报旧壳（时间型判据在这里漏报）", () => {
    const exe = fixture();
    recordShellInputsStamp(exe, root);
    const lib = path.join(root, "src-tauri", "src", "lib.rs");
    const pinned = fs.statSync(lib).mtime;
    fs.writeFileSync(lib, "// fixturf\n"); // 与 "// fixture\n" 逐字节等长、内容不同
    fs.utimesSync(lib, pinned, pinned);
    const warn = shellStaleWarning(exe, root);
    expect(warn).toContain("正在运行旧版桌面壳");
    expect(warn).toContain("--features custom-protocol");
  });

  it("壳被换过（戳记里的 exe mtime/size 对不上）⇒ 退回 mtime 判据", () => {
    const exe = fixture();
    recordShellInputsStamp(exe, root);
    // 换一只更大的 exe，并把 mtime 钉到源码之后（mtime 判据认为「不旧」）
    write("src-tauri/target/release/app.exe", "MZ-replaced-binary");
    const newer = new Date(Date.now() + 3_600_000);
    fs.utimesSync(exe, newer, newer);
    expect(shellStaleWarning(exe, root)).toBeNull();
  });
});

describe("shellStaleWarning：没有戳记时照旧按 mtime（降级档）", () => {
  it("源码比壳新 ⇒ 报旧壳；壳比源码新 ⇒ 不报", () => {
    const stale = fixture({ exeTime: new Date("2019-01-01T00:00:00Z") });
    expect(shellStaleWarning(stale, root)).toContain("正在运行旧版桌面壳");
    expect(readShellInputsStamp(stale)).toBeNull();

    const fresh = fixture({ exeTime: new Date("2030-01-01T00:00:00Z") });
    expect(shellStaleWarning(fresh, root)).toBeNull();
  });

  it("壳不存在 ⇒ null（不抛）", () => {
    expect(shellStaleWarning(path.join(root, "nope.exe"), root)).toBeNull();
  });
});

describe("戳记读写（shell-inputs.mjs）", () => {
  it("写后能读回（指纹 / exe mtime / size 都在），落点是壳旁的隐藏文件", () => {
    const exe = fixture();
    recordShellInputsStamp(exe, root);
    expect(fs.existsSync(shellInputsStampPath(exe))).toBe(true);
    expect(path.basename(shellInputsStampPath(exe))).toBe(SHELL_INPUTS_STAMP);
    const got = readShellInputsStamp(exe);
    expect(got?.inputsHash).toBe(shellInputsHash(shellInputTargets(root), root));
    expect(got?.exeSize).toBe(fs.statSync(exe).size);
  });

  it("坏 JSON / 缺字段 / 文件不在 ⇒ null（不抛）", () => {
    const exe = fixture();
    const stamp = shellInputsStampPath(exe);
    fs.writeFileSync(stamp, "{ not json", "utf8");
    expect(readShellInputsStamp(exe)).toBeNull();
    fs.writeFileSync(stamp, JSON.stringify({ inputsHash: "" }), "utf8");
    expect(readShellInputsStamp(exe)).toBeNull();
    fs.rmSync(stamp);
    expect(readShellInputsStamp(exe)).toBeNull();
  });

  it("exe 不存在 / 指纹为空 ⇒ 不写也不抛", () => {
    expect(recordShellInputsStamp(path.join(root, "nope.exe"), root)).toBeNull();
    const exe = fixture();
    expect(writeShellInputsStamp(exe, "")).toBeNull();
    expect(fs.existsSync(shellInputsStampPath(exe))).toBe(false);
  });

  it("指纹只认内容：同一份输入两次算同一个值，改一个字节就变", () => {
    fixture();
    const before = shellInputsHash(shellInputTargets(root), root);
    expect(shellInputsHash(shellInputTargets(root), root)).toBe(before);
    write("src-tauri/build.rs", "// fixture!\n");
    expect(shellInputsHash(shellInputTargets(root), root)).not.toBe(before);
  });
});
