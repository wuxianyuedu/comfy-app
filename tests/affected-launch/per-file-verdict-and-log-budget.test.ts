// 受影响用例启动器的判据（原 `tests/hook-affected-launch.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：第 2 遍按文件判决、装载失败、日志预算。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isLaunchFailureShaped } from "../../scripts/affected-tests/affected-launch-load-retry.mjs";
import { runChunk } from "../../scripts/affected-tests/run-affected-tests.mjs";
import {
  announceQuiet,
  reporterArgs,
  resolveQuiet,
} from "../../scripts/affected-tests/affected-launch-log-budget.mjs";
import {
  fileListReport,
  MAX_LISTED,
} from "../../scripts/affected-tests/affected-launch-file-list.mjs";
import { cFileXmlName, failingSuiteTextsFromJunit } from "../../scripts/gates/precommit-timing.mjs";
import {
  classifyRetry,
  mergePerFileReads,
} from "../../scripts/affected-tests/affected-launch-retry-verdict.mjs";
import { LAUNCHER_PATH, FULL_RUN_PATH, captureStderr } from "../helpers/affected-launch-fixtures";

describe("第 2 遍的判决按文件分开（超时不替同块里的真红挡箭）", () => {
  const CHUNK = ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"];
  const TIMEOUT_BODY = "Error: Test timed out in 30000ms.";
  const ASSERT_BODY = "AssertionError: expected 3 to be 4";
  const TIMEOUT = { status: 1, output: TIMEOUT_BODY };
  const REAL_RED = { status: 1, output: ASSERT_BODY };
  const GREEN = { status: 0, output: "Test Files 1 passed" };
  const settledLow = () => Promise.resolve({ settled: true, load: 0.3, waitedMs: 900 });

  /** 带失败文本的 suite —— 分档靠的就是这段文本，空 body 等于「认不出自己」。 */
  const suiteWith = (name: string, failures: number, text: string) =>
    `<testsuite name="${name}" tests="1" failures="${failures}" errors="0" time="0.4">` +
    `<testcase name="t1"><failure message="boom">${text}</failure></testcase>` +
    `</testsuite>`;

  /** 某一遍的 junit 落到账本里该落的那个文件（布局由 `cFileXmlName` 那一侧拥有）。 */
  function writeXml(dir: string, attempt: number, body: string) {
    writeFileSync(
      cFileXmlName(dir, 0, attempt),
      `<?xml version="1.0" encoding="UTF-8" ?>\n<testsuites name="vitest tests">${body}</testsuites>\n`,
    );
  }

  /** 第 1 遍的读数：`fails` 里点名的那些文件算失败（复跑面由它决定）。 */
  const firstFails = (...fails: Array<string>) =>
    CHUNK.map((f) => suiteWith(f, fails.includes(f) ? 1 : 0, fails.includes(f) ? "x" : "")).join(
      "",
    );

  /** 按次序回放结果的假 spawn，同时把每次的清单记下来（补跑发生过没有要看它）。 */
  function scripted(results: Array<{ output: string; status: number }>) {
    const lists: Array<Array<string>> = [];
    return {
      lists,
      spawn: (_entry: string, args: Array<string>) => {
        const at = Math.min(lists.length, results.length - 1);
        lists.push(args.filter((a) => String(a).endsWith(".test.ts")));
        return results[at]!;
      },
    };
  }

  it("负控制：一份超时 + 一份真断言红 ⇒ 退 1 并点名那一份（旧实现这里退 0）", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-verdict-"));
    try {
      writeXml(dir, 1, firstFails("tests/a.test.ts", "tests/b.test.ts"));
      writeXml(
        dir,
        2,
        suiteWith("tests/a.test.ts", 1, TIMEOUT_BODY) +
          suiteWith("tests/b.test.ts", 1, ASSERT_BODY),
      );
      const { value: code, text } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: () => ({
            status: 1,
            output: `${TIMEOUT_BODY}\n${ASSERT_BODY}`,
          }),
          settle: settledLow,
        }),
      );
      expect(code, "真红被同块里的超时一起降级成「未校验」").toBe(1);
      expect(text).toContain("tests/b.test.ts");
      /* 那句「不是负载假红」必须落在点名之后，读的人才知道该查哪一份。 */
      expect(text).toContain("这不是负载假红");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("每份都只是超时 ⇒ 未校验放行，名单只有那两份（c 第一遍就绿，不在里面）", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-verdict-"));
    try {
      writeXml(dir, 1, firstFails("tests/a.test.ts", "tests/b.test.ts"));
      writeXml(
        dir,
        2,
        suiteWith("tests/a.test.ts", 1, TIMEOUT_BODY) +
          suiteWith("tests/b.test.ts", 1, "Timeout waiting for worker to respond"),
      );
      const unverified: Array<Array<string>> = [];
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: () => TIMEOUT,
          settle: settledLow,
          onUnverified: (files: Array<string>) => unverified.push([...files]),
        }),
      );
      expect(code).toBe(0);
      expect(unverified).toEqual([["tests/a.test.ts", "tests/b.test.ts"]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("第 2 遍的读数认不出自己 ⇒ 逐文件补跑；补跑是断言红就退 1", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-verdict-"));
    try {
      writeXml(dir, 1, firstFails("tests/a.test.ts"));
      /* 没有第 2 遍的 junit（拿不到 / 形状不认识）⇒ 只能一份一次跑。 */
      const s = scripted([TIMEOUT, TIMEOUT, REAL_RED]);
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: s.spawn,
          settle: settledLow,
        }),
      );
      expect(s.lists).toHaveLength(3);
      expect(s.lists[2]).toEqual(["tests/a.test.ts"]);
      expect(code).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("补跑里自己通过的那一份，不许留在「未校验」名单里", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-verdict-"));
    try {
      writeXml(dir, 1, firstFails("tests/a.test.ts", "tests/b.test.ts"));
      const s = scripted([TIMEOUT, TIMEOUT, GREEN, TIMEOUT]);
      const unverified: Array<Array<string>> = [];
      const { value: code } = await captureStderr(() =>
        runChunk(CHUNK, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: s.spawn,
          settle: settledLow,
          onUnverified: (files: Array<string>) => unverified.push([...files]),
        }),
      );
      expect(code).toBe(0);
      /* a 补跑就绿了：它既不是超时也不是真红，点名它就是谎报覆盖面。 */
      expect(unverified).toEqual([["tests/b.test.ts"]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("认不出的份数超过补跑上限 ⇒ 退 2：不是绿也不是红，且不冒充「整块只是超时」", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "c-verdict-"));
    const nine = Array.from({ length: 9 }, (_unused, i) => `tests/n${i}.test.ts`);
    try {
      writeXml(dir, 1, nine.map((f) => suiteWith(f, 1, "x")).join(""));
      const s = scripted([TIMEOUT, TIMEOUT]);
      const { value: code, text } = await captureStderr(() =>
        runChunk(nine, {
          entry: "vitest.mjs",
          junitDir: dir,
          chunkId: 0,
          spawn: s.spawn,
          settle: settledLow,
        }),
      );
      expect(code).toBe(2);
      expect(text).toContain("分不出");
      /* 超过上限就停：不再花 9 次进程启动去换那份读数。 */
      expect(s.lists).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("分档的纯函数侧：三种结论互不合并，读不出来的那份归 unknown", () => {
    const read = [
      { name: "tests/a.test.ts", body: TIMEOUT_BODY },
      { name: "tests/b.test.ts", body: ASSERT_BODY },
    ];
    const both = classifyRetry({
      files: ["tests/a.test.ts", "tests/b.test.ts"],
      readSuites: read,
    });
    expect(both.kind).toBe("hard-fail");
    expect(both.hardFail).toEqual(["tests/b.test.ts"]);
    expect(
      classifyRetry({
        files: ["tests/a.test.ts", "tests/z.test.ts"],
        readSuites: read,
      }).kind,
    ).toBe("unattributed");
    /* 补跑之后：unknown 被并掉，而补跑绿的那份进 green、不进任何红 / 超时档。 */
    const merged = mergePerFileReads(
      classifyRetry({
        files: ["tests/a.test.ts", "tests/z.test.ts"],
        readSuites: read,
      }),
      [{ file: "tests/z.test.ts", status: 0, output: "" }],
    );
    expect(merged.kind).toBe("unverified");
    expect(merged.green).toEqual(["tests/z.test.ts"]);
    expect(merged.unknown).toEqual([]);
  });

  it("junit 里失败文本读得出来源（形状假设钉住：每个文件一个 testsuite）", () => {
    const suites = failingSuiteTextsFromJunit(
      `<testsuites name="vitest tests">${suiteWith(
        "tests/a.test.ts",
        1,
        ASSERT_BODY,
      )}${suiteWith("tests/c.test.ts", 0, "")}</testsuites>`,
    );
    expect(suites.map((s: { name: string }) => s.name)).toEqual(["tests/a.test.ts"]);
    expect(suites[0]!.body).toContain("AssertionError");
  });
});

/* ── 「没跑起来」与「跑起来但红了」必须是两件事 ─────────────────────────────────
 * 现场（平台 `受影响用例`）：一串 `Error:` 加一段 `AggregateError`、一条断言没红，格子却非零退出 —— 于是「依赖
 * 没装上 / worker 起不来」被写成「这次改动有回归」，被拦的人照着查一件没发生的事。这一档下一动作与真红相反
 * （真红修代码、一次不复跑；装载失败修环境），所以必须单独成档退 2（未判定）而非退 1。 */
describe("第 1 遍就没跑起来（装载 / 运行时级错误）", () => {
  const AGGREGATE = {
    status: 1,
    output:
      "Error: Cannot find module 'vitest'\n" +
      "    at Module._resolveFilename (node:internal/modules/cjs/loader:1234:15)\n" +
      "AggregateError: all promises were rejected\n" +
      "    at Function.allSettled (<anonymous>)\n",
  };
  const GREEN = { status: 0, output: "Test Files 2 passed" };
  const CHUNK = ["tests/a.test.ts", "tests/b.test.ts"];

  /** 起一次 `runChunk` 并把 stderr 收在手里（与上面那节同一个抓取通道）。 */
  async function runWith(
    results: Array<{ output: string; status: number }>,
    extra: Partial<Parameters<typeof runChunk>[1]> = {},
  ) {
    const calls: Array<Array<string>> = [];
    const seen: Array<string> = [];
    const { value: code, text } = await captureStderr(() =>
      runChunk(CHUNK, {
        entry: "vitest.mjs",
        spawn: (_entry: string, args: Array<string>) => {
          calls.push(args);
          return results[Math.min(calls.length - 1, results.length - 1)]!;
        },
        settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 0 }),
        onAttempt: (r: { outcome: string }) => seen.push(r.outcome),
        ...extra,
      }),
    );
    return { code, text, calls, seen };
  }

  it("指纹认得 AggregateError / 模块找不到 / 原生模块版本不符", () => {
    expect(isLaunchFailureShaped(AGGREGATE.output)).toBe(true);
    expect(isLaunchFailureShaped("Error: Cannot find package 'x'")).toBe(true);
    expect(
      isLaunchFailureShaped("ERR_DLOPEN_FAILED: was compiled against a different Node.js version"),
    ).toBe(true);
    expect(isLaunchFailureShaped("No test files found, exiting with code 1")).toBe(true);
  });

  it("**真断言红优先**：栈里带 AggregateError 的断言失败不许被读成环境问题", () => {
    /* 放行一条真回归比多查一次环境贵得多 —— 所以这一条是「宁可误判成真红」的方向。 */
    expect(isLaunchFailureShaped("AssertionError: expected 3 to be 4\nError: AggregateError")).toBe(
      false,
    );
  });

  it("装载失败 ⇒ 退 2（未判定，不是红）、一次都不复跑、下一动作指向环境", async () => {
    const { code, text, calls, seen } = await runWith([AGGREGATE, GREEN]);
    expect(code, "把「没跑起来」读成红，就是让提交的人去查一件没发生的事").toBe(2);
    expect(calls, "同样的环境再跑一遍没有任何意义").toHaveLength(1);
    expect(seen).toEqual(["launch-failed"]);
    expect(text).toContain("没跑起来");
    expect(text).toContain("pnpm install");
    expect(text).toContain("npm_config_");
    /* 不许把它说成用例红。 */
    expect(text).not.toContain("真红");
  });

  it("收尾的账把「没跑起来」与「复跑」分开念（不许为一次没发生的等待报账）", async () => {
    const { text } = await runWith([AGGREGATE]);
    /* 只跑了一档，没有复跑 ⇒ 那段「等待与复跑账」不该出现（它一块都没复跑）。 */
    expect(text).not.toContain("本次的等待与复跑账");
  });
});

