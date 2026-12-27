// ship 的取数判据（原 `tests/ship.test.ts` 按 describe 组拆分，用例体逐行搬移、不重排）：build 判定 / 并行会话挑 build / 清单形态 / 码表 / parseArgs。
import { describe, expect, it } from "vitest";
import { asArray, pickBuildForSha, readBuildVerdict } from "../../scripts/ship/ship-build.mjs";
import {
  CODE,
  CODE_TABLE,
  codeTag,
  combineShipCodes,
  LIST_MAX_PAGES,
  LIST_PAGE_SIZE,
} from "../../scripts/ship/ship-core.mjs";
import { flagConflicts, parseArgs, singleActionSettled } from "../../scripts/ship/ship-args.mjs";
import { BUILD_ENVELOPE_AND_DATA } from "../helpers/ship-fixtures";

const H = "#";

describe("readBuildVerdict：只认 data.status，信封那个 status 与判决无关", () => {
  it("两个 status 并存时取的是 data 那一个", () => {
    expect(readBuildVerdict(BUILD_ENVELOPE_AND_DATA)).toEqual({
      state: "green",
      raw: "success",
    });
  });

  it("负控制：只有信封 status（data 缺席）⇒ unknown，**不是** green", () => {
    // 写成 `json.status ?? json.data.status` 的实现会让这条正样本「看起来对」，
    // 而它读的其实是 HTTP 状态码 —— 200 永远不等于流水线绿。
    expect(readBuildVerdict({ status: 200 }).state).toBe("unknown");
    expect(readBuildVerdict(null).state).toBe("unknown");
    expect(readBuildVerdict({ data: {} }).state).toBe("unknown");
    expect(readBuildVerdict({ data: { status: /** @type {any} */ 200 } }).state).toBe("unknown");
  });

  it("data.status 的三档：success / 终态失败 / 在跑", () => {
    expect(readBuildVerdict({ data: { status: "success" } }).state).toBe("green");
    for (const s of ["failed", "error", "cancelled", "canceled"]) {
      expect(readBuildVerdict({ data: { status: s } }).state).toBe("red");
    }
    for (const s of ["running", "pending", "queued", "waiting", "created"]) {
      expect(readBuildVerdict({ data: { status: s } }).state).toBe("running");
    }
    // 认不出的值不猜方向：unknown ⇒ 调用方退 2，而不是退 0 或退 1。
    expect(readBuildVerdict({ data: { status: "whatever" } }).state).toBe("unknown");
  });

  it("大小写不敏感（平台在 success / SUCCESS 之间换过写法）", () => {
    expect(readBuildVerdict({ data: { status: "SUCCESS" } }).state).toBe("green");
  });
});

describe("pickBuildForSha：并行会话下只认 sha 命中那条", () => {
  const MINE = "d02ec96364d5f3713b77c91b0d3fe789878f1747";
  const OTHER = "3d6aceb456db9aff10a5eee692db3a241afff818";

  it("同 event 两条并存时，选中的是 sha 命中的那条", () => {
    const builds = [
      {
        sn: "cnb-t9s-other",
        event: "pull_request",
        sha: OTHER,
        createTime: "2026-10-19T09:20:00Z",
      },
      {
        sn: "cnb-7f0-mine",
        event: "pull_request",
        sha: MINE,
        createTime: "2026-10-19T09:12:32Z",
      },
    ];
    expect(pickBuildForSha(builds, MINE)).toEqual({
      sn: "cnb-7f0-mine",
      createTime: "2026-10-19T09:12:32Z",
    });
  });

  it("负控制：sha 不在列表里 ⇒ null，**不许**退化成「拿最新那条」", () => {
    // 退化成「最新」就是把别人的 build 读成自己的 —— 那正是这一族最贵的误读。
    const builds = [{ sn: "cnb-x", event: "pull_request", sha: OTHER, createTime: "z" }];
    expect(pickBuildForSha(builds, MINE)).toBeNull();
  });

  it("event 不是 pull_request 的不算（同一 sha 可能是 push / 每日档）", () => {
    const builds = [{ sn: "cnb-daily", event: "push", sha: MINE, createTime: "z" }];
    expect(pickBuildForSha(builds, MINE)).toBeNull();
  });

  it("同 sha 多条时取 createTime 最新的那条", () => {
    const builds = [
      {
        sn: "old",
        event: "pull_request",
        sha: MINE,
        createTime: "2026-10-19T09:00:00Z",
      },
      {
        sn: "new",
        event: "pull_request",
        sha: MINE,
        createTime: "2026-10-19T10:00:00Z",
      },
    ];
    expect(pickBuildForSha(builds, MINE)?.sn).toBe("new");
  });

  it("sha 比对不区分大小写，且入参畸形时不抛", () => {
    expect(
      pickBuildForSha(
        [
          {
            sn: "a",
            event: "pull_request",
            sha: MINE.toUpperCase(),
            createTime: "z",
          },
        ],
        MINE,
      )?.sn,
    ).toBe("a");
    expect(pickBuildForSha([], MINE)).toBeNull();
    expect(pickBuildForSha(/** @type {any} */ null, MINE)).toBeNull();
    expect(pickBuildForSha([{ sn: "a" }], "")).toBeNull();
  });
});

