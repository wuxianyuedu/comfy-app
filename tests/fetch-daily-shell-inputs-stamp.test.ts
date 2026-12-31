import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUILD_INFO_ASSET,
  DEFAULT_ASSET,
  DEFAULT_OUT,
  main,
} from "../scripts/devtools/fetch-daily-shell.mjs";
import {
  SHELL_INPUTS_STAMP,
  readShellInputsStamp,
} from "../scripts/launcher-core/shell-inputs.mjs";

const tempDirs: Array<string> = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fetch-daily-shell-stamp-"));
  tempDirs.push(dir);
  return dir;
}

async function runMain(
  dir: string,
  info: { body: string; status?: number },
): Promise<{ code: number; err: string; out: string }> {
  const outChunks: Array<string> = [];
  const errChunks: Array<string> = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    outChunks.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    errChunks.push(String(chunk));
    return true;
  });
  const fetchImpl: typeof fetch = (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith(`/${BUILD_INFO_ASSET}`)) {
      return Promise.resolve(new Response(info.body, { status: info.status ?? 200 }));
    }
    return Promise.resolve(new Response("shell-bytes", { status: 200 }));
  };
  const code = await main({
    argv: [],
    cwd: dir,
    env: { NODE_ENV: "test" },
    fetchImpl,
    platform: "linux",
  });
  return { code, err: errChunks.join(""), out: outChunks.join("") };
}

function infoBody(overrides: Record<string, unknown> = {}): string {
  const exe = "shell-bytes";
  return JSON.stringify({
    asset: DEFAULT_ASSET,
    built_at: "2026-11-16T02:41:12Z",
    commit: "a".repeat(40),
    run_id: "4242",
    sha256: createHash("sha256").update(exe).digest("hex"),
    size: exe.length,
    tag: "nightly",
    ...overrides,
  });
}

describe("nightly 壳的 inputs_hash 落戳记", () => {
  it("附件带 inputs_hash ⇒ 在壳旁写内容指纹戳记", async () => {
    const dir = makeTmpDir();
    const inputsHash = "b".repeat(64);
    const result = await runMain(dir, { body: infoBody({ inputs_hash: inputsHash }) });
    expect(result.code).toBe(0);
    const outAbs = path.join(dir, DEFAULT_OUT);
    expect(fs.existsSync(path.join(path.dirname(outAbs), SHELL_INPUTS_STAMP))).toBe(true);
    expect(readShellInputsStamp(outAbs)?.inputsHash).toBe(inputsHash);
  });

  it("旧包附件缺 inputs_hash ⇒ 不写内容指纹戳记，取壳照常成功", async () => {
    const dir = makeTmpDir();
    const result = await runMain(dir, { body: infoBody() });
    expect(result.code).toBe(0);
    const outAbs = path.join(dir, DEFAULT_OUT);
    expect(fs.existsSync(path.join(path.dirname(outAbs), SHELL_INPUTS_STAMP))).toBe(false);
    expect(readShellInputsStamp(outAbs)).toBeNull();
  });
});
