/**
 * scripts/lib 公共运行时（＃7918）：模块契约、三态输出协议与迁移脚本的防回退检查。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  EXIT,
  getArgValue,
  hasFlag,
  isMainModule,
  parseCliArgs,
  positionalsAfterFlag,
} from "../scripts/lib/cli.mjs";
import {
  ensureDir,
  pathExists,
  readTextFile,
  toPosixPath,
  writeTextFile,
} from "../scripts/lib/fs.mjs";
import { emitGateResult, formatGateJson, gateExitCode, gateResult } from "../scripts/lib/gate.mjs";
import { findRepoRoot, gitText, repoRoot } from "../scripts/lib/git.mjs";
import { readJsonFile, safeJsonParse, writeJsonFile } from "../scripts/lib/json.mjs";
import { currentPlatform, isCiEnvironment } from "../scripts/lib/platform.mjs";
import { retryAsync, retrySync } from "../scripts/lib/retry.mjs";
import { isRecord } from "~/lib/is-record";

const ROOT = path.resolve(import.meta.dirname, "..");
const MIGRATED = [
  "scripts/gates/quality-gate.mjs",
  "scripts/gates/shell-gate.mjs",
  "scripts/gates/rust-coverage.mjs",
  "scripts/gates/check-deps-freshness.mjs",
  "scripts/gates/check-issue-refs.mjs",
  "scripts/ci/ci-heavy-gates.mjs",
  "scripts/ci/ci-affected-tests.mjs",
  "scripts/affected-tests/full-suite-run.mjs",
  "scripts/ci/ci-env-probe.mjs",
  "scripts/devtools/verify-changed.mjs",
  "scripts/gates/check-oxlint-zero-rules.mjs",
  "scripts/ship/ship.mjs",
];

describe("scripts/lib 公共运行时（＃7918）", () => {
  it("cli：统一三态退出码与 argv 读取", () => {
    expect(EXIT).toEqual({ OK: 0, FAIL: 1, UNRUN: 2 });
    const argv = ["--json", "--mode=lint", "--workers", "2", "a.ts", "--unknown"];
    expect(hasFlag(argv, "--json")).toBe(true);
    expect(getArgValue(argv, "--mode")).toBe("lint");
    expect(getArgValue(argv, "--workers")).toBe("2");
    expect(getArgValue(argv, "--missing")).toBeUndefined();
    expect(positionalsAfterFlag(["--staged", "a", "b", "--json"], "--staged")).toEqual(["a", "b"]);
    const parsed = parseCliArgs(argv, { boolean: ["--json"], value: ["--mode", "--workers"] });
    expect(parsed.flags.has("--json")).toBe(true);
    expect(parsed.values["--mode"]).toBe("lint");
    expect(parsed.values["--workers"]).toBe("2");
    expect(parsed.unknown).toEqual(["a.ts", "--unknown"]);
  });

  it("cli：isMainModule 同时认 file URL 与路径", () => {
    expect(isMainModule(import.meta.url, import.meta.filename)).toBe(true);
    expect(isMainModule(import.meta.url, path.join(ROOT, "not-this-file.mjs"))).toBe(false);
    expect(isMainModule(import.meta.url, undefined)).toBe(false);
  });

  it("gate：统一 { ok, code, problems, details } 协议", () => {
    const pass = gateResult({ code: 0, details: { files: 3 } });
    expect(pass).toEqual({ ok: true, code: 0, problems: [], details: { files: 3 } });
    const fail = gateResult({ code: 1, problems: ["bad"], details: { file: "x" } });
    expect(fail).toMatchObject({ ok: false, code: 1, problems: ["bad"] });
    const unrun = gateResult({ code: 2 });
    expect(unrun.ok).toBe(false);
    expect(gateExitCode(fail)).toBe(1);
    const writes: Array<string> = [];
    const stdout = {
      write: (text: string) => {
        writes.push(text);
        return true;
      },
    };
    expect(emitGateResult(fail, { json: true, stdout })).toBe(1);
    const decoded: unknown = JSON.parse(writes[0] ?? "");
    expect(decoded).toMatchObject({ ok: false, code: 1, problems: ["bad"] });
    expect(JSON.parse(formatGateJson(pass, { pretty: false }))).toEqual(pass);
  });

  it("fs / json：读写、路径归一与坏 JSON 兜底", () => {
    expect(toPosixPath(String.raw`a\b\c`)).toBe("a/b/c");
    expect(safeJsonParse("{")).toMatchObject({ ok: false });
    expect(readJsonFile(path.join(ROOT, "package.json"), null)).toBeTruthy();
    expect(readJsonFile(path.join(ROOT, "missing.json"), { fallback: true })).toEqual({
      fallback: true,
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "comfy-lib-7918-"));
    try {
      ensureDir(dir);
      const file = path.join(dir, "nested", "data.json");
      writeJsonFile(file, { ok: true });
      expect(readJsonFile(file)).toEqual({ ok: true });
      const text = path.join(dir, "text.txt");
      writeTextFile(text, "hello");
      expect(pathExists(text)).toBe(true);
      expect(readTextFile(text, "fallback")).toBe("hello");
      expect(readTextFile(path.join(dir, "missing.txt"), "fallback")).toBe("fallback");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("git / platform：仓库根与 git 读取走统一出口", () => {
    expect(findRepoRoot(path.join(ROOT, "scripts", "lib"))).toBe(ROOT);
    expect(repoRoot(path.join(ROOT, "scripts", "lib"))).toBe(ROOT);
    expect(gitText(["rev-parse", "--is-inside-work-tree"], { cwd: ROOT }).ok).toBe(true);
    expect(gitText(["status"], { cwd: "" }).ok).toBe(false);
    expect(isCiEnvironment({ CI: "1" })).toBe(true);
    expect(isCiEnvironment({})).toBe(false);
    expect(typeof currentPlatform()).toBe("string");
  });

  it("retry：按次数重试、失败后停止并可异步等待", async () => {
    let attempts = 0;
    const value = retrySync(
      () => {
        attempts += 1;
        if (attempts < 3) {
          throw new Error("retry");
        }
        return "ok";
      },
      { attempts: 3, delayMs: 0, sleep: () => undefined },
    );
    expect(value).toBe("ok");
    expect(attempts).toBe(3);
    expect(() =>
      retrySync(
        () => {
          throw new Error("stop");
        },
        { attempts: 3, delayMs: 0, shouldRetry: () => false, sleep: () => undefined },
      ),
    ).toThrow("stop");
    let asyncAttempts = 0;
    const asyncValue = await retryAsync(
      () => {
        asyncAttempts += 1;
        if (asyncAttempts < 2) {
          throw new Error("retry");
        }
        return Promise.resolve(42);
      },
      { attempts: 2, delayMs: 0, sleep: () => Promise.resolve() },
    );
    expect(asyncValue).toBe(42);
  });

  it("迁移脚本全部 import 公共层，且不再自写仓库根 / 主入口 / shell 执行 helper", () => {
    for (const rel of MIGRATED) {
      const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(text, rel).toMatch(/from "\.\.\/lib\/[a-z-]+\.mjs"/);
      expect(text, `${rel} 仍自写仓库根`).not.toMatch(
        /path\.resolve\(import\.meta\.dirname,\s*["']\.\.\/\.\./,
      );
      expect(text, `${rel} 仍自写主入口判定`).not.toMatch(
        /process\.argv\[1\].*import\.meta\.filename|import\.meta\.filename.*process\.argv\[1\]/,
      );
      expect(text, `${rel} 仍从 launcher-core 直取 runGateStep`).not.toMatch(
        /runGateStep.*launcher-core\/shell\.mjs|launcher-core\/shell\.mjs.*runGateStep/,
      );
    }
  });

  it("迁移读数记录存在，且行数 / 重复 helper 数量相对迁移前下降", () => {
    const raw: unknown = JSON.parse(
      fs.readFileSync(path.join(ROOT, "scripts/lib/runtime-migration-metrics.json"), "utf8"),
    );
    const metrics = isRecord(raw) ? raw : {};
    const before = isRecord(metrics["before"]) ? metrics["before"] : {};
    const after = isRecord(metrics["after"]) ? metrics["after"] : {};
    expect(Number(after["totalLines"])).toBeLessThan(Number(before["totalLines"]));
    const beforeHelpers = isRecord(before["duplicateHelpers"]) ? before["duplicateHelpers"] : {};
    const afterHelpers = isRecord(after["duplicateHelpers"]) ? after["duplicateHelpers"] : {};
    expect(Number(afterHelpers["repoRootLiteral"])).toBeLessThan(
      Number(beforeHelpers["repoRootLiteral"]),
    );
    expect(Number(afterHelpers["mainGuardLiteral"])).toBeLessThan(
      Number(beforeHelpers["mainGuardLiteral"]),
    );
    expect(Number(afterHelpers["runGateStepShellImport"])).toBeLessThan(
      Number(beforeHelpers["runGateStepShellImport"]),
    );
  });
});
