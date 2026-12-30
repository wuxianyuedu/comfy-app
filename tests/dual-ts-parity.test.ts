/**
 * `scripts/gates/dual-ts-parity.mjs` 的契约用例（规范 §13.5.14.3）。
 *
 * 钉三件事：
 *   ① 差集是**按 `(文件, 行, TS 码)` 数的对称差** —— 同一处两套报同一个码不算差集；
 *   ② 「没跑起来」与「差集非空」必须分得开（退 2 / 退 1），别把环境问题读成红、
 *      也别把红读成绿；
 *   ③ 别名包按 `bin` 键解析（本仓两份包都自称 `typescript`，按包名推断会把两套混成一份）。
 */
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  compare,
  diffDiagnostics,
  parseDiagnostics,
  resolveAliasBin,
  runCompiler,
} from "../scripts/gates/dual-ts-parity.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

/** 一次 spawn 的读数：只给被测函数真读的那四格。 */
type SpawnReading = {
  error?: { code?: string } | null;
  status?: number | null;
  stderr?: string | null;
  stdout?: string | null;
};

function spawnReading(partial: SpawnReading = {}): SpawnReading {
  return { error: null, status: 0, stderr: "", stdout: "", ...partial };
}

describe("parseDiagnostics：按 (文件, 行, TS 码) 取诊断，不比消息措辞", () => {
  it("两套编译器同一处给不同措辞 ⇒ 解析出来是同一个键", () => {
    const a = parseDiagnostics("scripts/x.cjs(28,40): error TS1003: Identifier expected.\n");
    const b = parseDiagnostics("scripts/x.cjs(28,40): error TS1003: 需要标识符。\n");
    expect(a).toEqual(["scripts/x.cjs:28:TS1003"]);
    expect(b).toEqual(a);
  });

  it("折行的续行（只有缩进、没有位置）不算诊断", () => {
    const got = parseDiagnostics(
      "scripts/x.cjs(251,18): error TS2322: Type '{}' is not assignable.\n" +
        "  Index signature for type 'string' is missing.\n",
    );
    expect(got).toEqual(["scripts/x.cjs:251:TS2322"]);
  });

  it("Windows 反斜杠路径归一成正斜杠（两侧口径一致才能比）", () => {
    const winOut = String.raw`scripts\x.cjs(1,2): error TS2532: x`;
    expect(parseDiagnostics(winOut)).toEqual(["scripts/x.cjs:1:TS2532"]);
  });
});

describe("diffDiagnostics：对称差", () => {
  it("两套同一份诊断 ⇒ 差集为空", () => {
    const same = ["a.ts:1:TS1003", "b.ts:2:TS2532"];
    expect(diffDiagnostics(same, [...same])).toEqual({ onlyMine: [], onlyTheirs: [] });
  });

  it("两边各自独有 ⇒ 分两栏点名", () => {
    expect(
      diffDiagnostics(["a.ts:1:TS1003", "c.ts:9:TS2322"], ["a.ts:1:TS1003", "d.ts:4:TS2345"]),
    ).toEqual({
      onlyMine: ["c.ts:9:TS2322"],
      onlyTheirs: ["d.ts:4:TS2345"],
    });
  });

  it("同一处不同码也算差集（码不同 = 结论不同）", () => {
    expect(diffDiagnostics(["a.ts:1:TS1003"], ["a.ts:1:TS2345"])).toEqual({
      onlyMine: ["a.ts:1:TS1003"],
      onlyTheirs: ["a.ts:1:TS2345"],
    });
  });
});

