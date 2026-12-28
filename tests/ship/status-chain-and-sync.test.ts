// ship 的取数判据（原 `tests/ship.test.ts` 第六批分片，用例体逐行搬移、不重排）：--status 整链 / 自指面 / staleBase / noCommitModes / 本地同步。
import { describe, expect, it, vi } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import {
  noCommitModeReading,
  noCommitOutsideHeadReading,
  staleBaseReading,
} from "../../scripts/ship/ship-local.mjs";
import {
  renderLocalSyncConclusionLines,
  syncLocalTrunkAfterMerge,
} from "../../scripts/ship/ship-sync.mjs";
import { flagConflicts, noCommitModes } from "../../scripts/ship/ship-args.mjs";
import { noCommitTitleFallback } from "../../scripts/ship/ship-title.mjs";
import { runStatus } from "../../scripts/ship/ship-status.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";

const H = "#";

describe("ship --status：本地上一次跑那格的自指面（那次改动 write-ahead）", () => {
  it("落盘记录是这一跑自己（argv 对齐）⇒ 跳过并明说，不冒充「上一次跑」", () => {
    /* 自带最小假执行者（statusIo 在上面的 describe 作用域里，够不着）：
       本用例只需要「已合并 PR + 无 build」走到「本地上一次跑」那一格。 */
    const log: Array<string> = [];
    const ok = (stdout: string): FakeResult => ({ status: 0, stdout, stderr: "", error: null });
    const run = (cmd: string, args: Array<string>): FakeResult => {
      const key = args.join(" ");
      if (cmd === "cnb" && args[0] === "--version") {
        return ok("1.15.25");
      }
      if (cmd === "git") {
        return ok(key.includes("get-url") ? "https://cnb.cool/moon-read/comfy-app-t3\n" : "master");
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        return ok(
          JSON.stringify({
            status: 200,
            data: {
              number: 3804,
              state: "closed",
              is_merged: true,
              mergeable_state: "merged",
              title: `fix(x): …（${H}3800） (${H}3804)`,
              head: { ref: "refs/heads/fix/3800", sha: "752272cbb734acc83702016e94ce272a9279681c" },
              base: { ref: "refs/heads/master" },
            },
          }),
        );
      }
      return ok("");
    };
    const code = runStatus({
      run,
      log: (l: string) => log.push(l),
      slug: "moon-read/comfy-app-t3",
      cnbOk: true,
      target: null,
      dryRun: false,
      localBranch: "master",
      trunkBranch: "master",
      root: "/tmp/does-not-matter",
      /* currentArgv 与夹具记录的 argv 逐字相同 ⇒ 那份记录是本跑自己的（sink
         write-ahead），念它会把「正在跑」冒充成「上一次跑」。 */
      currentArgv: ["--status"],
      readLastRun: () => ({
        found: true,
        path: "/tmp/ship-result.json",
        reason: "ok",
        result: {
          version: 1,
          status: "running",
          startedAt: "2026-11-14T08:40:00.000Z",
          finishedAt: null,
          interruptedBy: null,
          pid: 1,
          cwd: "/tmp",
          argv: ["--status"],
          branch: "master",
          headSha: null,
          repo: "moon-read/comfy-app-t3",
          pr: 3804,
          stages: [],
          lines: [],
          lineCount: 0,
          truncated: false,
          exitCode: null,
          conclusion: null,
          events: [],
          eventsTruncated: false,
        },
      }),
    });
    expect(code).toBe(CODE.GREEN);
    expect(log.join("\n")).toContain("就是这一次 --status 自己的");
  });
});

