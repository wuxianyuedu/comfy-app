/**
 * fetch-daily-shell 落盘前严格校验：构建信息先于覆盖校验，sha256 不一致、
 * 文件截断、构建信息缺失或非法时退非 0，旧 `app.exe`、旧构建标记与旧指纹戳记原样保留。
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_OUT, main, verifyBuildInfo } from "../scripts/devtools/fetch-daily-shell.mjs";
import { SHELL_INPUTS_STAMP } from "../scripts/launcher-core/shell-inputs.mjs";
import { routeShellFetch, shellInfoBody } from "./helpers/fetch-daily-shell-fixtures";

const EXE = "shell-bytes";
const EXE_SHA = createHash("sha256").update(EXE).digest("hex");
const tmpDirs: Array<string> = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fetch-daily-shell-verify-"));
  tmpDirs.push(dir);
  return dir;
}

async function captureMain(io: {
  cwd: string;
  fetchImpl: typeof fetch;
  writeFile?: (outAbs: string, bytes: Buffer) => Promise<void>;
}): Promise<{ code: number; err: string; out: string }> {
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
  const code = await main({
    argv: [],
    cwd: io.cwd,
    env: { NODE_ENV: "test" },
    fetchImpl: io.fetchImpl,
    platform: "linux",
    writeFile: io.writeFile,
  });
  return { code, err: errChunks.join(""), out: outChunks.join("") };
}

/** 造一份「已有可用旧壳 + 旧构建标记 + 旧指纹戳记」的落点目录。 */
function seedExistingShell(dir: string): {
  inputsStamp: string;
  out: string;
  stamp: string;
} {
  const out = path.join(dir, DEFAULT_OUT);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, "old-shell");
  const stamp = path.join(path.dirname(out), ".comfy-shell-build-info.json");
  fs.writeFileSync(stamp, "old-stamp");
  const inputsStamp = path.join(path.dirname(out), SHELL_INPUTS_STAMP);
  fs.writeFileSync(inputsStamp, "old-inputs-stamp");
  return { inputsStamp, out, stamp };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

describe("verifyBuildInfo 严格校验", () => {
  const actual = { exeBytes: EXE.length, exeSha256: EXE_SHA };

  it("合法构建信息通过并带出 inputs_hash", () => {
    const body = shellInfoBody(EXE, { inputs_hash: "b".repeat(64) });
    expect(verifyBuildInfo(Buffer.from(body), actual)).toEqual({
      inputsHash: "b".repeat(64),
      ok: true,
      reason: "",
    });
  });

  it.for([
    ["非 JSON", "not-json", "不是合法 JSON"],
    ["JSON 数组", "[]", "不是 JSON 对象"],
    ["缺 sha256", JSON.stringify({ size: EXE.length }), "缺少有效的 sha256"],
    [
      "sha256 非十六进制",
      JSON.stringify({ sha256: "z".repeat(64), size: EXE.length }),
      "缺少有效的 sha256",
    ],
    ["缺 size", JSON.stringify({ sha256: EXE_SHA }), "缺少有效的 size"],
    ["size 为负数", JSON.stringify({ sha256: EXE_SHA, size: -1 }), "缺少有效的 size"],
    ["size 非整数", JSON.stringify({ sha256: EXE_SHA, size: 1.5 }), "缺少有效的 size"],
  ] as const)("%s ⇒ 拒绝并给出原因", ([, body, reason]) => {
    const result = verifyBuildInfo(Buffer.from(body), actual);
    expect(result.ok).toBe(false);
    expect(result.reason).toContain(reason);
  });

  it("sha256 或大小不一致 ⇒ 拒绝且列出全部差异", () => {
    const result = verifyBuildInfo(
      Buffer.from(shellInfoBody(EXE, { sha256: "0".repeat(64), size: 1 })),
      actual,
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("sha256 与构建信息不一致");
    expect(result.reason).toContain("大小与构建信息不一致");
  });
});

describe("校验失败不覆盖旧壳与旧标记", () => {
  it("下载文件被截断（与构建信息大小 / sha256 不一致）⇒ 退 1，旧壳、旧标记、旧戳记不变", async () => {
    const dir = makeTmpDir();
    const seeded = seedExistingShell(dir);
    const writeFile = vi.fn(() => Promise.resolve());
    const result = await captureMain({
      cwd: dir,
      fetchImpl: routeShellFetch(EXE.slice(0, 5), { body: shellInfoBody(EXE) }),
      writeFile,
    });
    expect(result.code).toBe(1);
    expect(result.err).toContain("构建信息校验失败");
    expect(result.err).toContain("已拒绝覆盖");
    expect(result.out).not.toContain("已下载");
    expect(writeFile).not.toHaveBeenCalled();
    expect(fs.readFileSync(seeded.out, "utf8")).toBe("old-shell");
    expect(fs.readFileSync(seeded.stamp, "utf8")).toBe("old-stamp");
    expect(fs.readFileSync(seeded.inputsStamp, "utf8")).toBe("old-inputs-stamp");
  });

  it("sha256 不一致（大小相同）⇒ 退 1，旧壳字节与旧标记不变", async () => {
    const dir = makeTmpDir();
    const seeded = seedExistingShell(dir);
    const result = await captureMain({
      cwd: dir,
      fetchImpl: routeShellFetch(EXE, {
        body: shellInfoBody(EXE, { sha256: "f".repeat(64) }),
      }),
    });
    expect(result.code).toBe(1);
    expect(result.err).toContain("sha256 与构建信息不一致");
    expect(result.err).toContain("已拒绝覆盖");
    expect(fs.readFileSync(seeded.out, "utf8")).toBe("old-shell");
    expect(fs.readFileSync(seeded.stamp, "utf8")).toBe("old-stamp");
    expect(fs.readFileSync(seeded.inputsStamp, "utf8")).toBe("old-inputs-stamp");
  });

  it("构建信息附件不是合法 JSON ⇒ 退 1，旧壳不变且可操作提示在场", async () => {
    const dir = makeTmpDir();
    const seeded = seedExistingShell(dir);
    const result = await captureMain({
      cwd: dir,
      fetchImpl: routeShellFetch(EXE, { body: "not-json" }),
    });
    expect(result.code).toBe(1);
    expect(result.err).toContain("不是合法 JSON");
    expect(result.err).toContain("已拒绝覆盖");
    expect(result.err).toContain("重试");
    expect(fs.readFileSync(seeded.out, "utf8")).toBe("old-shell");
    expect(fs.readFileSync(seeded.stamp, "utf8")).toBe("old-stamp");
  });
});