describe("asArray：「没拿到列表」与「拿到了但是空的」是两件事", () => {
  it("两种 data 形状都收", () => {
    expect(asArray({ data: [{ sn: "a" }] })).toHaveLength(1);
    expect(asArray({ data: { data: [{ sn: "a" }] } })).toHaveLength(1);
  });

  it("取不到回 null（⇒ 调用方退 2），不回空数组（⇒ 会被读成「查过了，没有」）", () => {
    expect(asArray({})).toBeNull();
    expect(asArray(null)).toBeNull();
    expect(asArray({ data: null })).toBeNull();
  });
});

describe("清单翻页口径只有一份（那次改动 / 那次改动）", () => {
  it("LIST_PAGE_SIZE / LIST_MAX_PAGES 钉住字面值：scanPullPages 与 resolveBuildSn 共用这一对", () => {
    /* 两处此前各写一份（5 页 × 20 条），「下次调一处漏一处」就是这条要防的形状。
     * 字面值钉在这里：谁要改上界，先在这条用例上看见自己改的是什么。 */
    expect(LIST_PAGE_SIZE).toBe(20);
    expect(LIST_MAX_PAGES).toBe(5);
  });
});

describe("combineShipCodes：2 压过 1", () => {
  it("「有一步没跑起来」不被「另有几步红了」盖掉", () => {
    expect(combineShipCodes([CODE.GREEN, CODE.RED, CODE.NOT_RUN])).toBe(CODE.NOT_RUN);
    expect(combineShipCodes([CODE.GREEN, CODE.RED])).toBe(CODE.RED);
    expect(combineShipCodes([CODE.GREEN])).toBe(CODE.GREEN);
    expect(combineShipCodes([])).toBe(CODE.GREEN);
  });

  it("SKIPPED 不进压栈（7213）：按设计跳过不算失败，压过红/绿会把它自己变成失败", () => {
    expect(combineShipCodes([CODE.GREEN, CODE.SKIPPED])).toBe(CODE.GREEN);
    expect(combineShipCodes([CODE.SKIPPED])).toBe(CODE.GREEN);
    /* 跳过不掩盖真红、也不掩盖真没跑起来 —— 过滤它，其余照常压。 */
    expect(combineShipCodes([CODE.SKIPPED, CODE.RED])).toBe(CODE.RED);
    expect(combineShipCodes([CODE.SKIPPED, CODE.NOT_RUN])).toBe(CODE.NOT_RUN);
    expect(combineShipCodes([CODE.SKIPPED, CODE.RED, CODE.NOT_RUN])).toBe(CODE.NOT_RUN);
  });

  it("三态的字面值钉住（0 绿 / 1 红 / 2 没跑起来），与 premerge-check 同口径", () => {
    expect([CODE.GREEN, CODE.RED, CODE.NOT_RUN]).toEqual([0, 1, 2]);
  });
});