describe("staleBaseReading：基线混有已 squash 落地的旧提交（那次改动，读数不是闸）", () => {
  it("干净基线（空输出或全 `+`）⇒ 零警示行", () => {
    expect(staleBaseReading("").lines).toEqual([]);
    expect(staleBaseReading("+ 575b3df96abc\n+ ccc33333ddd\n").lines).toEqual([]);
    expect(staleBaseReading("+ 575b3df96abc\n").landed).toEqual([]);
  });

  it("混有 `-` ⇒ 点名那些提交，给 rebase 出口，并声明是读数", () => {
    const r = staleBaseReading("+ 575b3df96abc\n- 53c07e21cdef\n");
    expect(r.landed).toEqual(["53c07e21cdef"]);
    const text = r.lines.join("\n");
    expect(text).toContain("53c07e21"); // 8 位短 sha 进警示行
    expect(text).not.toContain("53c07e21cdef"); // 不整串刷屏
    expect(text).toContain("rebase --onto");
    expect(text).toContain("读数");
    expect(text).toContain("不拦你");
  });

  it("多笔混入 ⇒ 逐一点名；无空格的 `-<sha>` 形态也认", () => {
    const r = staleBaseReading("-aaa11111\n-bbb22222\n+ccc33333\n");
    expect(r.landed).toEqual(["aaa11111", "bbb22222"]);
  });

  it("null / 畸形输入 ⇒ 当作没读到，不抛错", () => {
    /* SAFETY: 类型断言已复核 —— 判据对非字符串输入的宽容度在此钉住。 */
    expect(staleBaseReading(null).lines).toEqual([]);
    expect(staleBaseReading(undefined).landed).toEqual([]);
  });
});

describe("noCommitModes：跳过提交段那一跳的三种用法（那次改动）", () => {
  it("裸给 ⇒ 最窄那一档（override / verify 都关）", () => {
    expect(noCommitModes({ adds: [] })).toEqual({ override: false, verify: false, plain: true });
    expect(noCommitModes({ adds: [], message: null, messageFile: null }).plain).toBe(true);
  });

  it("--add ⇒ 核对形态；--message / --message-file ⇒ 标题兜底；两者可同时在场", () => {
    expect(noCommitModes({ adds: ["src/a.ts"] })).toEqual({
      override: false,
      verify: true,
      plain: false,
    });
    expect(noCommitModes({ adds: [], message: "fix: x" })).toEqual({
      override: true,
      verify: false,
      plain: false,
    });
    expect(noCommitModes({ adds: [], messageFile: ".git/msg.txt" }).override).toBe(true);
    expect(noCommitModes({ adds: ["src/a.ts"], messageFile: ".git/msg.txt" })).toEqual({
      override: true,
      verify: true,
      plain: false,
    });
  });

  it("空串也算「给了」（命令行上的一次显式动作不许被静默当成没给）", () => {
    expect(noCommitModes({ adds: [], message: "" }).override).toBe(true);
  });

  it("那次改动：冲突面只剩 --allow-staged；--add / --message* 不再被判矛盾", () => {
    const base = {
      unknown: [],
      modeBad: [],
      only: null,
      adds: ["src/a.ts"],
      addMultiBad: [],
      noCommit: true,
      message: null,
      messageFile: null,
      closeIssueBad: [],
      asMergedBad: [],
      asMerged: null,
      closeIssue: false,
      findIssues: null,
      findState: null,
      findStateBad: [],
      findLabel: null,
    };
    expect(flagConflicts({ ...base, allowStaged: false })).toEqual([]);
    expect(
      flagConflicts({ ...base, adds: [], messageFile: ".git/msg.txt", allowStaged: false }),
    ).toEqual([]);
    const clash = flagConflicts({ ...base, allowStaged: true });
    expect(clash.join("\n")).toContain("--allow-staged");
    expect(clash.join("\n")).toContain("没有可放行的对象");
  });

  it("noCommitTitleFallback：只在 --no-commit 在场时给，且只取首行", () => {
    expect(noCommitTitleFallback({ message: "fix(cli): x" })).toBeNull();
    expect(noCommitTitleFallback({ noCommit: true, message: "fix(cli): x" })).toBe("fix(cli): x");
    expect(
      noCommitTitleFallback({ noCommit: true, message: "\n  fix(cli): 首行\n正文第二行" }),
    ).toBe("fix(cli): 首行");
    expect(noCommitTitleFallback({ noCommit: true, message: "   " })).toBeNull();
    /* --message-file 走注入的读入口：读不到（null）⇒ 没有兜底，不编一个标题。 */
    expect(
      noCommitTitleFallback({ noCommit: true, messageFile: ".git/msg.txt" }, () => "fix: 文件"),
    ).toBe("fix: 文件");
    expect(
      noCommitTitleFallback({ noCommit: true, messageFile: ".git/msg.txt" }, () => null),
    ).toBeNull();
  });

  it("noCommitModeReading：两条旗标各自的去处逐条点名（免得被读成「脚本核对过了」）", () => {
    const plain = noCommitModeReading({ adds: [] }).join("\n");
    expect(plain).toContain("提交段整段跳过");
    expect(plain).toContain("没给 --add ⇒ 这一跳不核对任何路径");
    expect(plain).toContain("PR 标题全部取自分支相对基线的提交说明");

    const both = noCommitModeReading({ adds: ["a.ts", "b.ts"], messageFile: ".git/m.txt" }).join(
      "\n",
    );
    expect(both).toContain("2 个路径将在提交段被**核对**");
    expect(both).toContain("不用于提交（没有提交段）");
  });
});

