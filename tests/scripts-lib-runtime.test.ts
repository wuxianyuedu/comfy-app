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
  scriptArgs,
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
import { NET_BENEFIT_HELPER_KEYS, countMigrated } from "../scripts/lib/runtime-metrics.mjs";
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

  it("迁移读数记录存在，且重复 helper 数量相对迁移前下降", () => {
    const raw: unknown = JSON.parse(
      fs.readFileSync(path.join(ROOT, "scripts/lib/runtime-migration-metrics.json"), "utf8"),
    );
    const metrics = isRecord(raw) ? raw : {};
    const before = isRecord(metrics["before"]) ? metrics["before"] : {};
    const after = isRecord(metrics["after"]) ? metrics["after"] : {};
    /* `totalLines` 刻意**不**作收敛判据：它是那 12 份脚本的行数，而别的分支随时会给其中一份
     * 加功能（一次就是 +104 行），那不是「迁移回退」。行数只记在账上、由下一条现算比对。
     * 净收益判据是 `duplicateHelpers` 那六格 —— 逐格比迁移前下降（键名从量法现取，
     * 加一条量法却没人判它下降这件事不会发生）。 */
    expect(Number(after["totalLines"])).toBeGreaterThan(0);
    const beforeHelpers = isRecord(before["duplicateHelpers"]) ? before["duplicateHelpers"] : {};
    const afterHelpers = isRecord(after["duplicateHelpers"]) ? after["duplicateHelpers"] : {};
    expect(NET_BENEFIT_HELPER_KEYS.length).toBeGreaterThan(0);
    for (const key of NET_BENEFIT_HELPER_KEYS) {
      expect(Number(afterHelpers[key]), `${key} 没有比迁移前下降`).toBeLessThan(
        Number(beforeHelpers[key]),
      );
    }
  });

  it("迁移账带一份 totalLines 归因说明（「为什么迁移后行数反涨」不能只留在人的记忆里）", () => {
    const raw: unknown = JSON.parse(
      fs.readFileSync(path.join(ROOT, "scripts/lib/runtime-migration-metrics.json"), "utf8"),
    );
    const metrics = isRecord(raw) ? raw : {};
    const note = metrics["totalLinesNote"];
    expect(typeof note, "缺 totalLinesNote：after.totalLines 高于 before 的原因必须写在账上").toBe(
      "string",
    );
    const text = typeof note === "string" ? note : "";
    /* 说明必须同时点到「净收益看哪几格」与「行数为什么不能当判据」——只写一句「已复核」等于没答。 */
    expect(text).toContain("duplicateHelpers");
    expect(text).toMatch(/并非?|不是|不能当|不做/);
    const after = isRecord(metrics["after"]) ? metrics["after"] : {};
    const afterHelpers = isRecord(after["duplicateHelpers"]) ? after["duplicateHelpers"] : {};
    expect(Object.keys(afterHelpers).sort(), "账上的格与净收益判据读的格不是同一批").toEqual(
      [...NET_BENEFIT_HELPER_KEYS].sort(),
    );
  });

  it("`after` 那半边是现算的事实（口径在 scripts/lib/runtime-metrics.mjs），不是手写的数", () => {
    /* 手写的 `after` 只有两种下场：过期，或被当成过期而随手改。所以这里拿唯一一份量法
     * 重算一遍，与账上逐条比对 —— 有人改脚本却忘了刷新账，当场红。 */
    const raw: unknown = JSON.parse(
      fs.readFileSync(path.join(ROOT, "scripts/lib/runtime-migration-metrics.json"), "utf8"),
    );
    const metrics = isRecord(raw) ? raw : {};
    const after = isRecord(metrics["after"]) ? metrics["after"] : {};
    const afterHelpers = isRecord(after["duplicateHelpers"]) ? after["duplicateHelpers"] : {};
    const migrated = Array.isArray(metrics["migrated"]) ? metrics["migrated"] : [];
    expect(migrated.length, "migrated 清单读不出来").toBeGreaterThan(0);

    const measured = countMigrated(
      ROOT,
      migrated.filter((rel): rel is string => typeof rel === "string"),
    );
    expect(measured.totalLines, "after.totalLines 与现算不符").toBe(Number(after["totalLines"]));
    expect(measured.duplicateHelpers, "after.duplicateHelpers 与现算不符").toEqual(afterHelpers);
  });

  it("`argv` 那一格为什么从 9 涨到 10，这一条把它钉成事实（口径记在 counters 文件头）", () => {
    /* 迁移时 `rust-coverage` 与 `check-deps-freshness` 各**补写**了一行 `process.argv.slice(2)`
     * ⇒ 读数从 9 涨到 10。收进 `scriptArgs()` 之后归零：这一格从「反常」变成了「收口证明」。 */
    const raw: unknown = JSON.parse(
      fs.readFileSync(path.join(ROOT, "scripts/lib/runtime-migration-metrics.json"), "utf8"),
    );
    const metrics = isRecord(raw) ? raw : {};
    const after = isRecord(metrics["after"]) ? metrics["after"] : {};
    const afterHelpers = isRecord(after["duplicateHelpers"]) ? after["duplicateHelpers"] : {};
    expect(Number(afterHelpers["argv"])).toBe(0);
  });

  it("scriptArgs：argv 只有一处读取入口（12 份迁移脚本都不再自取）", () => {
    expect(scriptArgs(["node", "x.mjs", "--json", "a"])).toEqual(["--json", "a"]);
    expect(scriptArgs(["node", "x.mjs"])).toEqual([]);
    for (const rel of MIGRATED) {
      const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(text, `${rel} 又自己写 process.argv.slice(2)`).not.toContain("process.argv.slice(2)");
    }
  });
});
