/** 「拿不到测量」既不许被报成「四侧不一致」，也不许被当成绿（规范 §13.6.4.1 / 审查台账 R11-01）。立案：
 * 一笔**纯文档**提交被 `check-app-port-vectors.cjs` 报 `spawnSync python3 ETIMEDOUT`，钩子后就地复跑退 0 ——
 * 那不是内容红，是没拿到测量。第二刀口径「让第二遍测量自己的形态说话」（不看 `os.loadavg()`，Windows 恒 0）：
 * 首遍超时 ⇒ 再取证一次并按第二遍判；两遍都超时 ⇒「未校验」放行但点名；`missing` ⇒ 同样放行并明说「四侧
 * 只答三侧」；探测到但 `--version` 非零（`malformed`）⇒ **不是** `missing`（#1941：旧实现把它永久退出比对）。 */
import { readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { isPlainRecord } from "../src/lib/is-record";
import { normalizeControlFlow } from "./helpers/source-shape";

/** require 进来的 CJS 模块导出面（下面三个函数）。 */
type JudgeModule = {
  decidePythonVerdict: (
    first: Measure,
    second: Measure | null,
  ) => { problems: Array<string>; unverified: Array<string> };
  isTimeoutLike: (e: unknown) => boolean;
  probeCommand: (cmd: string, args: Array<string>) => ProbeState;
};

/** require 的结果是 any：先按导出面逐个校验函数是否在场，再收成类型。 */
function isJudgeModule(v: unknown): v is JudgeModule {
  return (
    isPlainRecord(v) &&
    typeof v["decidePythonVerdict"] === "function" &&
    typeof v["isTimeoutLike"] === "function" &&
    typeof v["probeCommand"] === "function"
  );
}

/**
 * 需要 POSIX 执行语义的用例开关：要写 `#!/bin/sh` 假命令并 `chmod` 出执行位，而 Windows 上 libuv 不解析
 * shebang、`chmodSync` 不存执行位 ⇒ 探到 `missing`，红的形状与「判据写错」逐字同形。立案 ISSUE #1959：
 * 此前**没有**守卫，Linux 平台池一直绿所以没人发现它只在 POSIX 成立；换自托管 Windows 节点后当场红，
 * 证明的正是「这条判据在 Windows 上从没被执行过」。与 `tests/dev-launcher-toolchain-gate.test.ts` 同一别名约定。 */
const needsPosixExec = it.skipIf(process.platform === "win32");

/* 形态断言的对象是这个脚本的**控制流**，不是括号 —— 先过归一化，
 * oxlint `curly` 给单语句体补 `{}` 才不会把断言打成「判据写错了」。 */
const SCRIPT_SOURCE = normalizeControlFlow(
  readFileSync(path.resolve(__dirname, "../scripts/gates/check-app-port-vectors.cjs"), "utf8"),
  "check-app-port-vectors.cjs",
);
// 判据脚本是 CJS（`@ts-nocheck`），require 进来的模块形状用守卫读，不用断言。
// oxlint-disable-next-line typescript/no-require-imports, typescript/no-var-requires -- 测试加载 CJS 判据模块
const required: unknown = require("../scripts/gates/check-app-port-vectors.cjs");

if (!isJudgeModule(required)) {
  throw new Error("check-app-port-vectors.cjs 的导出面不对");
}
const judge = required;

/**
 * 命令探测的四态（`probeCommand` 的返回）。第四档 `present-but-nonzero` 是补上的：旧实现只有三档，
 * 把「命令起来了、只是 `--version` 非零退出」静默归进 `missing` ⇒ Python 侧被以「探测不到 Python」的
 * 名义退出四侧比对，而那句话是假的。
 */
type ProbeState = "ok" | "timeout" | "missing" | "present-but-nonzero";

/** 一趟取证的返回形状（`measurePythonOnce` 的结果，也是本文件的输入夹具）。 */
type Measure = {
  problems: Array<string>;
  python: string | null;
  state: "answered" | "timeout" | "missing" | "malformed";
};

const answered = (problems: Array<string> = []): Measure => ({
  state: "answered",
  python: "python3",
  problems,
});
const timeout = (): Measure => ({
  state: "timeout",
  python: "python3",
  problems: [],
});
const missing = (): Measure => ({
  state: "missing",
  python: null,
  problems: [],
});
const malformed = (): Measure => ({
  state: "malformed",
  python: "python",
  problems: [],
});

describe("超时形状识别（execFileSync 带 timeout 的两种落法都要认）", () => {
  it("code=ETIMEDOUT 与 message 里带 ETIMEDOUT 都算「没拿到测量」", () => {
    expect(judge.isTimeoutLike({ code: "ETIMEDOUT", message: "spawnSync python3" })).toBe(true);
    // 实测那一发的报错形态：code 不在顶层，只在 message 里
    expect(judge.isTimeoutLike({ message: "spawnSync python3 ETIMEDOUT" })).toBe(true);
    expect(
      judge.isTimeoutLike({
        message: "Command failed: timed out after 30000ms",
      }),
    ).toBe(true);
  });

  it("真的执行失败 / 命令不存在都不算超时（否则真红会被读成「未校验」而放过去）", () => {
    expect(judge.isTimeoutLike({ code: "ENOENT", message: "python3 not found" })).toBe(false);
    expect(
      judge.isTimeoutLike({
        code: 1,
        message: "Python 侧自检未通过：MISMATCH a ≠ b",
      }),
    ).toBe(false);
    expect(judge.isTimeoutLike(null)).toBe(false);
    expect(judge.isTimeoutLike(undefined)).toBe(false);
  });
});

describe("命令探测分四态，不许糊成布尔", () => {
  it("不存在的命令报 missing（而不是 timeout）", () => {
    expect(judge.probeCommand("definitely-not-a-real-binary-xyz", ["--version"])).toBe("missing");
  });

  /* 「没有执行位」是**权限位**语义，而 Windows 的文件系统没有执行位（`chmodSync`
   * 在那里是空操作），于是这条夹具在 Windows 上测的不是同一件事：无扩展名的文件会被
   * `CreateProcess` 当作 `….exe` 去找、得到 ENOENT，判出的 `missing` 是巧合而不是
   * 被测形态。判据本身（EACCES 归 missing 的口径）由 `probeCommand` 的源码与
   * `scripts/gates/check-app-port-vectors.cjs` 的注释持有，平台分叉只此一处。 */
  needsPosixExec(
    "没有执行位的文件同样归 missing（拿不到回答，下一步动作与「没有文件」同一件）",
    () => {
      const noexec = path.join(os.tmpdir(), `app-port-probe-noexec-${process.pid}`);
      writeFileSync(noexec, "#!/bin/sh\nexit 0\n");
      chmodSync(noexec, 0o644);
      try {
        expect(judge.probeCommand(noexec, ["--version"])).toBe("missing");
      } finally {
        rmSync(noexec, { force: true });
      }
    },
  );

  /* 这一格**不** skip：它判「命令在、只是非零退出」，该形态 Windows 上也存在 —— 缺的只是「用 POSIX 才
   * 有的夹具造出来」。探针取**跑测试自己的那个 Node**（`process.execPath`）并用 `-e` 立刻退 3，两平台同形。
   * 刻意不用带 shebang 的临时脚本：那份夹具的前提是 POSIX 内核认 shebang，而 Windows `CreateProcess` 不认
   * （无扩展名文件当 `…​.exe` 去找 ⇒ `ERROR_FILE_NOT_FOUND` ⇒ libuv `ENOENT` ⇒ 判 `missing`），实测自托管节点正是这样红。 */
  it("命令在、只是非零退出 ⇒ present-but-nonzero，**不许**糊成 missing（ISSUE #1941）", () => {
    /* 真实形态：`execFileSync` 对这种失败给的是 `status !== 0` 而 `error.code === undefined`，
     * 与「命令不存在」的 `ENOENT` 完全不是一回事。旧实现只分「超时 / 其余」，
     * 于是这一格被读成「这台机器没有 Python」—— 一句假话，且给出的下一步动作也是错的。 */
    expect(judge.probeCommand(process.execPath, ["-e", "process.exit(3)"])).toBe(
      "present-but-nonzero",
    );
  });

  it("真的存在的解释器仍是 ok（四态没有把正常路径收窄）", () => {
    // python3 不在 PATH 上时这一格不成立 —— 那是机器的形状，不是判据的形状，
    // 所以只在探到 ok 时断言，没探到就跳过。
    if (judge.probeCommand("python3", ["--version"]) !== "ok") {
      return;
    }
    expect(judge.probeCommand("python3", ["--version"])).toBe("ok");
  });
});

describe("两遍取证的判决（decidePythonVerdict 全网格）", () => {
  it("第二遍答上了且没有不一致 ⇒ 绿，且**不留**未校验（不许把已取证的一侧继续点名）", () => {
    expect(judge.decidePythonVerdict(timeout(), answered())).toEqual({
      problems: [],
      unverified: [],
    });
  });

  it("第一遍答上了时第二遍根本不该参与（second=null 用第一遍说话）", () => {
    expect(judge.decidePythonVerdict(answered(), null)).toEqual({
      problems: [],
      unverified: [],
    });
  });

  it("真不一致进 problems，且**不许**同时被写成未校验（那会把红洗成「没测」）", () => {
    const bad = answered(["Python 侧自检未通过：MISMATCH a ≠ b"]);
    const out = judge.decidePythonVerdict(timeout(), bad);
    expect(out.problems).toEqual(["Python 侧自检未通过：MISMATCH a ≠ b"]);
    expect(out.unverified).toEqual([]);
  });

  it("两遍都只是超时 ⇒ 未校验一条、problems 为空（放行靠的是这一格不为空时不判红）", () => {
    const out = judge.decidePythonVerdict(timeout(), timeout());
    expect(out.problems).toEqual([]);
    expect(out.unverified).toHaveLength(1);
    expect(out.unverified[0]).toContain("两遍");
    expect(out.unverified[0]).toContain("拿不到测量");
    // 话术里必须把它与「四侧不一致」明确分开 —— 那正是当初误导人的那一句。
    expect(out.unverified[0]).toContain("不是「四侧推导不一致」");
  });

  it("只跑了一趟（second=null）而它是超时 ⇒ 仍然报「没拿到测量」，不许当绿", () => {
    const out = judge.decidePythonVerdict(timeout(), null);
    expect(out.problems).toEqual([]);
    expect(out.unverified).toHaveLength(1);
  });

  it("missing ⇒ 未校验并点名「四侧实际只答了三侧」—— 这一格以前是静默跳过", () => {
    const out = judge.decidePythonVerdict(missing(), null);
    expect(out.problems).toEqual([]);
    expect(out.unverified).toHaveLength(1);
    expect(out.unverified[0]).toContain("没有取证");
    expect(out.unverified[0]).toContain("三侧");
    // 不许把「探测不到」说成超时：两种话术的下一动作不同（装 Python vs 换台闲机器复跑）。
    expect(out.unverified[0]).toContain("**不是**超时");
  });

  it("第一遍超时、第二遍变成探测不到 ⇒ 报那句诚实的话（第二遍的回答优先于第一遍的形态）", () => {
    const out = judge.decidePythonVerdict(timeout(), missing());
    expect(out.unverified[0]).toContain("探测不到");
    expect(out.unverified[0]).not.toContain("两遍都没有");
  });

  it("malformed ⇒ 未校验一条，且话术**不许**说成「机器上没装 Python」（ISSUE #1941）", () => {
    const out = judge.decidePythonVerdict(malformed(), null);
    expect(out.problems).toEqual([]);
    expect(out.unverified).toHaveLength(1);
    expect(out.unverified[0]).toContain("存在");
    // 两种形态的下一动作不同（装 Python vs 换探测方式），糊成一档等于把后者指错方向。
    expect(out.unverified[0]).toContain("**不是**没装 Python");
    expect(out.unverified[0]).toContain("三侧");
    // 也不许把它读成超时：那会触发「再取一遍」这条不该走的路径。
    expect(out.unverified[0]).toContain("**不是**超时");
    expect(out.unverified[0]).not.toContain("两遍都没有");
  });

  it("malformed 与 missing 必须给出不同的话术（同一句 = 又一次糊档）", () => {
    expect(judge.decidePythonVerdict(malformed(), null).unverified[0]).not.toBe(
      judge.decidePythonVerdict(missing(), null).unverified[0],
    );
  });

  it("第二遍从 malformed 变成答上了 ⇒ 照第二遍判，不留未校验（放行只放行没取到证的那一格）", () => {
    expect(judge.decidePythonVerdict(malformed(), answered())).toEqual({
      problems: [],
      unverified: [],
    });
  });
});

describe("接线在位：复跑真的会发生，出口真的分两条", () => {
  it("第一遍是超时形态 ⇒ 当场再取一遍（不是给人留「请先隔离复跑」的作业）", () => {
    expect(SCRIPT_SOURCE).toMatch(
      /if \(first\.state === "timeout"\) \{[\s\S]{0,600}?second = measurePythonOnce\(pyChecker\);/,
    );
    // 复跑必须打日志：静默 sleep / 静默重试是本仓点名的坏形态。
    expect(SCRIPT_SOURCE).toMatch(
      /console\.log\(\s*\n?\s*"\[app-port-vectors\] Python 侧第一遍只是超时形态/,
    );
  });

  it("catch 里按形态分流：超时返回 timeout 态，真失败返回带 problems 的 answered 态", () => {
    /* 判的是「catch 里按形态分流、超时走 timeout 态」，不判 catch 绑定的名字：
     * 改名（unicorn/catch-error-name 那类）与这条语义无关，钉死名字会让它假红。 */
    expect(SCRIPT_SOURCE).toMatch(/if \(isTimeoutLike\(\w+\)\) return \{ state: "timeout"/);
    expect(SCRIPT_SOURCE).toMatch(/problems: \[\s*\n?\s*`Python 侧自检失败：/);
  });

  it("判决结果同时喂两条出口（problems 与 unverified 各走各的）", () => {
    expect(SCRIPT_SOURCE).toMatch(/const verdict = decidePythonVerdict\(first, second\);/);
    expect(SCRIPT_SOURCE).toMatch(/problems\.push\(\.\.\.verdict\.problems\);/);
    expect(SCRIPT_SOURCE).toMatch(
      /for \(const note of verdict\.unverified\) unverified\.push\(note\);/,
    );
  });

  it("纯未校验那一支：说「未完全取证（放行）」、点名、且**不再** exit 1", () => {
    const branch = SCRIPT_SOURCE.slice(
      SCRIPT_SOURCE.indexOf("if (problems.length === 0) {"),
      SCRIPT_SOURCE.indexOf('console.error("[app-port-vectors] 四语言端口推导一致性失败：")'),
    );
    expect(branch).toContain("未完全取证");
    expect(branch).toContain("（放行）");
    expect(branch).toContain("[未校验]");
    expect(branch).not.toContain("process.exit(1)");
    // 也不能冒充成绿：标题不许是那句「一致性 OK」。
    expect(branch).not.toContain("四语言端口推导一致性 OK");
  });

  it("真不一致那一支照旧拦（放宽只放宽了「没拿到测量」那一格）", () => {
    const tail = SCRIPT_SOURCE.slice(
      SCRIPT_SOURCE.indexOf('console.error("[app-port-vectors] 四语言端口推导一致性失败：")'),
    );
    /* 判红那一步现在是 `return 1`（`unicorn/no-process-exit` 清账批：`process.exit` 会截断
     * 未 flush 的 stdout），拦的语义不变 —— 这一段之后不会再掉进「一致性 OK」那一支。 */
    expect(tail).toContain("return 1");
    expect(tail).toContain("[未校验·附带]");
  });

  it("被 import 时不跑检查（否则用例一 require 就现场取证并可能 process.exit）", () => {
    // 归一化之后块括号没了，判的是那个条件本身（括号在不在不影响这条判据）。
    expect(SCRIPT_SOURCE).toMatch(/if \(require\.main === module\)/);
  });
});