describe("那次改动：码表对账 —— 出口散落了谁的码，这条先红", () => {
  it("CODE 与 CODE_TABLE 一一对应：0–9 连续、名字唯一、每个码都有语义与下一步", () => {
    /* 用户拍板「看到退码就知道是什么问题」：这张表是码↔语义的唯一出处
     * （`scripts/ship/ship-codes.mjs`），后续新增出口若绕开它写魔数、或加了码不补
     * 语义行，这条先红 —— 不许出现「有码没名字」或「两码同名」。 */
    expect(CODE_TABLE.map((r) => r.code)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const names = CODE_TABLE.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
    for (const [key, value] of Object.entries(CODE)) {
      const row = CODE_TABLE.find((r) => r.code === value);
      expect(row, `CODE.${key}=${value} 在 CODE_TABLE 里没有对应行`).toBeDefined();
      expect(row?.name).toBe(key);
      expect(row?.semantics.length).toBeGreaterThan(0);
      expect(row?.next.length).toBeGreaterThan(0);
    }
  });

  it("codeTag：错误文案里的「退 N 名字」短签与码表同源", () => {
    expect(codeTag(CODE.CONFLICT)).toBe("退 3 CONFLICT");
    expect(codeTag(CODE.GREEN)).toBe("退 0 GREEN");
    /* 码表外的值不许猜名字：照实念「?」，而不是编一个。 */
    expect(codeTag(99)).toBe("退 99 ?");
  });

  it("压栈规则：没跑起来家族（≥2）压 1 压 0，同族取最早（近根因）", () => {
    /* 与三态时代同一口径：「没拿到测量」不许被「另有几步红了」盖掉。
     * 新码（3–7）都在没跑起来家族里，压栈行为对旧码 {0,1,2} 逐字等价。 */
    expect(combineShipCodes([CODE.RED, CODE.CONFLICT])).toBe(CODE.CONFLICT);
    expect(combineShipCodes([CODE.GREEN, CODE.PREFLIGHT, CODE.CI_PENDING])).toBe(CODE.PREFLIGHT);
    expect(combineShipCodes([CODE.GREEN, CODE.RED])).toBe(CODE.RED);
    expect(combineShipCodes([CODE.GREEN])).toBe(CODE.GREEN);
  });
});

describe("parseArgs：拼错的旗标不许被静默忽略", () => {
  it("未知旗标进 unknown（调用方据此停，而不是当成「没要那个动作」）", () => {
    const a = parseArgs(["--merg"]);
    expect(a.merge).toBe(false);
    expect(a.unknown).toEqual(["--merg"]);
  });

  it("合并默认关；--message / --add 两种写法都收", () => {
    expect(parseArgs([]).merge).toBe(false);
    expect(parseArgs(["--merge"]).merge).toBe(true);
    expect(parseArgs(["--message=x"]).message).toBe("x");
    expect(parseArgs(["-m", "x"]).message).toBe("x");
    expect(parseArgs(["--add", "a.ts", "--add=b.md"]).adds).toEqual(["a.ts", "b.md"]);
    /* `--title` 两种写法同样要收 —— 它是标题那格的显式出口，
     * 而 `--add` 那一族曾因为一次替换整块丢掉过一条分支。 */
    expect(parseArgs(["--title", "feat(a): 人给的标题"]).title).toBe("feat(a): 人给的标题");
    expect(parseArgs(["--title=feat(b): 等号写法"]).title).toBe("feat(b): 等号写法");
    expect(parseArgs([]).title).toBeNull();
  });

  it("那次改动：--add 跟多个路径时，多出的进 addMultiBad，不落 unknown", () => {
    const a = parseArgs(["--add", "a.ts", "b.ts", "c.ts"]);
    expect(a.adds).toEqual(["a.ts"]);
    expect(a.addMultiBad).toEqual(["b.ts", "c.ts"]);
    expect(a.unknown).toEqual([]);
    /* 等号写法同一格：`--add=a b` 的 b 同样不算未知旗标。 */
    const eq = parseArgs(["--add=a.ts", "b.ts"]);
    expect(eq.adds).toEqual(["a.ts"]);
    expect(eq.addMultiBad).toEqual(["b.ts"]);
    /* 逐个重复 --add 仍是唯一的多文件写法，不算多值。 */
    expect(parseArgs(["--add", "a.ts", "--add", "b.ts"]).addMultiBad).toEqual([]);
    /* 收集跟到下一枚旗标为止：旗标照常归旗标。 */
    expect(parseArgs(["--add", "a.ts", "--merge"]).addMultiBad).toEqual([]);
  });

  it("那次改动：多值写法的报错指向真实原因，不与「拼错旗标」共用一句", () => {
    const lines = flagConflicts(parseArgs(["--add", "a.ts", "b.ts", "c.ts"]));
    expect(lines.join("\n")).toContain("--add 每次只收一个路径");
    expect(lines.join("\n")).toContain("b.ts c.ts");
    expect(lines.join("\n")).toContain("逐个重复 --add");
    expect(lines.join("\n")).not.toContain("unknown flag");
  });

  it("--no-wait 与 --only 各自独立", () => {
    expect(parseArgs(["--no-wait"]).wait).toBe(false);
    expect(parseArgs(["--only=poll"]).only).toBe("poll");
  });

  it("那次改动/那次改动：singleActionSettled 认「单件 / 侧动作」的旗标面，写链不误判", () => {
    /* 只读口与写侧快动作都复用 `finish()`，收尾词按这一格分；写链（含 --merge /
     * --clean-branch / --only）必须落回码表词，不能被这一格吞掉。
     * 那次改动：这个函数同时是 `ship-result.json` 落盘守门的唯一判定源，所以这里
     * 逐枚列全 `parseArgs` 的单件动作 —— 少一枚，那枚就会覆盖后台活快照。 */
    for (const args of [
      ["--result"],
      ["--status"],
      ["--whoami"],
      ["--branches"],
      ["--claims"],
      ["--diagnose"],
      ["--stage-log", "受影响用例"],
      ["--gh-prs"],
      ["--gh-logs", "pr:1"],
      ["--fetch-issue", "4764"],
      ["--find-issues", "串行 读盘"],
      ["--screenshot-reply", "4764", "--file", "/tmp/x.png"],
      ["--new-issue", "标题"],
      ["--comment", "4764"],
      ["--claim", "4764"],
      ["--release", "4764"],
      ["--edit-issue", "4764"],
      ["--rerun-ci"],
    ]) {
      expect(singleActionSettled(parseArgs(args)), args.join(" ")).toBe(true);
    }
    for (const args of [[], ["--merge"], ["--clean-branch"], ["--only=preflight"]]) {
      expect(singleActionSettled(parseArgs(args)), args.join(" ") || "(空)").toBe(false);
    }
  });

  it("那次改动：--result 两种写法都收；值只认 json，其它进 unknown", () => {
    expect(parseArgs([]).result).toBe(false);
    expect(parseArgs(["--result"]).result).toBe(true);
    expect(parseArgs(["--result"]).resultJson).toBe(false);
    expect(parseArgs(["--result=json"]).result).toBe(true);
    expect(parseArgs(["--result=json"]).resultJson).toBe(true);
    /* 值给错不当未知旗标静默收下：拼错的形态会被读成「没要那个动作」。 */
    expect(parseArgs(["--result=xml"]).unknown).toEqual(["--result=xml"]);
  });

  it("那次改动：--allow-staged 默认关，只认显式那一枚（不给就是不许，绝不静默放行）", () => {
    expect(parseArgs([]).allowStaged).toBe(false);
    expect(parseArgs(["--add", "a.ts"]).allowStaged).toBe(false);
    expect(parseArgs(["--add", "a.ts", "--allow-staged"]).allowStaged).toBe(true);
    /* 它没有等号写法：它不收值。给了值那种形态是拼错，按未知旗标停 ——
     * 与「收下一个不存在的东西」相比，当场点名是更便宜的错。 */
    expect(parseArgs(["--allow-staged=yes"]).unknown).toEqual(["--allow-staged=yes"]);
  });

  it("那次改动/那次改动：--no-commit 默认关，只认显式那一枚（没有等号写法）", () => {
    expect(parseArgs([]).noCommit).toBe(false);
    expect(parseArgs(["--no-commit"]).noCommit).toBe(true);
    expect(parseArgs(["--no-commit=yes"]).unknown).toEqual(["--no-commit=yes"]);
  });

  it("--comment 两种写法都收号；--body-file 与它各自独立（拼错不许静默）", () => {
    expect(parseArgs([]).comment).toBeNull();
    expect(parseArgs(["--comment", "2719"]).comment).toBe(2719);
    expect(parseArgs([`--comment=${H}2719`]).comment).toBe(2719);
    expect(parseArgs(["--comment", "abc"]).comment).toBeNull();
    expect(parseArgs(["--comment", "abc"]).commentBad).toEqual(["abc"]);
    /* 第二次不静默覆盖：那会把「写两张单」读成「写最后那张」。 */
    expect(parseArgs(["--comment", "2719", "--comment", "2720"]).commentBad.length).toBe(1);
    expect(parseArgs(["--body-file", ".git/c.md"]).bodyFile).toBe(".git/c.md");
    expect(parseArgs(["--body-file=.git/c.md"]).bodyFile).toBe(".git/c.md");
    /* PR 正文那一枚与评论正文是**两个对象**（名字里带 `pr-`），两种写法走同一支。 */
    expect(parseArgs(["--pr-body-file", ".git/pr.md"]).prBodyFile).toBe(".git/pr.md");
    expect(parseArgs(["--pr-body-file=.git/pr.md"]).prBodyFile).toBe(".git/pr.md");
    expect(parseArgs([]).prBodyFile).toBeNull();
    expect(parseArgs(["--commentt"]).unknown).toEqual(["--commentt"]);
  });

  it("--close-issue 默认关，且不牵连 --merge（两个是各自独立的显式动作）", () => {
    expect(parseArgs([]).closeIssue).toBe(false);
    expect(parseArgs(["--merge"]).closeIssue).toBe(false);
    expect(parseArgs(["--close-issue"]).closeIssue).toBe(true);
    expect(parseArgs(["--close-issue"]).merge).toBe(false);
    /* 拼错的写法进 unknown —— 「以为会关、其实没关」与合并那一格是同一族误读。 */
    const typo = parseArgs(["--close-issues"]);
    expect(typo.closeIssue).toBe(false);
    expect(typo.unknown).toEqual(["--close-issues"]);
  });

  it("--branch 两种写法都收；--clean-branch 默认关（清 ref 不是随口就该做的动作）", () => {
    expect(parseArgs([]).branch).toBeNull();
    expect(parseArgs([]).cleanBranch).toBe(false);
    expect(parseArgs(["--branch", "feat/x"]).branch).toBe("feat/x");
    expect(parseArgs(["--branch=fix/2143-y"]).branch).toBe("fix/2143-y");
    expect(parseArgs(["--clean-branch"]).cleanBranch).toBe(true);
    /* 同一个理由：拼错的 `--clean-branch` 被静默忽略，就是「以为会清、其实没清」，
     * 屏幕上还留着合并那两行的绿。 */
    expect(parseArgs(["--clen-branch"]).unknown).toEqual(["--clen-branch"]);
    expect(parseArgs(["--branc"]).unknown).toEqual(["--branc"]);
  });

  it("--reap 默认关：不给旗标就一次都不该伸手", () => {
    expect(parseArgs([]).reap).toBe(false);
    expect(parseArgs(["--merge", "--clean-branch"]).reap).toBe(false);
    expect(parseArgs(["--reap"]).reap).toBe(true);
    expect(parseArgs(["--reep"]).unknown).toEqual(["--reep"]);
  });

  it("--whoami 默认关；拼错进 unknown（自查口不该被一个 typo 静默变成整条 ship）", () => {
    expect(parseArgs([]).whoami).toBe(false);
    expect(parseArgs(["--whoami"]).whoami).toBe(true);
    expect(parseArgs(["--who-am-i"]).unknown).toEqual(["--who-am-i"]);
  });
});
