// 受影响用例启动器的判据（原 `tests/hook-affected-launch.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：隔离复跑的复跑面。
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runChunk } from "../../scripts/affected-tests/run-affected-tests.mjs";
import { wallClockBudget } from "../../scripts/affected-tests/affected-launch-wallclock.mjs";
import { cFileXmlName } from "../../scripts/gates/precommit-timing.mjs";
import { retryScope } from "../../scripts/affected-tests/affected-launch-retry-scope.mjs";
import { captureStderr } from "../helpers/affected-launch-fixtures";

describe("隔离复跑的复跑面（只重跑失败的那几份）", () => {
  const CHUNK = ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"];

  /** 写一份第 1 遍的 junit 读数到临时账本目录，返回该目录。 */
  function firstPassXml(dir: string, body: string): string {
    writeFileSync(
      cFileXmlName(dir, 0, 1),
      `<?xml version="1.0" encoding="UTF-8" ?>\n<testsuites name="vitest tests" tests="3">${body}</testsuites>\n`,
    );
    return dir;
  }
  const suite = (name: string, failures: number, errors = 0) =>
    `<testsuite name="${name}" tests="1" failures="${failures}" errors="${errors}" time="0.4"></testsuite>`;

  it("第 1 遍有 2 份失败 ⇒ 复跑面就是那 2 份（顺序按本块清单）", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-scope-"));
    try {
      firstPassXml(
        dir,
        suite("tests/c.test.ts", 1) + suite("tests/a.test.ts", 0, 1) + suite("tests/b.test.ts", 0),
      );
      const got = retryScope({ chunk: CHUNK, junitDir: dir, chunkId: 0 });
      expect(got.files).toEqual(["tests/a.test.ts", "tests/c.test.ts"]);
      expect(got.why).toContain("2/3");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("墙钟界已过 ⇒ 第二遍**根本没开**：退 2（未判定），名单只有复跑面", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-clock-"));
    try {
      firstPassXml(
        dir,
        suite("tests/a.test.ts", 1) + suite("tests/b.test.ts", 0) + suite("tests/c.test.ts", 1),
      );
      const TIMEOUT = {
        status: 1,
        output: "Error: Test timed out in 30000ms.",
      };
      const calls: Array<Array<string>> = [];
      const outcomes: Array<string> = [];
      const { value: code, text } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: (_entry: string, args: Array<string>) => {
            calls.push(args.filter((a) => a.endsWith(".test.ts")));
            return TIMEOUT;
          },
          settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 9999 }),
          stageBudget: { deadline: Date.now() - 1, budgetMs: 1 },
          onAttempt: (r) => outcomes.push(r.outcome),
        }),
      );
      /* 只起了一次进程 = 第二遍根本没开；界已过时连「等机器喘口气」都不该付 ——
       * 等来的那一遍本来就不会开。 */
      expect(calls, "界已过时第二遍一次都不许起").toHaveLength(1);
      expect(code).toBe(2);
      expect(outcomes).toEqual(["budget-skipped"]);
      expect(text).toContain("第 2 遍不开");
      /* 名单必须是复跑面那两份：第一遍就绿的 b 不许被写成没结论。 */
      expect(text).toContain("· tests/a.test.ts");
      expect(text).toContain("· tests/c.test.ts");
      expect(text).not.toContain("· tests/b.test.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("界买不起整块 ⇒ 仍先量一份（现场：整块估 32.4 分钟，那一份 0.4 秒）", async () => {
    /* 那次改动 的另一半：界落下时**连一次真实测量都没发生**。这里的假 spawn 让
     * 第 1 遍耗掉「16 分钟」（`stageBudget` 直接给一个已经过期的截止时刻），于是
     * 整块串行估 32.4 分钟必然买不起 —— 但那一份失败文件的隔离复跑必须照跑。 */
    const dir = mkdtempSync(path.join(tmpdir(), "c-probe-"));
    try {
      firstPassXml(dir, suite("tests/a.test.ts", 1));
      const TIMEOUT = {
        status: 1,
        output: "Error: Test timed out in 30000ms.",
      };
      const GREEN = { status: 0, output: "Test Files 1 passed" };
      const calls: Array<Array<string>> = [];
      const outcomes: Array<string> = [];
      /* 首遍墙钟由假 spawn 决定：`Date.now()` 在假进程里不会走，所以要让「整块估计」
       * （首遍 ×2）真的**大于**剩余量 —— 否则这一条测的是「界还够」那一支。 */
      let fakeNow = 0;
      const realNow = Date.now;
      Date.now = () => fakeNow;
      const { value: code, text } = await captureStderr(async () => {
        const p = runChunk(["tests/a.test.ts"], {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: (_entry: string, args: Array<string>) => {
            calls.push(args.filter((a) => a.endsWith(".test.ts")));
            /* 首遍「耗时」16 分钟（现场读数），第 2 遍只花 0.4 秒。 */
            fakeNow += calls.length === 1 ? 16 * 60_000 : 400;
            return calls.length === 1 ? TIMEOUT : GREEN;
          },
          settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 500 }),
          /* 还剩一点、但买不起整块（现场：剩 8.8 分钟、整块估 32.4 分钟）——
           * 预算在**首遍开始前**就起，首遍那 16 分钟从里面扣。截止时刻**不许**已经
           * 过去：那一档一份都不开，是另一条判点（与这条各判各的）。 */
          stageBudget: { deadline: 24.8 * 60_000, budgetMs: 1 },
          onAttempt: (r) => outcomes.push(r.outcome),
        });
        const out = await p;
        Date.now = realNow;
        return out;
      });
      /* 第 1 遍整块、第 2 遍**仍然起了一次**（只带那 1 份失败文件）。 */
      expect(calls, "买不起整块也要先量一份").toHaveLength(2);
      expect(calls[1]).toEqual(["tests/a.test.ts"]);
      expect(code).toBe(0);
      expect(outcomes).toEqual(["rerun-green"]);
      expect(text, "省掉的是什么必须说出口").toContain("逐文件补跑");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("界还够 ⇒ 第二遍照开（反向对照：这条判点不许退化成「永远不开」）", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-clock-"));
    try {
      firstPassXml(
        dir,
        suite("tests/a.test.ts", 1) + suite("tests/b.test.ts", 0) + suite("tests/c.test.ts", 1),
      );
      const TIMEOUT = {
        status: 1,
        output: "Error: Test timed out in 30000ms.",
      };
      const GREEN = { status: 0, output: "Test Files 2 passed" };
      const calls: Array<Array<string>> = [];
      const outcomes: Array<string> = [];
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: (_entry: string, args: Array<string>) => {
            calls.push(args.filter((a) => a.endsWith(".test.ts")));
            return calls.length === 1 ? TIMEOUT : GREEN;
          },
          settle: () => Promise.resolve({ settled: true, load: 0.2, waitedMs: 1000 }),
          stageBudget: wallClockBudget({
            startMs: Date.now(),
            budgetMs: 60 * 60 * 1000,
          }),
          onAttempt: (r) => outcomes.push(r.outcome),
        }),
      );
      expect(calls, "界够时必须照旧起第二遍").toHaveLength(2);
      expect(calls[1]).toEqual(["tests/a.test.ts", "tests/c.test.ts"]);
      expect(code).toBe(0);
      expect(outcomes).toEqual(["rerun-green"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("读数里的陌生路径不许进复跑面（它不属于这一块，跑它会改判据的分母）", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-scope-"));
    try {
      firstPassXml(dir, suite("tests/zzz.test.ts", 1) + suite("tests/b.test.ts", 1));
      expect(retryScope({ chunk: CHUNK, junitDir: dir, chunkId: 0 }).files).toEqual([
        "tests/b.test.ts",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("三种「读不出来」一律退回整块 —— 宁可多跑，也不许漏跑一份真失败的文件", () => {
    /* ① 不在钩子里跑（没有账本目录）。 */
    const noDir = retryScope({ chunk: CHUNK });
    expect(noDir.files).toEqual(CHUNK);
    expect(noDir.why).toContain("没有账本目录");

    const dir = mkdtempSync(path.join(tmpdir(), "c-scope-"));
    try {
      /* ② 文件没落盘。 */
      const missing = retryScope({ chunk: CHUNK, junitDir: dir, chunkId: 0 });
      expect(missing.files).toEqual(CHUNK);
      expect(missing.why).toContain("取不到");

      /* ③ 读到了却一份失败都没有：崩在 suite 之前 / reporter 没记上。
       *    这一档与「这次清单本来就这么点」逐字同形，所以只能按最贵的算。 */
      firstPassXml(dir, suite("tests/a.test.ts", 0) + suite("tests/b.test.ts", 0));
      const empty = retryScope({ chunk: CHUNK, junitDir: dir, chunkId: 0 });
      expect(empty.files).toEqual(CHUNK);
      expect(empty.why).toContain("没有");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("整条链：超时形态 ⇒ 第 2 遍只带失败那 1 份，且「未校验」点名的也是那 1 份", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-chain-"));
    try {
      firstPassXml(dir, suite("tests/a.test.ts", 1) + suite("tests/b.test.ts", 0));
      const TIMEOUT = {
        status: 1,
        output: "Error: Test timed out in 30000ms.\nIf this is a long-running test...",
      };
      const GREEN = { status: 0, output: "Test Files 1 passed" };
      const calls: Array<Array<string>> = [];
      const unverified: Array<Array<string>> = [];
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: (_entry: string, args: Array<string>) => {
            calls.push(args.filter((a) => a.endsWith(".test.ts")));
            return calls.length === 1 ? TIMEOUT : GREEN;
          },
          settle: () => Promise.resolve({ settled: true, load: 0.2, waitedMs: 1200 }),
          onUnverified: (files: Array<string>) => unverified.push([...files]),
        }),
      );
      expect(code).toBe(0);
      /* 第 1 遍是整块（判决还没发生），第 2 遍收窄到失败的那一份。 */
      expect(calls[0]).toEqual(CHUNK);
      expect(calls[1]).toEqual(["tests/a.test.ts"]);
      /* 没跑过第 2 遍的 b/c 不能被写成「未校验」—— 它们第一遍就绿了。 */
      expect(unverified).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("第 2 遍仍只是超时形态 ⇒ 点名的名单是复跑面，不是整块", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-chain-"));
    try {
      firstPassXml(dir, suite("tests/a.test.ts", 1) + suite("tests/b.test.ts", 0));
      const TIMEOUT = {
        status: 1,
        output: "Error: Test timed out in 30000ms.",
      };
      const unverified: Array<Array<string>> = [];
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: () => TIMEOUT,
          settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 800 }),
          onUnverified: (files: Array<string>) => unverified.push([...files]),
        }),
      );
      /* 未校验 ⇒ 放行（退 0），但名单必须只有那一份。 */
      expect(code).toBe(0);
      expect(unverified).toEqual([["tests/a.test.ts"]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/* ── 判决粒度：第 2 遍那份红要**按文件**分开（那次改动）──────────────────────
 * 复跑面早按文件了，判决却停在块级：`isTimeoutShaped(retry.output)` 读整块输出，「A 超时 + B 真断言红」被读成
 * 「只是超时形态」⇒ 退 0 ⇒ `ci-affected-tests.mjs` 原样透传成平台 success —— B 那次真红没人看见。下面判的就是这一型：
 * **同块里有一份真红时退码不许是 0**；第一条是负控制（旧实现下会绿）。 */