/* ── 日志预算：平台那一格只换 reporter，不动判据 ────────────────────────────────
 * 平台单次构建日志硬上限 102400 字节，超了只留 `The log length exceeds the limit(102400)` 且保留尾部 —— 被截掉
 * 的恰是开头（跑了哪些、哪份失败）。而 `vitest run` 默认 reporter 逐个文件打一行，一跑 100+ 行是常态。 */
describe("日志预算：quiet 档换 reporter，但清单要单独念", () => {
  it("没置 ⇒ 一个字都不加（本地人跑时要看逐文件清单）", () => {
    expect(resolveQuiet(undefined)).toEqual({ quiet: false, note: null });
    expect(resolveQuiet("")).toEqual({ quiet: false, note: null });
    expect(reporterArgs(false)).toEqual([]);
  });

  it("置 1 ⇒ dot（每行几十个点，失败明细与原文照样打）", () => {
    expect(resolveQuiet("1").quiet).toBe(true);
    expect(reporterArgs(true)).toEqual(["--reporter=dot"]);
  });

  it("「quiet 了没有」必须在日志里读得回来（它没生效的表现是「日志又超长」）", () => {
    /* 这一档没生效时**不报错**：表现是平台日志又被截断，而那时读的人只会看到
     * `The log length exceeds the limit` —— 正是这一档要治的病。所以「用的哪个
     * reporter」必须是一句读得到的话，不能只存在于代码里（§11.23）。 */
    const said: Array<string> = [];
    expect(announceQuiet("1", (t) => said.push(t))).toBe(true);
    expect(said.join("")).toContain("dot");
    const off: Array<string> = [];
    expect(announceQuiet(undefined, (t) => off.push(t))).toBe(false);
    expect(off.join("")).toContain("默认");
    /* 两档的话术必须**读得出区别**（否则这一格在日志里等于没有）。 */
    expect(said.join("")).not.toContain("默认");
    expect(off.join("")).not.toContain("dot");
  });

  it("非法值按不 quiet 办并提醒（不静默降级）", () => {
    for (const raw of ["0", "true", "yes"]) {
      const r = resolveQuiet(raw);
      expect(r.quiet, `${raw} 不该被读成 quiet`).toBe(false);
      expect(r.note).toContain("只换 reporter");
    }
  });

  it("quiet 真的接进了**两遍**（复跑那一遍的打印量更大）", async () => {
    const TIMEOUT = { status: 1, output: "Error: Test timed out in 30000ms." };
    const GREEN = { status: 0, output: "Test Files 1 passed" };
    const calls: Array<Array<string>> = [];
    await captureStderr(() =>
      runChunk(["tests/a.test.ts"], {
        entry: "vitest.mjs",
        quiet: true,
        spawn: (_e: string, args: Array<string>) => {
          calls.push(args);
          return calls.length === 1 ? TIMEOUT : GREEN;
        },
        settle: () => Promise.resolve({ settled: true, load: 0.1, waitedMs: 0 }),
      }),
    );
    expect(calls).toHaveLength(2);
    for (const args of calls) {
      expect(args).toContain("--reporter=dot");
    }
  });

  /* ── 「跑了哪些用例」这一格（quiet 档的代价） ───────────────────────────────
   * 现场（业主报的）：平台那一格只剩 `Tests 1116 passed (1116)` 这类总数、一个文件名都没有（`dot` 只打点）。
   * 而清单最前面的 103 份固定清单（`fixed-structural-tests.mjs`）才是「这次守的到底是什么」的答案。 */

  it("不 quiet ⇒ 一个字都不打（默认 reporter 已经逐文件打过了）", () => {
    /* 重复打印是反方向的：这一档（不 quiet）是本地人跑，日志不是瓶颈；
     * 而 quiet 那一档开它的理由正是「日志预算不够」。 */
    expect(fileListReport(["tests/a.test.ts"], { quiet: false })).toBe("");
  });

  it("quiet ⇒ 逐份列出清单，且明说这行是「跑了哪些」的唯一出处", () => {
    const text = fileListReport(["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"], {
      quiet: true,
    });
    expect(text).toContain("本次清单：3 份用例");
    for (const f of ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts"]) {
      expect(text).toContain(f);
    }
    /* 「为什么只有这几行」必须读得回来（§11.23：写了没有读者等于没写）。 */
    expect(text).toContain("唯一出处");
  });

  it("超封顶 ⇒ 截断并**念出来**（「少打一份」不许长得像「少跑一份」）", () => {
    const files = Array.from({ length: 5 }, (_, i) => `tests/t${i}.test.ts`);
    const text = fileListReport(files, { quiet: true, max: 2 });
    expect(text).toContain("本次清单：5 份用例");
    expect(text).toContain("tests/t0.test.ts");
    expect(text).toContain("tests/t1.test.ts");
    expect(text).not.toContain("tests/t2.test.ts");
    expect(text).toContain("另有 3 份未列出");
  });

  it("封顶是 200（比本仓常态的增量面大，只有异常大的改动面才截断）", () => {
    expect(MAX_LISTED).toBeGreaterThanOrEqual(150);
    const files = Array.from({ length: MAX_LISTED + 1 }, () => "tests/x.test.ts");
    expect(fileListReport(files, { quiet: true })).toContain("另有 1 份未列出");
  });

  it("空清单不许静默（它在这条链上本来就被守卫拦掉了）", () => {
    expect(fileListReport([], { quiet: true })).toContain("0 份");
  });

  it("清单那一跳真的接进了增量档，且打的是**送进 vitest 的**那份清单", () => {
    /* 形状那一面由用例守着（`main` 会起真 vitest，不在单测里跑）：判的是「打了」与
     * 「打的是送进 vitest 的清单」两件事 —— 换成别的变量名就会读到一份「看起来也列了
     * 东西」的清单，而那一份与真跑的清单可以完全不同步。变量名是 `segFiles`
     * （那次改动 起：段开关下它是**本段**实际送进 vitest 的那份，两档逐字同义）。 */
    const launcher = readFileSync(LAUNCHER_PATH, "utf8");
    expect(launcher).toMatch(/fileListReport\(segFiles, \{ quiet \}\)/);
    /* `--full` 那一档没有清单可列（vitest 自己收集），但也不许静默：
     * 「这一档本来就不列」与「列清单这件事坏了」必须读得出区别。正文住在 `FULL_RUN_PATH`
     * （那次改动 起），所以按真实落点读。 */
    expect(readFileSync(FULL_RUN_PATH, "utf8")).toMatch(/全量档由 vitest 自行收集，故不逐份列出/);
  });
});

/* ── 「每份跑了多久」这一格（那次改动 第二笔）──────────────────────────
 * 现场（业主第二问）：清单能读到 108 行文件名了，却一个时长都没有 —— 用时其实一直在 junit 里（`junitReportArgs`
 * 让 vitest 写的就是它），只是躺在账本目录、跑完就删，而读它的钩子收尾账在平台那格没有出口。 */