describe("runCompiler：退出码三态", () => {
  it("退出码 0 ⇒ 无诊断（绿）", () => {
    const got = runCompiler("/entry.mjs", { run: () => spawnReading() });
    expect(got.ok).toBe(true);
    expect(got.ok ? got.status : -1).toBe(0);
    expect(got.ok ? got.diagnostics : ["x"]).toEqual([]);
  });

  it("退出码 1 且解析得出诊断 ⇒ 有诊断（不是「没跑起来」）", () => {
    const got = runCompiler("/entry.mjs", {
      run: () => spawnReading({ status: 1, stdout: "a.ts(1,2): error TS1003: x\n" }),
    });
    expect(got.ok).toBe(true);
    expect(got.ok ? got.diagnostics : []).toEqual(["a.ts:1:TS1003"]);
  });

  it("退出码 1 但一条诊断都解析不出 ⇒ 形状变了，按「没跑起来」", () => {
    const got = runCompiler("/entry.mjs", {
      run: () => spawnReading({ status: 1, stdout: "Cannot find module 'x'\n" }),
    });
    expect(got.ok).toBe(false);
    expect(got.ok ? "" : got.reason).toContain("诊断行");
  });

  it("spawn 自己失败（ENOENT）⇒ 没跑起来，带错误码", () => {
    const got = runCompiler("/entry.mjs", {
      run: () =>
        spawnReading({
          status: null,
          error: Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }),
        }),
    });
    expect(got.ok).toBe(false);
    expect(got.ok ? "" : got.reason).toContain("ENOENT");
  });
});

describe("resolveAliasBin：按包自己的 bin 键解析（两份包都叫 typescript）", () => {
  it("本仓两个别名解析到**两份不同**的入口，且各自的 bin 键对得上", () => {
    const native = resolveAliasBin("@typescript/native", ROOT);
    const ts6 = resolveAliasBin("typescript", ROOT);
    expect(native.ok, "主面入口解析不到").toBe(true);
    expect(ts6.ok, "另一套入口解析不到").toBe(true);
    const a = native.ok ? native.entry : "";
    const b = ts6.ok ? ts6.entry : "";
    expect(a).not.toBe("");
    expect(a).not.toBe(b);
    expect(native.ok ? native.bin : "").toBe("tsc");
    expect(ts6.ok ? ts6.bin : "").toBe("tsc6");
  });

  it("没装的包 ⇒ 说清原因，不返回一个空入口", () => {
    const got = resolveAliasBin("no-such-package-for-dual-ts", ROOT);
    expect(got.ok).toBe(false);
    expect(got.ok ? "" : got.reason).toContain("no-such-package-for-dual-ts");
  });
});

describe("compare：差集为空才退 0，没跑起来退 2", () => {
  const okResolve = (dep: string) => ({
    ok: true as const,
    entry: `/entry-${dep}.mjs`,
    bin: dep === "@typescript/native" ? "tsc" : "tsc6",
    version: "x",
  });

  it("两侧同一份诊断 ⇒ 退 0 且 parity 为真", () => {
    const got = compare({
      resolve: okResolve,
      run: () => spawnReading({ status: 1, stdout: "a.ts(1,2): error TS1003: x\n" }),
    });
    expect(got.code).toBe(0);
    expect(got.result?.["parity"]).toBe(true);
  });

  it("两侧诊断不同 ⇒ 退 1 并逐条点名", () => {
    let call = 0;
    const got = compare({
      resolve: okResolve,
      run: () => {
        call += 1;
        return call === 1
          ? spawnReading()
          : spawnReading({ status: 1, stdout: "a.ts(1,2): error TS2532: x\n" });
      },
    });
    expect(got.code).toBe(1);
    expect(got.lines.join("\n")).toContain("a.ts:1:TS2532");
    expect(got.result?.["parity"]).toBe(false);
  });

  it("取不到入口 ⇒ 退 2（不报成「差集为空」）", () => {
    const got = compare({
      resolve: (dep: string) => ({ ok: false as const, reason: `${dep} 没装` }),
      run: () => spawnReading(),
    });
    expect(got.code).toBe(2);
    expect(got.result).toBeNull();
  });

  it("子进程没起来 ⇒ 退 2", () => {
    const got = compare({
      resolve: okResolve,
      run: () =>
        spawnReading({
          status: null,
          error: Object.assign(new Error("ENOENT"), { code: "ENOENT" }),
        }),
    });
    expect(got.code).toBe(2);
  });
});
