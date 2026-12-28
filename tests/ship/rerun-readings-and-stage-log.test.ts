// ship 的取数判据（原 `tests/ship.test.ts` 第六批分片，用例体逐行搬移、不重排）：--rerun-ci 前置读数 + --stage-log。
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { runRerunCiStage } from "../../scripts/ship/ship-local.mjs";
import { main } from "../../scripts/ship/ship.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";

describe("--rerun-ci 前置读数（那次改动）：读数不是闸，推不推仍由人", () => {
  function preIo(
    opts: {
      builds?: Array<{ createTime?: string; event?: string; sha?: string; sn?: string }>;
      cnbOk?: boolean;
      headSha?: string;
      listUnreadable?: boolean;
      /** `get-build-status -v` 的应答（data 形状按平台原样给）。 */
      statusData?: unknown;
    } = {},
  ) {
    const seen: Array<string> = [];
    const log: Array<string> = [];
    const sha = opts.headSha ?? "abc123def4567890";
    const run = (cmd: string, args: Array<string>): FakeResult => {
      seen.push(`${cmd} ${args.join(" ")}`);
      if (cmd === "cnb") {
        const key = args.join(" ");
        if (key.includes("get-build-logs")) {
          if (opts.listUnreadable === true) {
            return { status: 1, stdout: "boom", stderr: "", error: null };
          }
          return {
            status: 0,
            stdout: JSON.stringify({ status: 200, data: opts.builds ?? [] }),
            stderr: "",
            error: null,
          };
        }
        if (key.includes("get-build-status")) {
          return {
            status: 0,
            stdout: JSON.stringify({ status: 200, data: opts.statusData ?? null }),
            stderr: "",
            error: null,
          };
        }
      }
      if (args[0] === "commit") {
        return { status: 0, stdout: "", stderr: "", error: null };
      }
      if (args[0] === "rev-parse") {
        return { status: 0, stdout: `${sha}\n`, stderr: "", error: null };
      }
      if (args[0] === "push") {
        return { status: 0, stdout: "", stderr: "", error: null };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const code = runRerunCiStage({
      up: { remote: "cnb" },
      branch: "feat/x",
      root: "G:/nowhere",
      log: (s: string) => log.push(s),
      run,
      relay: () => undefined,
      opt: { dryRun: false },
      slug: "o/r",
      cnbOk: opts.cnbOk ?? true,
    });
    return { code, log: log.join("\n"), seen };
  }

  const buildFor = (sn: string) => ({
    sn,
    sha: "abc123def4567890",
    event: "pull_request",
    createTime: "2026-11-07T12:52:00Z",
  });

  it("在跑的 build ⇒ 念「再推会为同一内容再派一条」，空提交照推、退码不变", () => {
    const { code, log, seen } = preIo({
      builds: [buildFor("cnb-x-1")],
      statusData: { status: "running" },
    });
    expect(log).toContain("在跑的 build（cnb-x-1 · status=running）");
    expect(log).toContain("先等它出终态");
    expect(seen.find((c) => c.includes("commit")) ?? "").toContain("--allow-empty");
    expect(code).toBe(0);
  });

  it("红的 build ⇒ 念终态、红在哪些格与「重跑不会改变 infra 故障」，并点名 --diagnose", () => {
    const { code, log } = preIo({
      builds: [buildFor("cnb-y-2")],
      statusData: {
        status: "error",
        pipelinesStatus: {
          "cnb-y-2-001": {
            id: "cnb-y-2-001",
            name: "质量门禁",
            stages: [
              { id: "prepare", name: "Prepare", status: "error" },
              { id: "stage-1", name: "受影响用例", status: "success" },
            ],
          },
        },
      },
    });
    expect(log).toContain("最近的 build 是红（cnb-y-2 · status=error · 红在：Prepare）");
    expect(log).toContain("重跑不会改变 infra 故障");
    expect(log).toContain("pnpm ship --diagnose cnb-y-2");
    expect(code).toBe(0);
  });

  it("被取消的那一跑 ⇒ 念「重跑正是对的动作」，不冒充红", () => {
    const { code, log } = preIo({
      builds: [buildFor("cnb-z-3")],
      statusData: { status: "cancelled" },
    });
    expect(log).toContain("被取消");
    expect(log).toContain("重跑正是对的动作");
    expect(code).toBe(0);
  });

  it("绿 build ⇒ 不在命中面，不出声；空提交照推", () => {
    const { code, log } = preIo({
      builds: [buildFor("cnb-g-4")],
      statusData: { status: "success" },
    });
    expect(log).not.toContain("前置读数：当前 head");
    expect(code).toBe(0);
  });

  it("cnb 不在 ⇒ 一句「没有执行者」，不冒充结论，照常执行", () => {
    const { code, log, seen } = preIo({ cnbOk: false });
    expect(log).toContain("前置读数没有执行者");
    expect(seen.some((c) => c.startsWith("cnb "))).toBe(false);
    expect(code).toBe(0);
  });

  it("构建列表取不到 ⇒ resolveBuildSn 念原因，无终态读数也不拦", () => {
    const { code, log } = preIo({ listUnreadable: true });
    expect(log).toContain("取不到 build 列表");
    expect(code).toBe(0);
  });

  it("归属不到（列表里没有这一笔的 pull_request 构建）⇒ 念原因，照常执行", () => {
    const { code, log } = preIo({ builds: [], statusData: { status: "success" } });
    expect(log).toContain("没找到 pull_request 构建");
    expect(log).not.toContain("前置读数：当前 head");
    expect(code).toBe(0);
  });
});

/**
 * `--stage-log`（那次改动）：绿跑里取「某一格到底念了什么」。① 按格名取正文并带完整日志行号（不必手工拼
 * `pipelineId` / `stageId`，拼错不报错、读到别格）；② 认不出 / 命中多格 ⇒ 2，且不替你挑一格；③ 只读，一条写动作
 * 不发；点了名就不再问构建列表；④ 缺格名 / 与写动作同行 ⇒ 2，且一条 build 命令都不发。
 */

describe("--stage-log：只读取某一格的日志正文（绿跑也能用）", () => {
  const GREEN_BUILD = {
    status: 200,
    data: {
      status: "success",
      pipelinesStatus: {
        "cnb-ggg-1k5q00001-001": {
          id: "cnb-ggg-1k5q00001-001",
          name: "质量门禁",
          status: "success",
          stages: [
            { status: "success", name: "Prepare", id: "prepare" },
            { status: "success", name: "受影响用例", id: "stage-9" },
            { status: "skipped", name: "API 文档生成与自检", id: "stage-27" },
          ],
        },
      },
    },
  };
  /* 两条流水线各有一格同名同 id：这是「不挑一个」那一支的样本（平台给的名字并不唯一）。 */
  const TWICE = {
    status: 200,
    data: {
      status: "success",
      pipelinesStatus: {
        "cnb-ggg-1k5q00001-001": {
          id: "cnb-ggg-1k5q00001-001",
          name: "质量门禁",
          status: "success",
          stages: [{ status: "success", name: "受影响用例", id: "stage-9" }],
        },
        "cnb-ggg-1k5q00001-002": {
          id: "cnb-ggg-1k5q00001-002",
          name: "每日档",
          status: "success",
          stages: [{ status: "success", name: "受影响用例", id: "stage-9" }],
        },
      },
    },
  };
  /* `content` 是**行数组**且带 ANSI：归一不收口就会念出 `[31mRUN…`，而行号要靠它数。 */
  const STAGE = {
    status: 200,
    data: {
      status: "success",
      duration: 470_000,
      error: "",
      content: [
        "\u001b[31m RUN v5.0.5\u001b[0m",
        " ✓ 缺键时念 pnpm env:init 5ms",
        "Finished, code: 0",
      ],
    },
  };

  function stageIo(opts: {
    build?: unknown;
    builds?: Array<unknown>;
    headSha?: string;
    stage?: unknown;
  }) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const ok = (stdout: string): FakeResult => ({
      status: 0,
      stdout,
      stderr: "",
      error: null,
    });
    const run = (cmd: string, args: Array<string>): FakeResult => {
      calls.push([cmd, ...args].join(" "));
      const key = args.join(" ");
      if (cmd === "cnb" && args[0] === "--version") {
        return ok("1.15.25");
      }
      if (cmd === "git" && key.includes("@{u}")) {
        return ok("");
      }
      if (cmd === "git" && key === "remote") {
        return ok("origin\n");
      }
      if (cmd === "git" && key.includes("symbolic-ref")) {
        return ok("refs/remotes/origin/master");
      }
      if (cmd === "git" && key.includes("--abbrev-ref")) {
        return ok("feat/x");
      }
      if (cmd === "git" && key.includes("rev-parse --verify --quiet")) {
        return ok("d02ec9");
      }
      if (cmd === "git" && key.includes("get-url")) {
        return ok("https://cnb.cool/moon-read/comfy-app-t3\n");
      }
      if (cmd === "git" && key.includes("rev-parse HEAD")) {
        return ok(opts.headSha ?? "d02ec96364d5f3713b77c91b0d3fe789878f1747");
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-logs") {
        return ok(JSON.stringify({ status: 200, data: opts.builds ?? [] }));
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-status") {
        return ok(JSON.stringify(opts.build ?? null));
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-stage") {
        return ok(JSON.stringify(opts.stage ?? {}));
      }
      return ok("");
    };
    return { run, calls, log };
  }

  const runStage = (f: ReturnType<typeof stageIo>, args: Array<string>) =>
    main({
      args,
      run: f.run,
      log: (l: string) => f.log.push(l),
    });

  it("绿跑的某一格：按格名取到正文，带完整日志行号，且不写平台", async () => {
    const f = stageIo({ build: GREEN_BUILD, stage: STAGE });
    const code = await runStage(f, ["--stage-log", "cnb-ggg-1k5q00001", "受影响用例"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.GREEN);
    expect(text).toContain("这一格：受影响用例（id=stage-9");
    // 行号是这件事的全部价值：拿它能直接跳进完整日志，不用再搜一遍。
    expect(text).toContain("L2  ✓ 缺键时念 pnpm env:init");
    expect(text).toContain("L3 Finished, code: 0");
    // ANSI 剥掉了（带着它就没法比行内容，也没法 grep）。
    expect(text).not.toContain("[31m");
    // 平台的 `duration` 是毫秒（那次改动 同一格）：印成人读的时长而不是 `470000s`。
    expect(text).toContain("耗时：7m50s");
    expect(text).toContain("build/logs/cnb-ggg-1k5q00001");
    expect(text).toContain("不判这一跑绿没绿");
    // 点了名就不问构建列表：少一次平台请求，也少一处可能错的归属。
    expect(f.calls.some((c) => c.includes("get-build-logs"))).toBe(false);
    for (const write of ["post-", "merge-pull", "update-issue", "delete-", "create-issue"]) {
      expect(
        f.calls.some((c) => c.includes(write)),
        `发了写动作：${write}`,
      ).toBe(false);
    }
  });

  it("不给构建号 ⇒ 与 --diagnose 同一份归属算法（同一跑不许给出两种答案）", async () => {
    const f = stageIo({
      build: GREEN_BUILD,
      stage: STAGE,
      builds: [
        {
          sn: "cnb-old-1k5q00000",
          sha: "0000000000000000000000000000000000000000",
          event: "pull_request",
          createTime: "2026-10-27T01:00:00Z",
        },
        {
          sn: "cnb-mine-1k5q00002",
          sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
          event: "pull_request",
          createTime: "2026-10-27T02:00:00Z",
        },
      ],
    });
    const code = await runStage(f, ["--stage-log", "受影响用例"]);
    expect(code).toBe(CODE.GREEN);
    expect(f.log.join("\n")).toContain("归属到构建 cnb-mine-1k5q00002");
  });

  it("格名认不出 ⇒ 2：念出「比过几格」，且不发按格取日志那一条", async () => {
    const f = stageIo({ build: GREEN_BUILD, stage: STAGE });
    const code = await runStage(f, ["--stage-log", "cnb-ggg-1k5q00001", "单元测试"]);
    expect(code).toBe(CODE.NOT_RUN);
    const text = f.log.join("\n");
    expect(text).toContain("没有**逐字**叫「单元测试」的格");
    expect(text).toContain("3 格");
    expect(f.calls.some((c) => c.includes("get-build-stage"))).toBe(false);
  });

  it("命中两格 ⇒ 2 且不替你挑一格（挑错的那一格读起来同样像证据）", async () => {
    const f = stageIo({ build: TWICE, stage: STAGE });
    const code = await runStage(f, ["--stage-log", "cnb-ggg-1k5q00001", "受影响用例"]);
    expect(code).toBe(CODE.NOT_RUN);
    const text = f.log.join("\n");
    expect(text).toContain("命中 2 格");
    expect(text).toContain("质量门禁");
    expect(text).toContain("每日档");
    expect(f.calls.some((c) => c.includes("get-build-stage"))).toBe(false);
  });

  it("正文取不到 ⇒ 2，念的是「没取到」而不是「这一格没念任何话」", async () => {
    const f = stageIo({ build: GREEN_BUILD });
    const code = await runStage(f, ["--stage-log", "cnb-ggg-1k5q00001", "stage-9"]);
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.log.join("\n")).toContain("不是「这一格没念任何话」");
  });

  it("没点名哪一格 ⇒ 2，且一条 build 命令都不发", async () => {
    const f = stageIo({});
    const code = await runStage(f, ["--stage-log"]);
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.log.join("\n")).toContain("没点名要读哪一格");
    expect(f.calls.some((c) => c.includes("get-build"))).toBe(false);
  });

  it("与 --merge 同行 ⇒ 2，且一条 build 命令都不发（只读、一次只做一件）", async () => {
    const f = stageIo({});
    const code = await runStage(f, ["--stage-log", "cnb-ggg-1k5q00001", "受影响用例", "--merge"]);
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.log.join("\n")).toContain("不与 --merge 同跑");
    expect(f.calls.some((c) => c.includes("get-build"))).toBe(false);
  });

  it("--dry-run 只打印那三条读命令，不读平台", async () => {
    const f = stageIo({});
    const code = await runStage(f, ["--stage-log", "cnb-ggg-1k5q00001", "受影响用例", "--dry-run"]);
    expect(code).toBe(CODE.GREEN);
    const text = f.log.join("\n");
    expect(text).toContain("get-build-status");
    expect(text).toContain("--stageId <stageId>");
    expect(f.calls.some((c) => c.includes("get-build"))).toBe(false);
  });
});