describe("noCommitOutsideHeadReading：HEAD 之外改动面的纯函数读数（那次改动）", () => {
  it("干净树 ⇒ 零行", () => {
    expect(noCommitOutsideHeadReading({ unstagedModified: [], untracked: [] })).toEqual([]);
  });

  it("未暂存与未跟踪逐条点名，各占一行", () => {
    const lines = noCommitOutsideHeadReading({
      unstagedModified: ["tests/a.test.ts", "src/b.ts"],
      untracked: ["??.md"],
    });
    expect(lines).toHaveLength(5);
    expect(lines[1]).toContain("tests/a.test.ts");
    expect(lines[2]).toContain("src/b.ts");
    expect(lines[3]).toContain("??.md");
    expect(lines.join("\n")).toContain("平台不会看到");
  });
});

describe("本地同步结论按真实结果分岔（那次改动）", () => {
  type SyncResult = { error: string | null; status: number; stderr: string; stdout: string };

  /** 按 git 子命令派发的假执行器；只回答 checkout / pull。 */
  function makeSyncRun(rows: Partial<Record<"checkout" | "pull", Partial<SyncResult>>> = {}) {
    const calls: Array<Array<string>> = [];
    const run = (_cmd: string, args: Array<string>) => {
      calls.push(args);
      const key = args[0] === "checkout" || args[0] === "pull" ? args[0] : null;
      const row = key === null ? undefined : rows[key];
      return {
        status: row?.status ?? 0,
        stdout: row?.stdout ?? "",
        stderr: row?.stderr ?? "",
        error: row?.error ?? null,
      };
    };
    return { calls, run };
  }

  it("checkout + pull 都成功 ⇒ 才念「已同步」", () => {
    const { calls, run } = makeSyncRun();
    const result = syncLocalTrunkAfterMerge({
      run,
      log: vi.fn(),
      remote: "origin",
      trunk: "master",
    });
    expect(result).toEqual({ ok: true, reason: null });
    expect(calls).toEqual([
      ["checkout", "master"],
      ["pull", "--ff-only", "origin", "master"],
    ]);
    expect(
      renderLocalSyncConclusionLines({
        ...result,
        remote: "origin",
        trunk: "master",
        cleanBranch: true,
      }).join("\n"),
    ).toContain("本地 master 已同步");
  });

  it("pull 退 128 ⇒ 念「未同步」+ git 原话 + 出口，绝不再说「已同步」", () => {
    const { run } = makeSyncRun({
      pull: { status: 128, stderr: "fatal: Not possible to fast-forward, aborting.\n" },
    });
    const result = syncLocalTrunkAfterMerge({
      run,
      log: vi.fn(),
      remote: "origin",
      trunk: "master",
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("fatal: Not possible to fast-forward");

    const text = renderLocalSyncConclusionLines({
      ...result,
      remote: "origin",
      trunk: "master",
      cleanBranch: true,
    }).join("\n");
    expect(text).toContain("本地 master **未同步**");
    expect(text).toContain("fatal: Not possible to fast-forward");
    expect(text).toContain("git reset --hard origin/master");
    /* 这一条就是 那次改动 的现场：上一行 exit 128、下一行还在说「已同步」。 */
    expect(text).not.toContain("已同步");
  });

  it("checkout 失败 ⇒ 不 pull 错误分支，结论同样是「未同步」", () => {
    const { calls, run } = makeSyncRun({
      checkout: { status: 1, stderr: "error: local changes would be overwritten\n" },
    });
    const result = syncLocalTrunkAfterMerge({
      run,
      log: vi.fn(),
      remote: "origin",
      trunk: "master",
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("checkout master 失败");
    expect(calls).toEqual([["checkout", "master"]]);

    const text = renderLocalSyncConclusionLines({
      ...result,
      remote: "origin",
      trunk: "master",
      cleanBranch: false,
    }).join("\n");
    expect(text).toContain("本地 master **未同步**");
    expect(text).not.toContain("已同步");
  });
});
