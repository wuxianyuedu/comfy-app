/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
/**
 * `pnpm ship`（`scripts/ship*.mjs` 族）的取数判据：只测「从外部执行者把结论读对」，流程本身各有判据不重测（AGENTS 24）。
 * 最贵的失效是读错字段却不报错：`status:200` 当终态、并行会话挑错 build、「没列表」≠「没我这条」（ISSUE #2027 实测）。
 * 故负控制各留一条；新增组第一步问 `getCurrentTest()?.result?.state` —— vitest 5 的 `-t` 不跳未命中用例体，`passed` 里混着没断言过的绿。
 */
import { spawnSync } from "node:child_process";
import fs, { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, TestRunner, vi } from "vitest";
import { isRecord } from "~/lib/is-record";
/* 与 `ship-exec.mjs` 的 `ExecResult` 同形（`error` 是**必需**的：把它写成可选，
 * 注入时就过不了类型 —— 而那正是这层接缝唯一的形状约束）。放在模块层是因为
 * 不止一组假执行者要用它（后面的 `describe` 各自那份是局部收窄，不冲突）。 */
type FakeResult = {
  error: string | null;
  status: number;
  stderr: string;
  stdout: string;
  /** 二进制档（`encoding: "buffer"`）的原字节 —— `git archive` 的 tar 流走这一路（ISSUE #5560）。 */
  stdoutBytes?: Buffer;
};
/** `check-deps-freshness.mjs --json` 的「一致」读数（阶段 0 读它，见 ISSUE #2390）。 */
const FRESH_OK = JSON.stringify({
  code: 0,
  remoteChecked: true,
  remoteAgeMs: 1000,
  remoteDrifts: [],
  installDrift: null,
  envBroken: false,
});
import {
  asArray,
  buildSignature,
  pickBuildForSha,
  readBuildVerdict,
} from "../scripts/ship/ship-build.mjs";
import {
  CODE,
  CODE_TABLE,
  classifyBranchDeleteRefusal,
  classifyIsMerged,
  classifyPrMergeable,
  codeTag,
  combineShipCodes,
  conflictAdviceLines,
  decideCleanBranch,
  decideCreateBranch,
  deriveTitle,
  findPullForBranch,
  LIST_MAX_PAGES,
  LIST_PAGE_SIZE,
  looksNewlineMangled,
  parseSlug,
  planCommands,
  readPullCreateError,
  readPullVerdict,
  resolveUpstream,
} from "../scripts/ship/ship-core.mjs";
/* push 失败的分型跟着「git 吐回什么原话」动，住在自己那份里（ISSUE #5490 拆出来的）。 */
import { classifyPushFailure } from "../scripts/ship/ship-push-failure.mjs";
import {
  findLandedPull,
  findMergedPullForBranch,
  findMergedPullForHeadSha,
  readListTotalPages,
} from "../scripts/ship/ship-scan.mjs";
import {
  PR_ALREADY_OPEN_ERRCODE,
  readCreatedPullNumber,
} from "../scripts/ship/ship-pull-reuse.mjs";
import {
  addPathKey,
  classifyStagedSurface,
  noCommitModeReading,
  noCommitOutsideHeadReading,
  probeRemoteRef,
  pushFailureCode,
  pushFailureNote,
  remoteRefMovedLine,
  runCommitStage,
  runPushStage,
  runRerunCiStage,
  splitStagedNames,
  staleBaseReading,
} from "../scripts/ship/ship-local.mjs";
import {
  renderLocalSyncConclusionLines,
  syncLocalTrunkAfterMerge,
} from "../scripts/ship/ship-sync.mjs";
/* 旗标层单独一份（ISSUE #2491）：这一族的用例读的是「命令行长什么样」，不是「执行者给了什么读数」。 */
import {
  flagConflicts,
  noCommitModes,
  parseArgs,
  parseIssueNumberToken,
  singleActionSettled,
} from "../scripts/ship/ship-args.mjs";
import { commitBudgetMs, pushBudgetMs } from "../scripts/ship/ship-exec.mjs";
import { noCommitTitleFallback } from "../scripts/ship/ship-title.mjs";
import {
  buildPullBody,
  capDiffstat,
  capFragmentBodies,
  FRAGMENT_BODY_BUDGET,
  mentionsCloses,
  PULL_BODY_LIMIT,
} from "../scripts/ship/ship-pull-body.mjs";
import {
  claimNumbersFromTitle,
  closeIssues,
  decideCloseIssue,
  fetchPullMergeProof,
  findMergedPullProofs,
  issueNumbersFromText,
  pullTitleBody,
  referencedNotClaimed,
} from "../scripts/ship/ship-close.mjs";
import { freshnessDriftAdvice, readFreshnessState } from "../scripts/ship/ship-freshness.mjs";
import {
  authorLabel,
  commentHeader,
  fragmentBody,
  handlerLabel,
  issueAuthoring,
  issueItemShapes,
  participantLabel,
  readDevHandle,
  readDevHandleWithSource,
  ticketReading,
  withCommentHeader,
  whoamiLines,
} from "../scripts/ship/ship-ticket.mjs";
import {
  claimComment,
  misclaimReleaseComment,
  decideClaim,
  decideRelease,
  finishIssueWork,
  handleCommentState,
  releaseComment,
  runIssueAction,
} from "../scripts/ship/ship-claim.mjs";
import {
  cleanupBranch,
  createOrReusePull,
  mergeAndVerify,
  reportVerdict,
} from "../scripts/ship/ship-platform.mjs";
import { pollUntilTerminal } from "../scripts/ship/ship-poll.mjs";
import { conflictFiles, reportStage } from "../scripts/ship/ship-stage.mjs";
import {
  gaReadoutStage,
  GA_READOUT_STAGE_NAME,
  stalledStages,
  stallReadout as stallReadoutLines,
} from "../scripts/ci/ci-build-readout.mjs";
import {
  postAuthorLabel,
  readIssueBody,
  runAppendIssueComment,
  runIssueComment,
} from "../scripts/ship/ship-issue-new.mjs";
import {
  appendComment,
  normalizeImageAssetLinks,
  readCommentBodies,
  sameCommentBody,
  stripTrailingNewline,
} from "../scripts/ship/ship-comment.mjs";
import { decideReap, instanceReading, reapCheckoutInstances } from "../scripts/ship/ship-reap.mjs";
import { runPreflightStage } from "../scripts/ship/ship-preflight.mjs";
import {
  DIAGNOSE_STALL_MINUTES,
  runDiagnose,
  stallReadout,
} from "../scripts/ship/ship-diagnose.mjs";
import { main } from "../scripts/ship/ship.mjs";
import { createShipResultSink, readShipResult } from "../scripts/ship/ship-result.mjs";
import { parseStatusTarget, runStatus, statusExitCode } from "../scripts/ship/ship-status.mjs";
import { EMPTY_COMMIT_ENV } from "../scripts/platform/intentional-empty-commit.mjs";
/** 真机取到的一份 `cnb build get-build-status -v` 的形状（信封 + data 各有一个 status）。 */
const BUILD_ENVELOPE_AND_DATA = {
  status: 200,
  trace: "00-abc-01",
  contentType: "application/json; charset=utf-8",
  data: {
    status: "success",
    pipelinesStatus: { "x-001": { status: "success" } },
  },
};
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

describe("清单翻页口径只有一份（ISSUE #2964 / #2950）", () => {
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

describe("ISSUE #3083：码表对账 —— 出口散落了谁的码，这条先红", () => {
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

  it("#3826：--add 跟多个路径时，多出的进 addMultiBad，不落 unknown", () => {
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

  it("#3826：多值写法的报错指向真实原因，不与「拼错旗标」共用一句", () => {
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

  it("#4764/#5239：singleActionSettled 认「单件 / 侧动作」的旗标面，写链不误判", () => {
    /* 只读口与写侧快动作都复用 `finish()`，收尾词按这一格分；写链（含 --merge /
     * --clean-branch / --only）必须落回码表词，不能被这一格吞掉。
     * #5239：这个函数同时是 `ship-result.json` 落盘守门的唯一判定源，所以这里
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

  it("#3923：--result 两种写法都收；值只认 json，其它进 unknown", () => {
    expect(parseArgs([]).result).toBe(false);
    expect(parseArgs(["--result"]).result).toBe(true);
    expect(parseArgs(["--result"]).resultJson).toBe(false);
    expect(parseArgs(["--result=json"]).result).toBe(true);
    expect(parseArgs(["--result=json"]).resultJson).toBe(true);
    /* 值给错不当未知旗标静默收下：拼错的形态会被读成「没要那个动作」。 */
    expect(parseArgs(["--result=xml"]).unknown).toEqual(["--result=xml"]);
  });

  it("#3597：--allow-staged 默认关，只认显式那一枚（不给就是不许，绝不静默放行）", () => {
    expect(parseArgs([]).allowStaged).toBe(false);
    expect(parseArgs(["--add", "a.ts"]).allowStaged).toBe(false);
    expect(parseArgs(["--add", "a.ts", "--allow-staged"]).allowStaged).toBe(true);
    /* 它没有等号写法：它不收值。给了值那种形态是拼错，按未知旗标停 ——
     * 与「收下一个不存在的东西」相比，当场点名是更便宜的错。 */
    expect(parseArgs(["--allow-staged=yes"]).unknown).toEqual(["--allow-staged=yes"]);
  });

  it("#3619/#3676：--no-commit 默认关，只认显式那一枚（没有等号写法）", () => {
    expect(parseArgs([]).noCommit).toBe(false);
    expect(parseArgs(["--no-commit"]).noCommit).toBe(true);
    expect(parseArgs(["--no-commit=yes"]).unknown).toEqual(["--no-commit=yes"]);
  });

  it("--comment 两种写法都收号；--body-file 与它各自独立（拼错不许静默）", () => {
    expect(parseArgs([]).comment).toBeNull();
    expect(parseArgs(["--comment", "2719"]).comment).toBe(2719);
    expect(parseArgs(["--comment=#2719"]).comment).toBe(2719);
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

describe("issueNumbersFromText：只从标题本体取，绝不从拼完 PR 号的那一整行取", () => {
  it("(#2070) 与 #2070 两种写法都认，按出现顺序去重", () => {
    expect(issueNumbersFromText("fix(a): 修一格 (#2070)")).toEqual([2070]);
    expect(issueNumbersFromText("fix(a): 修一格 #2070 与 #2096")).toEqual([2070, 2096]);
    expect(issueNumbersFromText("修 (#2070) 再修 (#2070)")).toEqual([2070]);
    expect(issueNumbersFromText("没有号的一行")).toEqual([]);
    expect(issueNumbersFromText("")).toEqual([]);
  });

  it("负控制：那一整行末尾的 (#2110) 是 **PR 号**，喂整行就会去关一张别人的单子", () => {
    /* 本仓 PR 号与 issue 号共用一套编号空间：`#2110` 既可能是这条 PR，也可能是
     * 某个人的 issue。`mergeAndVerify` 发给平台的是 `${title} (#${number})`，
     * 所以「号」必须来自 `title` 本体 —— 这一条钉的就是那条边界。 */
    const title = "fix(a): 修一格 (#2070)";
    const squashLine = `${title} (#2110)`;
    expect(issueNumbersFromText(title)).toEqual([2070]);
    expect(issueNumbersFromText(squashLine)).toEqual([2070, 2110]);
  });
});

/**
 * 「文字里出现过哪些号」与「本轮认领了哪张单」是两个问题（ISSUE #2646）。上面那组用例不删是刻意的：
 * `issueNumbersFromText` 仍被 `referencedNotClaimed` 当全集用，一起收窄连「这里有处引用」也会丢 ——
 * 收窄只发生在**认领**这一刀上。
 */
describe("claimNumbersFromTitle / referencedNotClaimed：认领形态与正文引用分开", () => {
  it("认领只认 (#号)，裸写的那一半落进「引用」", () => {
    /* 这就是 PR #2642 的原始标题形状：那一次 `#730` 被连带推定成本轮的单子去关，
     * 靠它 10-04 就 closed 才只是 no-op。 */
    const title = "test(gates): #730 那格改判 oxfmt 的忽略面 (#2603)";
    expect(claimNumbersFromTitle(title)).toEqual([2603]);
    expect(referencedNotClaimed(title)).toEqual([730]);
    expect(issueNumbersFromText(title)).toEqual([730, 2603]);
  });

  it("全是裸写 ⇒ 一个认领都没有（这种标题只能靠人点名，不能靠推定）", () => {
    expect(claimNumbersFromTitle("fix(a): 修 #2070 与 #2096")).toEqual([]);
    expect(referencedNotClaimed("fix(a): 修 #2070 与 #2096")).toEqual([2070, 2096]);
  });

  it("括号里带空格的写法也认，且去重照旧", () => {
    expect(claimNumbersFromTitle("修 ( #2070 ) 再修 (#2070)")).toEqual([2070]);
    expect(claimNumbersFromTitle("")).toEqual([]);
  });

  it("全角括号的认领形态也认（ISSUE #3337：本仓 squash 标题的单号惯例）", () => {
    const title = "fix(gates): aborted 话术按成因分三态，runPnpmSync 带出 signal（#3332）";
    expect(claimNumbersFromTitle(title)).toEqual([3332]);
    // 全角括号包的号是**认领**，不再落进「裸引用」那一半。
    expect(referencedNotClaimed(title)).toEqual([]);
    // 半角 / 全角混排、与去重照旧。
    expect(claimNumbersFromTitle("修（#2070）再修 (#2071)")).toEqual([2070, 2071]);
    // 括号宽度放宽不越界：裸写仍不是认领。
    expect(claimNumbersFromTitle("修 #2070 与 #2096")).toEqual([]);
  });

  it("#3688：同一括号内空格分隔的多个 #号都算认领（全角 / 半角括号、全角空格）", () => {
    // PR #3686 的真实标题形状：一条 PR 点名两张单，旧正则只认单号形态 ⇒ 两张都没关。
    expect(claimNumbersFromTitle("feat(ship): …（#3619 #3676）")).toEqual([3619, 3676]);
    expect(claimNumbersFromTitle("feat(ship): …(#3619 #3676)")).toEqual([3619, 3676]);
    expect(claimNumbersFromTitle("feat(ship): …（#3619　#3676）")).toEqual([3619, 3676]);
    expect(claimNumbersFromTitle("feat(ship): …(#3619, #3676)")).toEqual([3619, 3676]);
    // 三个号照旧逐个认。
    expect(claimNumbersFromTitle("修（#2070 #2071 #2072）")).toEqual([2070, 2071, 2072]);
    // 括号里没有 # 的裸数字仍不是认领（平台的 PR 尾数 / 正文引用不越界）。
    expect(claimNumbersFromTitle("修 (2070 2071)")).toEqual([]);
    // 裸写引用仍不进认领面。
    expect(referencedNotClaimed("feat(ship): …（#3619 #3676）")).toEqual([]);
  });

  it("decideCloseIssue 那一层：裸写的号不进待关集合", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: "test(gates): #730 那格 (#2603)",
      explicit: [],
    });
    expect(d.act).toBe(true);
    expect(d.numbers).toEqual([2603]);
  });

  it("decideCloseIssue：落地标题是全角括号认领时同样点名成功（ISSUE #3337 的 --merge 主通道）", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: "fix(gates): aborted 话术按成因分三态，runPnpmSync 带出 signal（#3332）",
      explicit: [],
    });
    expect(d.act).toBe(true);
    expect(d.numbers).toEqual([3332]);
    expect([...d.sources.values()]).toEqual(["本轮落地那一行点名的"]);
  });

  it("反面的反面：人点名过的号即使标题里是裸写也照关 —— 收窄针对推定，不针对显式动作", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: "test(gates): #730 那格",
      explicit: [730],
    });
    expect(d.numbers).toEqual([730]);
    expect(d.sources.get(730)).toContain("人点名");
  });
});

describe("decideCloseIssue：要求了但没合并 ⇒ 不是「跳过」，是 2", () => {
  it("没要求 ⇒ 不动、也不落任何码", () => {
    const d = decideCloseIssue({
      requested: false,
      landedVerified: true,
      title: "fix(a): 一格 (#2070)",
    });
    expect(d.act).toBe(false);
    expect(d.code).toBeNull();
  });

  it("要求了、这一跳没有验真的合并 ⇒ NOT_RUN 并说明（单子不能被标成完成）", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: false,
      title: "fix(a): 一格 (#2070)",
    });
    expect(d.act).toBe(false);
    expect(d.code).toBe(CODE.NOT_RUN);
    expect(d.reason).toContain("没有");
  });

  it("要求了、也合上了，但标题里没有号 ⇒ 按设计跳过（SKIPPED），不再与「没跑起来」同形（7213）", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: "docs(x): 这行没写号",
    });
    expect(d.act).toBe(false);
    expect(d.skipped).toBe(true);
    expect(d.code).toBe(CODE.SKIPPED);
    expect(d.reason).toContain("docs(x): 这行没写号");
  });

  it("合上了且标题里有号 ⇒ 动手，号就是那一个", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: "fix(a): 一格 (#2070)",
    });
    expect(d.act).toBe(true);
    expect(d.numbers).toEqual([2070]);
    expect(d.code).toBeNull();
  });
});

describe("decideCreateBranch：名字只能人给，脚本只补动 ref 那一半", () => {
  it("没给 --branch ⇒ 这一格不存在（不落码、不动 ref）", () => {
    const d = decideCreateBranch({ current: "master" });
    expect(d.requested).toBe(false);
    expect(d.act).toBe(false);
    expect(d.code).toBeNull();
  });

  it("在 master 上给了名字 ⇒ 建", () => {
    expect(decideCreateBranch({ requested: "feat/x", current: "master" })).toEqual({
      requested: true,
      act: true,
      code: null,
      branch: "feat/x",
      reason: "",
    });
  });

  it("游离 HEAD 也算「没有可用分支」（硬规则 6 那一格过去就是这么判的）", () => {
    expect(decideCreateBranch({ requested: "feat/x", current: "HEAD" }).act).toBe(true);
  });

  it("负控制①：已经在同名分支上 ⇒ 幂等，不落红也不重复建", () => {
    const d = decideCreateBranch({ requested: "feat/x", current: "feat/x" });
    expect(d.act).toBe(false);
    expect(d.code).toBe(CODE.GREEN);
  });

  it("负控制②：名字撞了已存在的 ref ⇒ 停（不覆盖、不切换）—— 删掉别人的分支不是「建分支」", () => {
    for (const exists of [{ existsLocal: true }, { existsRemote: true }]) {
      const d = decideCreateBranch({
        requested: "feat/x",
        current: "master",
        ...exists,
      });
      expect(d.act).toBe(false);
      expect(d.code).toBe(CODE.NOT_RUN);
      expect(d.reason).toContain("已经存在");
    }
  });

  it("负控制③：当前在另一条分支上而 --branch 指别名 ⇒ 停，不在分支之间搬工作树", () => {
    const d = decideCreateBranch({ requested: "feat/y", current: "feat/x" });
    expect(d.act).toBe(false);
    expect(d.code).toBe(CODE.NOT_RUN);
    expect(d.reason).toContain("不在分支之间搬");
  });

  it("负控制④：名字是 master / HEAD ⇒ 红（不许把「建分支」做成「切回主干」）", () => {
    for (const name of ["master", "HEAD"]) {
      const d = decideCreateBranch({ requested: name, current: "master" });
      expect(d.act, `名字 ${name} 不该被拿去建分支`).toBe(false);
      expect(d.code).toBe(CODE.RED);
    }
  });
});

describe("classifyPushFailure：push 失败按原话分型，不固定猜 premerge（ISSUE #2825）", () => {
  /* 远端 128 的现场逐字读数（2026-10-31，fix/2823 分支首次 push）：premerge 根本没跑，
   * 旧话术「多半是 pre-push 的合并前复算没放行」把人引去查一条没执行的门禁。 */
  const REMOTE_404_STDERR = [
    "remote: Repository Not Found.",
    "remote: 仓库不存在。",
    "remote: ",
    "remote: trace-id: 271f06a8c6324b9ea1154fa08b1ff7da",
    "remote: token: d5***********************BH",
    "fatal: repository 'https://cnb.cool/moon-read/comfy-app-t3/' not found",
  ].join("\n");

  it("远端 404 现场 ⇒ remote，且不再落「多半是 premerge」那条固定猜测", () => {
    const got = classifyPushFailure("", REMOTE_404_STDERR);
    expect(got.kind).toBe("remote");
    expect(got.note).toContain("凭据");
    /* 禁的是**误导归因的形状**（固定猜测「多半是…复算没放行」），不是 premerge 这个词
     * —— remote 话术里「premerge 与本仓门禁都无关」是正确内容，要留着。 */
    expect(got.note).not.toContain("多半是");
    expect(got.note).not.toContain("复算没放行");
  });

  it("无凭据形态（terminal prompts disabled）也归 remote", () => {
    const got = classifyPushFailure(
      "",
      "fatal: could not read Username for 'https://cnb.cool': terminal prompts disabled",
    );
    expect(got.kind).toBe("remote");
  });

  it("钩子拒绝现场 ⇒ hook（premerge 复算红的原话在上面）", () => {
    const got = classifyPushFailure(
      "",
      [
        "[pre-push] ✗ 合并前复算红了，本次 push 不放行：",
        "      · tsc --noEmit",
        "error: failed to push some refs to 'https://cnb.cool/moon-read/comfy-app-t3'",
      ].join("\n"),
    );
    expect(got.kind).toBe("hook");
    expect(got.note).toContain("pre-push");
  });

  it("两类特征同时在场 ⇒ 仍判 remote（钩子放行后传输被拒，终止原因是远端）", () => {
    const got = classifyPushFailure("", `[pre-push] ✓ 合并前复算全绿\n${REMOTE_404_STDERR}`);
    expect(got.kind).toBe("remote");
  });

  it("空 / 没有特征的输出 ⇒ unknown，不编因（unknown 的话术不点名任何一侧）", () => {
    for (const [out, err] of [
      ["", ""],
      [null, undefined],
      ["", "error: failed to push some refs to 'https://example/x'"],
    ]) {
      const got = classifyPushFailure(out, err);
      expect(got.kind).toBe("unknown");
      expect(got.note).not.toContain("premerge");
      expect(got.note).not.toContain("凭据");
    }
  });

  it("接线判据：runPushStage 真把分型话术念出来（不再固定说 premerge）", () => {
    const logs: Array<string> = [];
    let pushed = 0;
    const ctx = {
      up: { remote: "origin" },
      branch: "fix/x",
      root: "/tmp/nowhere",
      resolveDir: () => null,
      log: (s: string) => logs.push(s),
      /* 远端 404 之后仍会现读一次远端 ref（ISSUE #5490 的读数格）：那一跳不是 push，
       * 所以这一格只数 `push` 那一次；读数命令一律答「取不到」，不参与这一条的判据。 */
      run: (_cmd: string, args: Array<string>) => {
        if (args[0] !== "push") {
          return { status: 1, stdout: "", stderr: "", error: null };
        }
        pushed += 1;
        return { status: 128, stdout: "", stderr: REMOTE_404_STDERR, error: null };
      },
      relay: () => undefined,
    };
    const got = runPushStage(ctx);
    expect(pushed).toBe(1);
    expect(got).toEqual({ stop: true, codes: [CODE.RED] });
    const line = logs.join("\n");
    expect(line).toContain("push 失败（exit 128）");
    expect(line).toContain("远端拒了");
    expect(line).not.toContain("多半是 pre-push");
  });
});

describe("push 被远端 ref 抢先：ref 冲突单独一枚码，不再念成判据红（ISSUE #5490）", () => {
  /* 现场逐字读数（PR #5487 那一轮，同一份检出被多个并发会话共享）：git 吐回来的前两行是
   *   `! [rejected]        feat/x -> feat/x (fetch first)`
   *   `error: failed to push some refs to 'https://cnb.cool/…'`
   * 旧形状落 CODE.RED 并念「pre-push 的合并前复算没放行」—— 而 push 根本没走完，
   * 那句话读起来像「我的代码有问题」，事实是另一个会话刚往同一条 ref 推过一笔。 */
  const REJECTED_STDERR = [
    " ! [rejected]        feat/x -> feat/x (fetch first)",
    "error: failed to push some refs to 'https://cnb.cool/moon-read/comfy-app-t3'",
    "hint: Updates were rejected because the remote contains work that you do not",
    "hint: have locally. This is usually caused by another repository pushing to",
    "hint: the same ref.",
  ].join("\n");

  it("fetch first 现场 ⇒ non_fast_forward，且明说「不是判据红」并给并/变基两条出口", () => {
    const got = classifyPushFailure("", REJECTED_STDERR, {
      remote: "origin",
      branch: "feat/x",
      aheadCount: 1,
    });
    expect(got.kind).toBe("non_fast_forward");
    expect(got.note).toContain("不是判据红");
    expect(got.note).toContain("远端 origin/feat/x");
    expect(got.note).toContain("1 笔");
    expect(got.note).toContain("git fetch origin && git merge origin/feat/x");
    expect(got.note).toContain("git rebase origin/feat/x");
    /* 旧话术把人引去查一条没执行的门禁，这一形里一个字都不许再出现。 */
    expect(got.note).not.toContain("复算没放行");
  });

  it("non-fast-forward / stale info / [remote rejected] 三种指纹都认", () => {
    for (const line of [
      " ! [rejected]        master -> master (non-fast-forward)",
      " ! [rejected]        feat/x -> feat/x (stale info)",
      " ! [remote rejected] feat/x -> feat/x (failed to update ref)",
    ]) {
      expect(classifyPushFailure("", line).kind, line).toBe("non_fast_forward");
    }
  });

  it("ctx 缺事实时念占位写法，不猜一个远端名（与 conflictAdviceLines 同一条口径）", () => {
    const got = classifyPushFailure("", REJECTED_STDERR);
    expect(got.kind).toBe("non_fast_forward");
    expect(got.note).toContain("git fetch <远端> && git merge <远端>/<分支>");
    /* 笔数取不到时照实念 `?`，不拿 `0` 顶（`0 笔` 会读成「远端其实没多东西」）。 */
    expect(got.note).toContain("? 笔");
  });

  it("钩子真拒（只有 [pre-push] 抬头、没有 rejected 行）仍判 hook，没被 ref 分型抢走", () => {
    const got = classifyPushFailure(
      "",
      "[pre-push] ✗ 合并前复算红了，本次 push 不放行：\n      · tsc --noEmit",
    );
    expect(got.kind).toBe("hook");
  });

  it("远端 404 与 ref 冲突同时在场（钩子放行后仍连不上）⇒ 仍判 remote", () => {
    const got = classifyPushFailure(
      "",
      ["remote: Repository Not Found.", REJECTED_STDERR].join("\n"),
    );
    expect(got.kind).toBe("remote");
  });

  it("pushFailureCode：ref 冲突 ⇒ 8 PUSH_REJECTED；其余失败仍是 1 RED", () => {
    expect(pushFailureCode({ status: 1, stdout: "", stderr: REJECTED_STDERR, error: null })).toBe(
      CODE.PUSH_REJECTED,
    );
    expect(pushFailureCode({ status: 128, stdout: "", stderr: "", error: "ETIMEDOUT" })).toBe(
      CODE.RED,
    );
    expect(
      pushFailureCode({ status: 1, stdout: "", stderr: "[pre-push] ✗ 复算红了", error: null }),
    ).toBe(CODE.RED);
    /* 码表里是「没跑起来」那一族（≥2），所以它在合码时压过 1 —— 「树之外的原因」不该
     * 被一句「另有事实红了」盖掉。 */
    expect(combineShipCodes([CODE.RED, CODE.PUSH_REJECTED])).toBe(CODE.PUSH_REJECTED);
    expect(codeTag(CODE.PUSH_REJECTED)).toBe("退 8 PUSH_REJECTED");
  });

  it("接线判据：runPushStage 的 ref 冲突落 8，并念出「本地看到的是旧的那一笔」", () => {
    const logs: Array<string> = [];
    const ctx = {
      up: { remote: "origin" },
      branch: "fix/x",
      root: "/tmp/nowhere",
      resolveDir: () => null,
      log: (s: string) => logs.push(s),
      run: (_cmd: string, args: Array<string>) => {
        if (args[0] === "push") {
          return { status: 1, stdout: "", stderr: REJECTED_STDERR, error: null };
        }
        if (args[0] === "ls-remote") {
          return {
            status: 0,
            stdout: "dd16e1903aaaabbbbccccddddeeeeffff00001111\trefs/heads/fix/x",
            stderr: "",
            error: null,
          };
        }
        if (args[0] === "rev-parse") {
          return {
            status: 0,
            stdout: "c0d1043a9aaaabbbbccccddddeeeeffff00002222",
            stderr: "",
            error: null,
          };
        }
        /* rev-list --left-right --count：左 1 / 右 1（远端比本地多一笔） */
        return { status: 0, stdout: "1\t1", stderr: "", error: null };
      },
      relay: () => undefined,
    };
    const got = runPushStage(ctx);
    expect(got.codes).toEqual([CODE.PUSH_REJECTED]);
    const line = logs.join("\n");
    expect(line).toContain("不是判据红");
    expect(line).toContain("远端比本地多 1 笔");
    expect(line).toContain("refs/remotes/origin/fix/x");
    expect(line).not.toContain("复算没放行");
  });

  it("接线判据：runRerunCiStage 的 ref 冲突同样落 8（重跑意图根本没送达）", () => {
    const logs: Array<string> = [];
    const ctx = {
      up: { remote: "origin" },
      branch: "fix/x",
      root: "/tmp/nowhere",
      log: (s: string) => logs.push(s),
      opt: { dryRun: false },
      slug: null,
      cnbOk: false,
      run: (_cmd: string, args: Array<string>) => {
        if (args[0] === "commit") {
          return { status: 0, stdout: "", stderr: "", error: null };
        }
        if (args[0] === "push") {
          return { status: 1, stdout: "", stderr: REJECTED_STDERR, error: null };
        }
        /* 读 ref 的那几条一律答「取不到」：这一条判的是退码，不是读数。 */
        return { status: 1, stdout: "", stderr: "", error: null };
      },
      relay: () => undefined,
    };
    expect(runRerunCiStage(ctx)).toBe(CODE.PUSH_REJECTED);
  });
});

describe("probeRemoteRef / remoteRefMovedLine：并发会话共享检出时把两笔 sha 念出来（ISSUE #5490）", () => {
  /** 一份按 argv 派发的假执行器：只回答这三条读 ref 的命令。 */
  const makeRun = (table: Record<string, { status?: number; stdout: string }>) => {
    return (_cmd: string, args: Array<string>) => {
      const key =
        args[0] === "rev-parse" ? "rev-parse" : args[0] === "ls-remote" ? "ls-remote" : "rev-list";
      const row = table[key] ?? { status: 1, stdout: "" };
      return { status: row.status ?? 0, stdout: row.stdout, stderr: "", error: null };
    };
  };

  it("三件读数都取得到：远端 sha / 跟踪引用 sha / 远端多几笔", () => {
    const probe = probeRemoteRef(
      makeRun({
        "ls-remote": { stdout: "dd16e1903\trefs/heads/fix/x" },
        "rev-parse": { stdout: "c0d1043a9" },
        "rev-list": { stdout: "1\t3" },
      }),
      { remote: "origin", branch: "fix/x" },
    );
    expect(probe).toEqual({ aheadCount: 3, remoteSha: "dd16e1903", trackedSha: "c0d1043a9" });
  });

  it("远端不可达 / 命令失败 ⇒ 三个字段都是 null（读数没发生，不编）", () => {
    const probe = probeRemoteRef(makeRun({}), { remote: "origin", branch: "fix/x" });
    expect(probe).toEqual({ aheadCount: null, remoteSha: null, trackedSha: null });
    /* 推不出远端名时连命令都不起。 */
    let called = 0;
    expect(
      probeRemoteRef(
        () => {
          called += 1;
          return { status: 0, stdout: "" };
        },
        { remote: null, branch: "fix/x" },
      ),
    ).toEqual({ aheadCount: null, remoteSha: null, trackedSha: null });
    expect(called).toBe(0);
  });

  it("两份 sha 不一致 ⇒ 念一句「本地跟踪引用是旧的」；一致或取不到 ⇒ 一个字不说", () => {
    const moved = remoteRefMovedLine(
      { aheadCount: 1, remoteSha: "dd16e1903", trackedSha: "c0d1043a9" },
      { remote: "origin", branch: "fix/x" },
    );
    /* `short()` 是 9 位，两笔 sha 各念一段就够认人。 */
    expect(moved).toContain("dd16e190");
    expect(moved).toContain("c0d1043a");
    expect(moved).toContain("refs/remotes/origin/fix/x");
    /* 只念读数、不说要不要并 —— 并哪几笔进来是人判。 */
    expect(moved).toContain("脚本不自动 pull / rebase");
    expect(
      remoteRefMovedLine(
        { aheadCount: 1, remoteSha: "dd16e1903", trackedSha: "dd16e1903" },
        { remote: "origin", branch: "fix/x" },
      ),
    ).toBeNull();
    expect(
      remoteRefMovedLine(
        { aheadCount: null, remoteSha: null, trackedSha: null },
        {
          remote: "origin",
          branch: "fix/x",
        },
      ),
    ).toBeNull();
    expect(
      remoteRefMovedLine(
        { aheadCount: null, remoteSha: "dd16e1903", trackedSha: "c0d1043a9" },
        {
          remote: null,
          branch: "fix/x",
        },
      ),
    ).toBeNull();
  });
});

describe("push 预算随复算预算走 + 预算砍的尸检行（ISSUE #4753）", () => {
  /* 现场还原：push 触发的 pre-push 复算是分钟级的（本机 84s~5m35s，光 type-aware
   * oxlint 一档 97~134s），固定 180s 的执行器预算把还在跑复算的 `git push` 整棵砍掉，
   * `status: null` 被读成 exit -1 —— 看起来像宿主杀进程，其实是 ship 自己的预算。 */
  it("pushBudgetMs：默认 = 复算预算 600s + LFS/网络余量 180s", () => {
    expect(pushBudgetMs({})).toBe(780_000);
    expect(pushBudgetMs({ COMFY_PREMERGE_TIMEOUT_MS: undefined })).toBe(780_000);
  });

  it("pushBudgetMs：钩子那侧抬了复算预算（COMFY_PREMERGE_TIMEOUT_MS），push 预算自动跟着抬", () => {
    expect(pushBudgetMs({ COMFY_PREMERGE_TIMEOUT_MS: "1200000" })).toBe(1_380_000);
  });

  it("pushBudgetMs：复算预算非法时回落默认（钩子自己会退 2，push 不替它猜）", () => {
    expect(pushBudgetMs({ COMFY_PREMERGE_TIMEOUT_MS: "abc" })).toBe(780_000);
    expect(pushBudgetMs({ COMFY_PREMERGE_TIMEOUT_MS: "1000" })).toBe(780_000);
  });

  it("commitBudgetMs：默认 600s —— 慢机 D0 的 322~381s 不再被 180s 砍", () => {
    expect(commitBudgetMs({})).toBe(600_000);
    expect(commitBudgetMs({ COMFY_PRECOMMIT_TIMEOUT_MS: undefined })).toBe(600_000);
  });

  it("commitBudgetMs：可用 COMFY_PRECOMMIT_TIMEOUT_MS 抬，非法值回落默认", () => {
    expect(commitBudgetMs({ COMFY_PRECOMMIT_TIMEOUT_MS: "900000" })).toBe(900_000);
    expect(commitBudgetMs({ COMFY_PRECOMMIT_TIMEOUT_MS: "abc" })).toBe(600_000);
    expect(commitBudgetMs({ COMFY_PRECOMMIT_TIMEOUT_MS: "1000" })).toBe(600_000);
  });

  it("pushFailureNote：预算砍（ETIMEDOUT）给尸检话术 —— 测量没发生，不是复算红", () => {
    const note = pushFailureNote({ status: -1, stdout: "", stderr: "", error: "ETIMEDOUT" });
    expect(note).toContain("ETIMEDOUT");
    expect(note).toContain("测量没发生");
    expect(note).toContain("COMFY_PREMERGE_TIMEOUT_MS");
    /* 输出几乎全空是预算砍的形状：不许再落进「看原话定因」的 unknown。 */
    expect(note).not.toContain("看上面的 push 原话定因");
  });

  it("pushFailureNote：其余失败照旧按原话分型（remote 404 ⇒ 凭据话术）", () => {
    const note = pushFailureNote({
      status: 128,
      stdout: "",
      stderr: "remote: Repository Not Found.",
      error: null,
    });
    expect(note).toContain("凭据");
  });

  it("接线判据：runPushStage 的 push 带大预算，ETIMEDOUT 念尸检行", () => {
    const logs: Array<string> = [];
    /** @type {Array<{timeoutMs?: number} | undefined>} */
    const seenOpts: Array<{ timeoutMs?: number } | undefined> = [];
    const ctx = {
      up: { remote: "origin" },
      branch: "fix/x",
      root: "/tmp/nowhere",
      resolveDir: () => null,
      log: (s: string) => logs.push(s),
      run: (_cmd: string, _args: Array<string>, opts?: { timeoutMs?: number }) => {
        seenOpts.push(opts);
        return { status: -1, stdout: "", stderr: "", error: "ETIMEDOUT" };
      },
      relay: () => undefined,
    };
    const got = runPushStage(ctx);
    expect(got).toEqual({ stop: true, codes: [CODE.RED] });
    expect(seenOpts[0]?.timeoutMs).toBe(pushBudgetMs(process.env));
    const line = logs.join("\n");
    expect(line).toContain("push 失败（exit -1）");
    expect(line).toContain("ETIMEDOUT");
    expect(line).not.toContain("远端拒了");
  });
});

describe("runCommitStage：--add 点名的改动已全部在 HEAD ⇒ 跳过提交段（#3602）", () => {
  /* 现场还原：并行检出的树上挂着**别的会话**的常驻脏文件，而本次工作的改动已经
   * 提交（甚至 amend 过）。旧的「树上有任何改动就进提交段」在这一形态下把已提交
   * 的工作堵死在本地：`git add` 全是空操作，钩子在空暂存面上判红。 */
  type Dirty = Record<string, string>;
  function makeCtx(opts: {
    adds: Array<string>;
    /** 覆盖 `git commit` 的返回（#5579 的超时 / 门槛 / 落地三态）。 */
    commit?: {
      commitOutcome?: string;
      error: string | null;
      headAfter?: string;
      headBefore?: string;
      status: number;
      stderr?: string;
      stdout?: string;
      timedOut?: boolean;
    };
    dirty: Dirty;
    staged?: Array<string>;
  }) {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const optsSeen: Array<{ timeoutMs?: number } | undefined> = [];
    const run = (cmd: string, args: Array<string>, runOpts?: { timeoutMs?: number }) => {
      optsSeen.push(runOpts);
      calls.push([cmd, ...args].join(" "));
      if (cmd === "git" && args[0] === "status") {
        /* 按路径限定查询：输出非空 = 这条路径还有可提交的差异。 */
        const p = args[3] ?? "";
        return { error: null, status: 0, stderr: "", stdout: opts.dirty[p] ?? "" };
      }
      /* 封闭暂存面那一读（ISSUE #3597）：`git diff --cached --name-only -z`。
       * 夹具默认「暂存面 = 点名里那些 dirty 路径」，用例要造「预暂存文件」时给 `staged`。 */
      if (cmd === "git" && args[0] === "-c" && args[2] === "diff") {
        const list = opts.staged ?? Object.keys(opts.dirty);
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: list.map((f) => `${f}\u0000`).join(""),
        };
      }
      if (cmd === "git" && args[0] === "rev-parse") {
        return { error: null, status: 0, stderr: "", stdout: "065c2fb79f\n" };
      }
      if (cmd === "git" && args[0] === "commit") {
        const c = opts.commit ?? { status: 0, error: null };
        return {
          status: c.status,
          stdout: c.stdout ?? "",
          stderr: c.stderr ?? "",
          error: c.error,
          ...(c.timedOut === undefined ? {} : { timedOut: c.timedOut }),
          ...(c.commitOutcome === undefined ? {} : { commitOutcome: c.commitOutcome }),
          ...(c.headBefore === undefined ? {} : { headBefore: c.headBefore }),
          ...(c.headAfter === undefined ? {} : { headAfter: c.headAfter }),
        };
      }
      return { error: null, status: 0, stderr: "", stdout: "" };
    };
    /* 三份名单由装配层从整树 porcelain 算出来 —— 名单含**所有**脏路径（含被点名的
     * 那些 dirty 路径），这里直接摆出对应形态。 */
    const ctx = {
      opt: { message: "test: x", messageFile: null, adds: opts.adds },
      root: "/tmp/nowhere",
      staged: [] as Array<string>,
      unstagedModified: Object.keys(opts.dirty),
      untracked: [] as Array<string>,
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    };
    return { calls, logs, ctx, optsSeen };
  }

  it("点名全在 HEAD + 树上有他人脏文件 ⇒ 跳过提交段（不发起 commit、不碰 git add），树上的改动被读出来", () => {
    const { calls, logs, ctx } = makeCtx({
      adds: ["src/a.ts", "docs/b.md"],
      dirty: {
        /* 他人会话的三份常驻脏文件（#3602 现场）：不随本次提交。 */
        "oxlint.config.ts": " M oxlint.config.ts",
        "tests/x.test.ts": " M tests/x.test.ts",
        "tests/y.test.ts": " M tests/y.test.ts",
      },
    });
    const got = runCommitStage(ctx);
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(false);
    expect(calls.some((c) => c.startsWith("git add"))).toBe(false);
    const line = logs.join("\n");
    expect(line).toContain("已全部在 HEAD（065c2fb7）");
    expect(line).toContain("另有 3 项未提交改动");
    expect(line).toContain("保持原样留在工作区");
  });

  it("点名里有一条还有差异 ⇒ 照旧进提交段（git add + git commit 原样发生）", () => {
    const { calls, logs, ctx } = makeCtx({
      adds: ["src/a.ts", "docs/b.md"],
      dirty: { "src/a.ts": " M src/a.ts" },
    });
    const got = runCommitStage(ctx);
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(calls.some((c) => c.startsWith("git add -- src/a.ts"))).toBe(true);
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(true);
    expect(logs.join("\n")).toContain("已提交（门槛全过）");
  });

  it("负控：没给 --add 且树脏 ⇒ 现状不变（仍走提交段，不加新的豁免）", () => {
    const { calls, ctx } = makeCtx({
      adds: [],
      dirty: { "oxlint.config.ts": " M oxlint.config.ts" },
    });
    runCommitStage(ctx);
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(true);
  });

  it("点名全在 HEAD 且树净 ⇒ 跳过但不念「另有」那行（没有可念的事实）", () => {
    const { logs, ctx } = makeCtx({ adds: ["src/a.ts"], dirty: {} });
    runCommitStage(ctx);
    const line = logs.join("\n");
    expect(line).toContain("已全部在 HEAD");
    expect(line).not.toContain("另有");
  });

  it("git commit 带单独的墙钟预算（#5585）：慢机 D0 不被 180s 砍", () => {
    const { calls, ctx, optsSeen } = makeCtx({
      adds: ["src/a.ts"],
      dirty: { "src/a.ts": " M src/a.ts" },
    });
    runCommitStage(ctx);
    const commitIdx = calls.findIndex((c) => c.startsWith("git commit"));
    expect(commitIdx).toBeGreaterThanOrEqual(0);
    expect(optsSeen[commitIdx]?.timeoutMs).toBe(commitBudgetMs(process.env));
    expect(optsSeen[commitIdx]?.timeoutMs).toBeGreaterThan(180_000);
  });

  it("预算到点且 HEAD 未前进 ⇒ NOT_RUN + 独立念「预算到点」，不念成门槛拦下（#5579）", () => {
    const { ctx, logs } = makeCtx({
      adds: ["src/a.ts"],
      commit: {
        status: -1,
        error: "ETIMEDOUT",
        stderr: "[pre-commit] 0 master 分支提交守卫",
        timedOut: true,
        commitOutcome: "timed_out",
        headBefore: "065c2fb79f",
        headAfter: "065c2fb79f",
      },
      dirty: { "src/a.ts": " M src/a.ts" },
    });

    expect(runCommitStage(ctx)).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    const line = logs.join("\n");
    expect(line).toContain("提交段预算到点");
    expect(line).toContain("已回收 git commit");
    expect(line).toContain("不是门槛拦下");
    expect(line).not.toContain("提交被门槛拦下");
  });

  it("预算到点但 HEAD 已前进 ⇒ 念「提交实际落地」并继续（#5579）", () => {
    const { ctx, logs } = makeCtx({
      adds: ["src/a.ts"],
      commit: {
        status: 0,
        error: "ETIMEDOUT",
        timedOut: true,
        commitOutcome: "timeout_committed",
        headBefore: "065c2fb79f",
        headAfter: "abc1234def",
      },
      dirty: { "src/a.ts": " M src/a.ts" },
    });

    expect(runCommitStage(ctx)).toEqual({ stop: false, codes: [CODE.GREEN] });
    const line = logs.join("\n");
    expect(line).toContain("HEAD 已前进");
    expect(line).toContain("提交实际落地");
    expect(line).not.toContain("提交被门槛拦下");
  });

  it("预算到点但执行器没给 outcome ⇒ 仍回读 HEAD 再下结论（#5579）", () => {
    const { ctx, logs } = makeCtx({
      adds: ["src/a.ts"],
      commit: {
        status: -1,
        error: "ETIMEDOUT",
        timedOut: true,
        headBefore: "065c2fb79f",
        headAfter: "abc1234def",
      },
      dirty: { "src/a.ts": " M src/a.ts" },
    });

    expect(runCommitStage(ctx)).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(logs.join("\n")).toContain("提交实际落地");
  });

  it("钩子真的拦下（gate_failed）⇒ 仍是 RED，并保留原因（#5579）", () => {
    const { ctx, logs } = makeCtx({
      adds: ["src/a.ts"],
      commit: {
        status: 1,
        error: null,
        stderr: "[pre-commit] ✗ 组 C 失败",
        commitOutcome: "gate_failed",
      },
      dirty: { "src/a.ts": " M src/a.ts" },
    });

    expect(runCommitStage(ctx)).toEqual({ stop: true, codes: [CODE.RED] });
    expect(logs.join("\n")).toContain("提交被门槛拦下（exit 1）");
  });

  it("执行器没给出可读结果（spawn_error）⇒ NOT_RUN，不冒充门槛红（#5579）", () => {
    const { ctx, logs } = makeCtx({
      adds: ["src/a.ts"],
      commit: { status: -1, error: "COMMIT_HELPER_NO_RESULT", commitOutcome: "spawn_error" },
      dirty: { "src/a.ts": " M src/a.ts" },
    });

    expect(runCommitStage(ctx)).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    expect(logs.join("\n")).toContain("没有给出可读结果");
  });
});

describe("runCommitStage：--add 的暂存面是封闭的（#3597）", () => {
  /* 现场还原（#3596）：另一份并行检出的在途工作被基线同步的 `git apply --3way`
   * 放进暂存区，而 `--add` 只点名本次那几份 —— `git commit` 吃整个 index，
   * 于是那 15 行 `scripts/gates/check-allow-builds.cjs` 随提交上了主干（不在点名名单里、
   * 没有配套用例、事后要三张单子披露）。下面的用例把三条分支钉住：
   * 命中即拦 / 点名目录算覆盖 / 显式 `--allow-staged` 才放行。 */
  function stage(adds: Array<string>, staged: Array<string>, allowStaged = false) {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const run = (cmd: string, args: Array<string>) => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "git" && args[0] === "status") {
        /* 点名路径「还有差异」那一查：这里让每条点名都脏（否则会先走「全在 HEAD」那支）。 */
        const p = args[3] ?? "";
        return { error: null, status: 0, stderr: "", stdout: adds.includes(p) ? ` M ${p}` : "" };
      }
      if (cmd === "git" && args[0] === "-c" && args[2] === "diff") {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: staged.map((f) => `${f}\u0000`).join(""),
        };
      }
      return { error: null, status: 0, stderr: "", stdout: "" };
    };
    const got = runCommitStage({
      opt: { message: "fix(x): y", messageFile: null, adds, allowStaged },
      root: "/tmp/nowhere",
      staged,
      unstagedModified: [],
      untracked: [],
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    });
    return { got, logs, calls };
  }

  it("暂存区里另有未点名的预暂存文件 ⇒ 退 2、逐个念出路径、一次 commit 都不发", () => {
    const { got, logs, calls } = stage(
      ["src/a.ts", "changelog.d/3597-x.md"],
      ["scripts/gates/check-allow-builds.cjs", "src/a.ts"],
    );
    expect(got).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(false);
    const line = logs.join("\n");
    expect(line).toContain("另有 1 个文件不在本次 --add 点名里");
    /* 泄漏的是谁必须逐个念出来：只说「有未点名文件」等于让人自己回去翻 index。 */
    expect(line).toContain("· scripts/gates/check-allow-builds.cjs");
    expect(line).toContain("这一笔不提交（退 2 NOT_RUN）");
    /* 三条出口都在话术里（撤暂存 / 补点名 / 显式放行）—— 只给「停」不给出口就是死路。 */
    expect(line).toContain("git restore --staged");
    expect(line).toContain("--allow-staged");
  });

  it("点名覆盖整个目录 ⇒ 该目录下已暂存的文件都算声明过（不误拦）", () => {
    const { got, logs } = stage(["scripts"], ["scripts/a.mjs", "scripts/nested/b.mjs"]);
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(logs.join("\n")).toContain("暂存面封闭：2 个已暂存文件全部在 --add 点名里");
  });

  it("#3619/#3676：--no-commit ⇒ 跳过提交段、一条 git 命令都不发，HEAD 原样进推送段", () => {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const run = (cmd: string, args: Array<string>) => {
      calls.push([cmd, ...args].join(" "));
      return { error: null, status: 0, stderr: "", stdout: "" };
    };
    const got = runCommitStage({
      opt: { message: null, messageFile: null, adds: [], allowStaged: false, noCommit: true },
      root: "/tmp/nowhere",
      /* 树上挂着别的会话的常驻脏文件（#3619 现场）：它们不属于这一跳，保持原样。 */
      staged: ["oxlint.config.ts"],
      unstagedModified: ["tests/check-allow-builds.test.ts"],
      untracked: [".scratch-t3597/x"],
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    });
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(calls, "跳过提交段 = 一次 git 伸手都没有").toEqual([]);
    const line = logs.join("\n");
    expect(line).toContain("--no-commit：这一笔已由我自己提交过");
    expect(line).toContain("HEAD 原样进推送段");
  });

  it("#5489：--no-commit + --add ⇒ 核对面：点名的路径都已在 HEAD 里就放行（不代提交）", () => {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const run = (cmd: string, args: Array<string>) => {
      calls.push([cmd, ...args].join(" "));
      /* 空输出 = 这条路径与 HEAD 逐字一致（`git status --porcelain -- <路径>` 的判法）。 */
      return { error: null, status: 0, stderr: "", stdout: "" };
    };
    const got = runCommitStage({
      opt: {
        message: null,
        messageFile: null,
        adds: ["src/a.ts", "changelog.d/5489-x.md"],
        allowStaged: false,
        noCommit: true,
      },
      root: "/tmp/nowhere",
      staged: [],
      unstagedModified: [],
      untracked: [],
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    });
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    /* 只核对、不提交：一次 `git add` / `git commit` 都不许发。 */
    expect(calls).toEqual([
      "git status --porcelain -z -- src/a.ts",
      "git status --porcelain -z -- changelog.d/5489-x.md",
    ]);
    expect(logs.join("\n")).toContain("--add 核对：点名的 2 个路径已全部在 HEAD 里");
  });

  it("#5489：--no-commit + --add 而那条路径还在工作树里 ⇒ 退 2 并逐条点名（不代提交）", () => {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const run = (cmd: string, args: Array<string>) => {
      const line = [cmd, ...args].join(" ");
      calls.push(line);
      /* 第一条干净、第二条还有差异（「我说提交过了，它其实没进」）。 */
      const dirty = line.endsWith("-- src/b.ts");
      return { error: null, status: 0, stderr: "", stdout: dirty ? " M src/b.ts\n" : "" };
    };
    const got = runCommitStage({
      opt: {
        message: null,
        messageFile: null,
        adds: ["src/a.ts", "src/b.ts"],
        allowStaged: false,
        noCommit: true,
      },
      root: "/tmp/nowhere",
      staged: [],
      unstagedModified: ["src/b.ts"],
      untracked: [],
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    });
    expect(got).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    const line = logs.join("\n");
    expect(line).toContain("还不是");
    expect(line).toContain("· src/b.ts");
    expect(line).not.toContain("· src/a.ts");
    /* 出口两条都念出来：自己提交（推荐）或去掉 --add。 */
    expect(line).toContain("先把它们自己提交掉再重跑");
    expect(calls.some((c) => c.startsWith("git add"))).toBe(false);
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(false);
  });

  it("#5489：--no-commit + --message-file ⇒ 念一行「不用于提交，只兜标题」", () => {
    const logs: Array<string> = [];
    const got = runCommitStage({
      opt: {
        message: null,
        messageFile: ".git/msg.txt",
        adds: [],
        allowStaged: false,
        noCommit: true,
      },
      root: "/tmp/nowhere",
      staged: [],
      unstagedModified: [],
      untracked: [],
      log: (s: string) => logs.push(s),
      run: () => {
        throw new Error("跳过提交段 = 一次 git 伸手都没有");
      },
      relay: () => undefined,
    });
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(logs.join("\n")).toContain("提交段已跳过 ⇒ 这枚不用于提交");
  });

  it("`scripts/lib` 那种前缀不许把 `scripts/libfoo.ts` 也算进来", () => {
    const { got, logs } = stage(["src/lib"], ["src/libfoo.ts"]);
    expect(got).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    expect(logs.join("\n")).toContain("· src/libfoo.ts");
  });

  it("显式 --allow-staged ⇒ 放行，并把「提交面比点名更大」念出来", () => {
    const { got, logs, calls } = stage(
      ["src/a.ts"],
      ["scripts/gates/check-allow-builds.cjs", "src/a.ts"],
      true,
    );
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(true);
    expect(logs.join("\n")).toContain("--allow-staged：放行");
  });

  it("负控：没给 --add ⇒ 一次都不读暂存面（那条路的暂存面由调用方负责）", () => {
    const { got, calls } = stage([], ["scripts/gates/check-allow-builds.cjs"]);
    expect(got).toEqual({ stop: false, codes: [CODE.GREEN] });
    expect(calls.some((c) => c.includes("--cached"))).toBe(false);
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(true);
  });

  it("读不到暂存清单 ⇒ 不按「没有多余文件」放行（拿不到测量 ≠ 结果是绿的）", () => {
    const logs: Array<string> = [];
    const calls: Array<string> = [];
    const run = (cmd: string, args: Array<string>) => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "git" && args[0] === "status") {
        return { error: null, status: 0, stderr: "", stdout: " M src/a.ts" };
      }
      if (cmd === "git" && args[0] === "-c") {
        return { error: null, status: 128, stderr: "fatal: bad index", stdout: "" };
      }
      return { error: null, status: 0, stderr: "", stdout: "" };
    };
    const got = runCommitStage({
      opt: { message: "fix(x): y", messageFile: null, adds: ["src/a.ts"] },
      root: "/tmp/nowhere",
      staged: ["src/a.ts"],
      unstagedModified: [],
      untracked: [],
      log: (s: string) => logs.push(s),
      run,
      relay: () => undefined,
    });
    expect(got).toEqual({ stop: true, codes: [CODE.NOT_RUN] });
    expect(calls.some((c) => c.startsWith("git commit"))).toBe(false);
    expect(logs.join("\n")).toContain("读不到暂存清单");
  });
});

describe("classifyStagedSurface：封闭暂存面的纯判据（#3597）", () => {
  it("点名目录算覆盖，点名文件算覆盖，其余都是未点名", () => {
    const r = classifyStagedSurface({
      staged: ["src/a.ts", "docs/b.md", "scripts/c.mjs", "src/libfoo.ts"],
      adds: ["src", "docs/b.md"],
      root: "/repo",
    });
    expect(r.covered).toEqual(["docs/b.md", "src/a.ts", "src/libfoo.ts"]);
    expect(r.unclaimed).toEqual(["scripts/c.mjs"]);
    expect(r.allowed).toBe(false);
  });

  it("Windows 形态的点名（反斜杠 / `./` 前缀 / 绝对路径）归一后仍命中", () => {
    for (const add of [String.raw`src\a.ts`, "./src/a.ts", String.raw`G:\repo\src\a.ts`]) {
      const r = classifyStagedSurface({
        staged: ["src/a.ts"],
        adds: [add],
        root: String.raw`G:\repo`,
      });
      expect(r.unclaimed, `add=${add}`).toEqual([]);
      expect(r.allowed).toBe(true);
    }
  });

  it("空点名集合 ⇒ 一切都算未点名（只在真有 --add 时才被调用）", () => {
    const r = classifyStagedSurface({ staged: ["a.ts"], adds: [], root: "/repo" });
    expect(r.unclaimed).toEqual(["a.ts"]);
    expect(r.allowed).toBe(false);
  });

  it("allowStaged 打开 ⇒ 放行但清单照旧给出来（读数不被吞掉）", () => {
    const r = classifyStagedSurface({
      staged: ["a.ts", "b.ts"],
      adds: ["a.ts"],
      root: "/repo",
      allowStaged: true,
    });
    expect(r.allowed).toBe(true);
    expect(r.unclaimed).toEqual(["b.ts"]);
  });

  it("splitStagedNames：NUL 分隔原样切开，中文与空格名不被转义", () => {
    /* 读出来的是原值：本仓文档名含中文，而 `core.quotePath` 默认的八进制转义形态
     * 与 `--add` 里的人写的原值逐字对不上，名单匹配会永远「没命中自己」。 */
    expect(splitStagedNames("docs/中文 名.md\u0000src/a.ts\u0000")).toEqual([
      "docs/中文 名.md",
      "src/a.ts",
    ]);
    expect(splitStagedNames("")).toEqual([]);
  });

  it("addPathKey：反斜杠 / `./` / 绝对路径 / 结尾斜杠都归一，且不改大小写", () => {
    expect(addPathKey(String.raw`scripts\a.mjs`, String.raw`G:\repo`)).toBe("scripts/a.mjs");
    expect(addPathKey(String.raw`.\scripts/a.mjs`, String.raw`G:\repo`)).toBe("scripts/a.mjs");
    expect(addPathKey(String.raw`G:\repo\scripts\a.mjs`, String.raw`G:\repo`)).toBe(
      "scripts/a.mjs",
    );
    expect(addPathKey("scripts/", String.raw`G:\repo`)).toBe("scripts");
    expect(addPathKey("Docs/Readme.md", "/repo")).toBe("Docs/Readme.md");
  });
});

describe("decideCleanBranch：只跟在验真的合并之后，且只删这一次那一条", () => {
  it("没给 --clean-branch ⇒ 这一格根本不存在", () => {
    const d = decideCleanBranch({
      requested: false,
      landedVerified: true,
      branch: "feat/x",
    });
    expect(d.act).toBe(false);
    expect(d.code).toBeNull();
  });

  it("要求了但这一跳没有验真的合并 ⇒ 2 并说明（本地那条是这些提交唯一的对象）", () => {
    const d = decideCleanBranch({
      requested: true,
      landedVerified: false,
      branch: "feat/x",
    });
    expect(d.act).toBe(false);
    expect(d.code).toBe(CODE.NOT_RUN);
    expect(d.reason).toContain("唯一的对象");
  });

  it("负控制：分支名为空 / 是 master ⇒ 不删（不猜名字，更不删主干）", () => {
    for (const branch of ["", "master", "HEAD"]) {
      const d = decideCleanBranch({
        requested: true,
        landedVerified: true,
        branch,
      });
      expect(d.act, `分支名「${branch}」不该走到删除`).toBe(false);
      expect(d.code).toBe(CODE.NOT_RUN);
    }
  });

  it("验真过 + 正常分支名 ⇒ 才允许动 ref", () => {
    expect(
      decideCleanBranch({
        requested: true,
        landedVerified: true,
        branch: "feat/x",
      }),
    ).toEqual({ act: true, code: null, branch: "feat/x", reason: "" });
  });
});

describe("closeIssues：回执不算结论，独立回读三件原值才算", () => {
  /** 按 cnb 的子命令答；`calls` 记录每一次伸手。 */
  function io(opts: {
    body?: string;
    closedAt?: string | null;
    merged?: Array<{ is_merged: boolean; number: number; title: string }>;
    /** `--as-merged` 那条凭据 PR 的回读形状（ISSUE #2491）：`null` = 取不到（非 JSON）。 */
    pull?: { is_merged?: boolean; title?: string } | null;
    state?: string;
    stateReason?: string | null;
    update?: string | null;
  }) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const json = (data: unknown) =>
      JSON.stringify({ status: 200, contentType: "application/json", data });
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      calls.push(args.join(" "));
      if (args[0] === "pulls" && args[1] === "get-pull") {
        if (opts.pull === null || opts.pull === undefined) {
          return { status: 0, stdout: "", stderr: "", error: null };
        }
        return {
          status: 0,
          stdout: json({ number: 2487, ...opts.pull }),
          stderr: "",
          error: null,
        };
      }
      if (args[0] === "pulls" && args[1] === "list-pulls") {
        return {
          status: 0,
          stdout: json(opts.merged ?? []),
          stderr: "",
          error: null,
        };
      }
      if (args[0] === "issues" && args[1] === "update-issue") {
        if (opts.update === null) {
          return { status: 0, stdout: "boom", stderr: "", error: null };
        }
        return {
          status: 0,
          stdout: opts.update ?? json({ number: 2070, state: "closed" }),
          stderr: "",
          error: null,
        };
      }
      if (args[0] === "issues" && args[1] === "get-issue") {
        return {
          status: 0,
          stdout: json({
            number: 2070,
            state: opts.state ?? "closed",
            state_reason: opts.stateReason ?? "completed",
            closed_at: opts.closedAt ?? "2026-10-21T08:54:30Z",
            /* 不给 `body` 时**不补空串** —— 「回读里没这一格」与「正文是空的」是两件事，
             * 后者可以念成零条，前者不行（#2251）。 */
            ...(opts.body === undefined ? {} : { body: opts.body }),
          }),
          stderr: "",
          error: null,
        };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    return { run, calls, log };
  }

  const landedOk = {
    title: "fix(a): 一格 (#2070)",
    sha: "abc1234",
    verified: true,
  };

  it("合上了 ⇒ 关它、再回读，并把三件原值打出来", () => {
    const f = io({});
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls[0]).toContain("--state closed --state-reason completed");
    // 回读是一次**独立的** get-issue，不是复用 update 的返回。
    expect(f.calls.some((c) => c.includes("get-issue"))).toBe(true);
    expect(f.log.join("\n")).toContain("state=closed");
    expect(f.log.join("\n")).toContain("closed_at=2026-10-21T08:54:30Z");
  });

  it("正文里还列着条目 ⇒ 念出形态读数，退码一次也不动（是读数不是闸，#2251）", () => {
    /* 「处置了几条」机器读不出来，但「正文里数得出几条」能。这一格钉的不是数字，
     * 是**方向**：unchecked > 0 时退码必须仍是 GREEN —— 做成闸就会逼人把正文删短来凑数
     * （与 §13.10.9 那句「随手挂一张别人的单子」同型）。 */
    const f = io({
      body: "### 红的那两条\n- [ ] 体积那条\n- [ ] 预算那条\n- [x] 已经修掉的\n1. 待确认的警告\n",
    });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    const all = f.log.join("\n");
    expect(all).toContain("小节 1");
    expect(all).toContain("未勾 2/已勾 1");
    expect(all).toContain("序号 1");
    expect(all).toContain("不改退码");
    expect(code).toBe(CODE.GREEN);
  });

  it("回读里没有正文那一格 ⇒ 念「正文没读到」，不许念成「零条」", () => {
    const f = io({});
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    const all = f.log.join("\n");
    expect(all).toContain("正文没读到");
    expect(all).not.toContain("小节 0");
    expect(code).toBe(CODE.GREEN);
  });

  it("回读说还开着 ⇒ 红（1），不跟着回执念成绿", () => {
    const f = io({ state: "open", stateReason: null, closedAt: null });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    expect(code).toBe(CODE.RED);
    expect(f.log.join("\n")).toContain("state=open");
  });

  it("关闭调用没拿到 JSON ⇒ 2，且**不发**那次回读（没执行者就不去猜）", () => {
    const f = io({ update: null });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls.filter((c) => c.includes("get-issue"))).toEqual([]);
  });

  it("最要紧的那条安全边界：这一跳没合并成 ⇒ cnb **一次都不碰**", () => {
    /* 误把 `--close-issue` 带在轮询那一跳（或合并被拒的那一次）上时，
     * 世界不能被改动 —— 关掉一张没落地的单子，正是这一族最贵的误读。 */
    const f = io({});
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: { title: "fix(a): 一格 (#2070)", sha: "", verified: false },
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls).toEqual([]);
    expect(f.log.join("\n")).toContain("没有执行");
  });

  it("合上了但标题无号、人也没点名 ⇒ 按设计跳过（SKIPPED）：cnb 一次都不碰，不再读成失败（7213）", () => {
    /* 全托管现场（ISSUE 7213）：合并 ✓、清分支 ✓、关单无事可做 —— 旧形状退 2，
     * 屏幕结论行「有一步没跑起来」把一次成功交付读成失败。 */
    const f = io({});
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: { title: "docs(x): 这行没写号", sha: "abc1234", verified: true },
    });
    expect(code, f.log.join("\n")).toBe(CODE.SKIPPED);
    expect(f.calls).toEqual([]);
    const all = f.log.join("\n");
    expect(all).toContain("按设计跳过");
    expect(all).toContain("不是失败");
    expect(all).toContain("docs(x): 这行没写号");
  });

  it("跳过时标题里的裸引用顺手给补关出口：号与 --as-merged 都替人念出来（7213）", () => {
    const f = io({});
    const ref = 7115;
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: { title: `feat(docs): 与 #${ref} 同源的一格`, sha: "abc1234", verified: true },
    });
    expect(code, f.log.join("\n")).toBe(CODE.SKIPPED);
    const all = f.log.join("\n");
    expect(all).toContain(`标题引用了 #${ref}`);
    expect(all).toContain(`--close-issue ${ref}`);
    expect(all).toContain("--as-merged");
  });

  it("已经关着的单子再跑一次：幂等，回读带的是第一次那个时刻", () => {
    const f = io({ closedAt: "2026-10-21T07:02:02Z" });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: landedOk,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.log.join("\n")).toContain("closed_at=2026-10-21T07:02:02Z");
  });

  it("没给 --close-issue ⇒ 这一格根本不存在（不落任何码、也不打字）", () => {
    const f = io({});
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: false,
      landed: landedOk,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls).toEqual([]);
    expect(f.log).toEqual([]);
  });

  /* ── 补关通道（ISSUE #2199）：人点名的号，前提换成「平台查得到落地证明」 ── */

  it("补关：平台查得到它随某条已合并 PR 落地 ⇒ 关它并回读（来源要念出来）", () => {
    const f = io({
      merged: [
        {
          number: 2182,
          is_merged: true,
          title: "fix(ci): 四条判据 (#2179) (#2182)",
        },
      ],
    });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: null,
      explicit: [2179],
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls.some((c) => c.includes("list-pulls"))).toBe(true);
    expect(f.calls.some((c) => c.includes("update-issue") && c.includes("2179"))).toBe(true);
    expect(f.log.join("\n")).toContain("落地证明是已合并的 PR #2182");
  });

  it("补关：查不到落地证明 ⇒ 2，且**一次写动作都不发**", () => {
    const f = io({ merged: [] });
    const code = closeIssues({
      run: f.run,
      log: (l) => f.log.push(l),
      slug: "org/repo",
      closeIssue: true,
      landed: null,
      explicit: [2179],
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls.filter((c) => c.includes("update-issue"))).toEqual([]);
    expect(f.log.join("\n")).toContain("查不到");
    expect(f.log.join("\n")).not.toContain("手动");
  });

  /**
   * `--as-merged` 改的是「凭什么关」那一条前提（ISSUE #2491）。三态各有出口：`true` 关；`false` 退 1
   * （前提被平台推翻是事实，不是没跑起来）；取不到退 2（既不关也不判未合并）。每格同时问「写动作发没发」
   * 与「退码是几」—— 只钉一侧会漏掉「念成 2 让人去重跑」与「念成 0 就是假完成」。
   */
  describe("#2491 --as-merged：凭据由人点名，合并与否仍由平台回读", () => {
    it("点名的 PR 回读 is_merged=true ⇒ 关，且**不再**扫「已合并 PR」那份列表", () => {
      const f = io({
        pull: {
          is_merged: true,
          title: "fix(e2e): 对齐换页后的 /models (#2487)",
        },
      });
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: null,
        explicit: [2488],
        asMerged: 2487,
      });
      expect(code, f.log.join("\n")).toBe(CODE.GREEN);
      expect(f.calls.some((c) => c.includes("update-issue"))).toBe(true);
      /* 有了点名的凭据就不必再反查列表 —— 那一路正是这张单**结构上**走不通的那条。
       * 断言「没扫」而不是「扫了也没关系」：留着那趟扫描会把两条凭据混成一句读得通的话。 */
      expect(f.calls.some((c) => c.includes("list-pulls"))).toBe(false);
      const text = f.log.join("\n");
      expect(text).toContain("is_merged=true");
      expect(text).toContain("PR #2487");
      expect(text).toContain("state=closed");
    });

    it("点名的 PR 回读 is_merged=false ⇒ 退 **1**（前提被推翻），一张也不关", () => {
      const f = io({
        pull: { is_merged: false, title: "fix(x): 还没人审 (#2487)" },
      });
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: null,
        explicit: [2488],
        asMerged: 2487,
      });
      /* 这一格落红而不是 2 是有意的：命令跑起来了、平台也答了，答案是「那条 PR 没合并」。
       * 念成 2 会让人去重跑，念成 0 就是假完成 —— 两头都不许。 */
      expect(code, f.log.join("\n")).toBe(CODE.RED);
      expect(f.calls.filter((c) => c.includes("update-issue"))).toEqual([]);
      expect(f.log.join("\n")).toContain("前提不成立");
    });

    it("那条 PR 取不到读数 ⇒ 退 **2**，既不关也不判它没合并", () => {
      const f = io({ pull: null });
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: null,
        explicit: [2488],
        asMerged: 2487,
      });
      expect(code, f.log.join("\n")).toBe(CODE.NOT_RUN);
      expect(f.calls.filter((c) => c.includes("update-issue"))).toEqual([]);
      expect(f.log.join("\n")).toContain("没有结论");
    });
  });

  /**
   * 引用与认领是两件事（ISSUE #2646）。现场：PR #2642 标题里的 `#730` 被推定成本轮要关的单子 —— 那次只是
   * 运气（已 closed，重复关 no-op），在世单子就是静默关掉别人的单，而 `update-issue` 包装退出码照旧 0。
   * 下面三条按贵的顺序：先钉不关（后果最重），再钉念出来（可审计），最后钉人点名那条路没被收窄误伤。
   */
  describe("标题正文里的裸 #号 不算认领凭证（ISSUE #2646）", () => {
    const mixedTitleLanded = {
      title: "test(gates): #730 那格改判忽略面 (#2603)",
      sha: "abc1234",
      verified: true,
    };

    it("只关 (#2603)，#730 一次都不碰", () => {
      const f = io({});
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: mixedTitleLanded,
      });
      expect(code, f.log.join("\n")).toBe(CODE.GREEN);
      const updates = f.calls.filter((c) => c.includes("update-issue"));
      /* 「一次都不碰」要数调用次数，不能只看没报错：多关一张单子在退出码上是零成本。 */
      expect(updates).toHaveLength(1);
      expect(updates[0]).toContain("--number 2603");
      expect(updates.join("\n")).not.toContain("--number 730");
    });

    it("那句「没关」要念出来 —— 静默不关与静默关掉，读者读到的是同一种「不知道处理过没有」", () => {
      const f = io({});
      closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: mixedTitleLanded,
      });
      const all = f.log.join("\n");
      expect(all).toContain("标题引用了 #730");
      expect(all).toContain("没关");
      /* 出口要给全：只说「没关」而不说怎么才能关，读者会以为这是脚本漏了什么。 */
      expect(all).toContain("--close-issue 730");
    });

    it("人点名仍然算 —— 收窄只针对**推定**，不针对显式动作（硬规则 28 第一条）", () => {
      const f = io({});
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug: "org/repo",
        closeIssue: true,
        landed: { title: "test(gates): 一格没有括号号", sha: "", verified: true },
        explicit: [730],
      });
      expect(code, f.log.join("\n")).toBe(CODE.GREEN);
      expect(f.calls.filter((c) => c.includes("update-issue"))).toHaveLength(1);
      expect(f.calls[0]).toContain("--number 730");
    });
  });
});

/**
 * `--as-merged`（ISSUE #2491）的函数层与入口层：回读三态、旗标两种写法、误用当场拒。动作面三格嵌在上面那个
 * describe（共用假执行者 `io`，不抄第二份）。防两个反向误读：把「按标题反查不到」当「没落地」（每日档自动
 * 立案的单子永远关不掉）；或接受人一句「随那条 PR 落的」（正是 `--force-close`，`ship-close.mjs` 文件头第 3 条禁止）。
 */
describe("#2491 --as-merged：凭据由人点名，合并与否仍由平台回读", () => {
  it("fetchPullMergeProof：三态之外还认得「标题尾数是 PR 号」那一坑", () => {
    const ok = (data: unknown): FakeResult => ({
      status: 0,
      stdout: JSON.stringify({ status: 200, data }),
      stderr: "",
      error: null,
    });
    const base = { run: () => ok({}), slug: "org/repo", prNumber: 2487 };
    expect(
      fetchPullMergeProof({
        ...base,
        run: () => ok({ is_merged: true, title: "fix(x): … (#2487)" }),
      }),
    ).toEqual({
      state: "merged",
      title: "fix(x): …",
      prNumber: 2487,
    });
    expect(fetchPullMergeProof({ ...base, run: () => ok({ is_merged: false }) }).state).toBe(
      "not-merged",
    );
    /* 「回读里没有 is_merged 那一格」不能读成 false：那是没有结论，不是前提被推翻。 */
    expect(fetchPullMergeProof({ ...base, run: () => ok({ title: "x" }) }).state).toBe(
      "unreadable",
    );
    expect(
      fetchPullMergeProof({
        ...base,
        run: () => ({ status: 0, stdout: "boom", stderr: "", error: null }),
      }).state,
    ).toBe("unreadable");
  });

  it("parseArgs：两种写法共用一处；不像号与重复都进 bad，不静默收下", () => {
    expect(parseArgs(["--as-merged", "2487"]).asMerged).toBe(2487);
    expect(parseArgs(["--as-merged=2487"]).asMerged).toBe(2487);
    expect(parseArgs(["--as-merged", "#2487"]).asMerged).toBe(2487);
    expect(parseArgs(["--as-merged", "标题粘错了"]).asMergedBad).toEqual(["标题粘错了"]);
    expect(parseArgs(["--as-merged"]).asMergedBad).toEqual(["(缺号)"]);
    /* 个位数不进（`parseIssueNumberToken` 的下限是 2 位）：把 `--as-merged 7` 读成
     * 「存在第 7 号 PR」比多问一句贵。*/
    expect(parseArgs(["--as-merged=7"]).asMergedBad).toEqual(["7"]);
    expect(parseArgs(["--as-merged=2487", "--as-merged=2489"]).asMergedBad).toEqual([
      "重复的 --as-merged（前一条 #2487）",
    ]);
    expect(parseArgs(["--as-merged=2487", "--as-merged=2489"]).asMerged).toBe(2487);
    expect(parseArgs([]).asMerged).toBeNull();
  });

  it("`--as-merged` 没带 `--close-issue` ⇒ 退 2：它没有执行者，不能留一句沉默", async () => {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "cnb" && args[0] === "--version") {
        return { status: 0, stdout: "1.15.25", stderr: "", error: null };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const code = await main({
      args: ["--as-merged", "2487"],
      env: {},
      run,
      log: (l: string) => log.push(l),
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(log.join("\n")).toContain("没有任何执行者");
    /* 这一格一次写动作都不该发：它连「要关哪张」都还没拿到。 */
    expect(calls.filter((c) => /update-issue|merge-pull|git push|git commit/.test(c))).toEqual([]);
  });
});

describe("#3597 --allow-staged 没有 --add 时没有执行者：当场点名，不留一句沉默", () => {
  it("只给 --allow-staged ⇒ 退 2，且一条 git / cnb 写动作都不发", async () => {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "cnb" && args[0] === "--version") {
        return { status: 0, stdout: "1.15.25", stderr: "", error: null };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const code = await main({
      args: ["--message-file", ".git/msg.txt", "--allow-staged"],
      env: {},
      run,
      log: (l: string) => log.push(l),
    });
    expect(code).toBe(CODE.NOT_RUN);
    const line = log.join("\n");
    expect(line).toContain("--allow-staged 是给 --add 那一格放行用的");
    /* 两条出口都要在话术里：点名该带的、或干脆不带这枚（那条路本来由调用方负责暂存面）。 */
    expect(line).toContain("--add <路径>");
    expect(calls.filter((c) => /git (?:commit|push|add)/.test(c))).toEqual([]);
  });
});

describe("#2199 --close-issue 收号：三种写法都认，不像号的 token 当场点名", () => {
  it("裸旗标保持今天的行为：号从标题取，一个 token 都不收", () => {
    const o = parseArgs(["--close-issue"]);
    expect(o.closeIssue).toBe(true);
    expect(o.closeIssueNumbers).toEqual([]);
    expect(o.closeIssueBad).toEqual([]);
  });

  it("空格分隔：2179 / #2179 / 多个号；后面的旗标不被吞掉", () => {
    expect(parseArgs(["--close-issue", "2179"]).closeIssueNumbers).toEqual([2179]);
    expect(parseArgs(["--close-issue", "#2179"]).closeIssueNumbers).toEqual([2179]);
    const many = parseArgs(["--close-issue", "2179", "2186", "--clean-branch"]);
    expect(many.closeIssueNumbers).toEqual([2179, 2186]);
    expect(many.cleanBranch).toBe(true);
  });

  it("等号写法：逗号与空白都切开", () => {
    expect(parseArgs(["--close-issue=2179,2186"]).closeIssueNumbers).toEqual([2179, 2186]);
    expect(parseArgs(["--close-issue=#2179 2186"]).closeIssueNumbers).toEqual([2179, 2186]);
  });

  it("不像号 ⇒ 记进 bad 并**停手**，不吞后面的旗标", () => {
    const o = parseArgs(["--close-issue", "abc", "--merge"]);
    expect(o.closeIssueBad).toEqual(["abc"]);
    expect(o.closeIssueNumbers).toEqual([]);
    expect(o.merge).toBe(true);
  });

  it("负控制：单个数字不像号（那是打错，不是一张一号单子）", () => {
    expect(parseArgs(["--close-issue", "1"]).closeIssueBad).toEqual(["1"]);
    expect(parseIssueNumberToken("2179")).toBe(2179);
    expect(parseIssueNumberToken("#2179")).toBe(2179);
    expect(parseIssueNumberToken("#")).toBeNull();
  });
});

describe("#2199 两条通道：前提不同，落地证明是同一条线", () => {
  it("本轮已验真 ⇒ 标题号 + 人点名的号并集去重，来源分开标", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: "fix(a): 一格 (#2070)",
      explicit: [2070, 2179],
    });
    expect(d.act).toBe(true);
    expect(d.numbers).toEqual([2070, 2179]);
    expect(d.sources.get(2070)).toContain("本轮");
    expect(d.sources.get(2179)).toContain("人点名");
  });

  it("本轮没合并 + 查得到落地证明 ⇒ 只关查得到的那张", () => {
    const proofs = new Map([[2179, { prNumber: 2182, title: "fix(ci): 四条判据 (#2179)" }]]);
    const d = decideCloseIssue({
      requested: true,
      landedVerified: false,
      title: "",
      explicit: [2179, 2200],
      proofs,
      proofScanned: 12,
    });
    expect(d.act).toBe(true);
    expect(d.numbers).toEqual([2179]);
    expect(d.unproven).toEqual([2200]);
    expect(d.sources.get(2179)).toContain("#2182");
  });

  it("本轮没合并 + 查不到 ⇒ 2，话术是「不构成结论」，**不含「手动」**", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: false,
      title: "",
      explicit: [2179],
      proofs: new Map(),
      proofScanned: 40,
    });
    expect(d.act).toBe(false);
    expect(d.code).toBe(CODE.NOT_RUN);
    expect(d.unproven).toEqual([2179]);
    expect(d.reason).toContain("最近 40");
    expect(d.reason).not.toContain("手动");
  });

  it("取不到那份列表 ⇒ 2（不是 0），也不念成「查不到」", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: false,
      title: "",
      explicit: [2179],
      proofRan: false,
    });
    expect(d.code).toBe(CODE.NOT_RUN);
    expect(d.reason).toContain("没有结论");
    expect(d.reason).not.toContain("查不到");
  });
});

describe("#2199 pullTitleBody：先剥掉平台追加的 PR 尾数，再提号", () => {
  it("只剥末尾那个 (#PR号)，中间的 (#单号) 原样留着", () => {
    expect(pullTitleBody("fix(a): 一格 (#2070) (#2182)", 2182)).toBe("fix(a): 一格 (#2070)");
    expect(pullTitleBody("fix(a): 一格 (#2070)", 2182)).toBe("fix(a): 一格 (#2070)");
  });

  it("负控制：PR 号不是纯数字 ⇒ 原样返回（不拿别人的输入去构造正则）", () => {
    expect(pullTitleBody("x (#1)", "1)(.*")).toBe("x (#1)");
  });
});

describe("#2199 findMergedPullProofs：只认 is_merged，先剥尾数再找号", () => {
  function io(pages: Array<Array<unknown>>, opts: { fail?: boolean } = {}) {
    const calls: Array<string> = [];
    const run = (_c: string, args: Array<string>): FakeResult => {
      calls.push(args.join(" "));
      if (opts.fail === true) {
        return { status: 9, stdout: "", stderr: "", error: null };
      }
      const page = Number(args[args.indexOf("--page") + 1]);
      const data = pages[page - 1] ?? [];
      return {
        status: 0,
        stdout: JSON.stringify({ status: 200, data }),
        stderr: "",
        error: null,
      };
    };
    return { run, calls };
  }

  it("命中：那条已合并 PR 的标题本体里真有这个号", () => {
    const f = io([
      [
        {
          number: 2182,
          is_merged: true,
          title: "fix(ci): 四条判据 (#2179) (#2182)",
        },
        { number: 2170, is_merged: false, title: "没合的 PR (#2199)" },
      ],
    ]);
    const r = findMergedPullProofs({
      run: f.run,
      slug: "o/r",
      numbers: [2179],
    });
    expect(r.ran).toBe(true);
    expect(r.scanned).toBe(1);
    expect(r.proofs.get(2179)).toEqual({
      prNumber: 2182,
      title: "fix(ci): 四条判据 (#2179)",
    });
  });

  it("负控制：PR 自己的号不能被当成单子号", () => {
    const f = io([[{ number: 2179, is_merged: true, title: "chore(x): 没有单子 (#2179)" }]]);
    expect(findMergedPullProofs({ run: f.run, slug: "o/r", numbers: [2179] }).proofs.size).toBe(0);
  });

  it("命中：标题本体是全角括号认领也算（ISSUE #3337 的 --close-issue <n> 补关通道）", () => {
    const f = io([
      [
        {
          number: 3335,
          is_merged: true,
          title: "fix(gates): aborted 话术按成因分三态，runPnpmSync 带出 signal（#3332） (#3335)",
        },
      ],
    ]);
    const r = findMergedPullProofs({ run: f.run, slug: "o/r", numbers: [3332] });
    expect(r.ran).toBe(true);
    // 剥掉平台拼的半角 PR 尾数后，标题本体的全角认领（#3332）被认出。
    expect(r.proofs.get(3332)).toEqual({
      prNumber: 3335,
      title: "fix(gates): aborted 话术按成因分三态，runPnpmSync 带出 signal（#3332）",
    });
  });

  it("负控制：没合并的那条即便标题里有号也不算证明", () => {
    const f = io([[{ number: 2170, is_merged: false, title: "fix(a): 一格 (#2179)" }]]);
    expect(findMergedPullProofs({ run: f.run, slug: "o/r", numbers: [2179] }).proofs.size).toBe(0);
  });

  it("负控制：标题里**裸写**那个号不算落地证明（认领形态才算，ISSUE #2646）", () => {
    /* 「那条 PR 顺手修了 #2179 的邻居」是描述，不是「它把 #2179 做完了」的声明。
     * 这一格与 `decideCloseIssue` 那条同源，但它是**另一条通道**（按标题反查证明），
     * 只钉住关单那一刀会留下这条：推定来源还在，只是没人用它关过。 */
    const f = io([[{ number: 2184, is_merged: true, title: "fix(ci): 顺带修 #2179 的邻居" }]]);
    const r = findMergedPullProofs({
      run: f.run,
      slug: "o/r",
      numbers: [2179],
    });
    expect(r.proofs.has(2179)).toBe(false);
    /* 扫过与否是另一件事：这一条**跑到过**平台、也数到了那条已合并 PR，
     * 只是它不构成证明（「没证明」与「没查」在两处出口里各说各的话）。 */
    expect(r.ran).toBe(true);
    expect(r.scanned).toBe(1);
  });

  it("cnb 取不到 ⇒ ran=false（不构成结论），且不往下翻页", () => {
    const f = io([[]], { fail: true });
    const r = findMergedPullProofs({
      run: f.run,
      slug: "o/r",
      numbers: [2179],
    });
    expect(r.ran).toBe(false);
    expect(f.calls.length).toBe(1);
  });
});

/**
 * 只装碎片的临时根 —— `ticketReading` 判的是「文件名里的号 + 首行段落」，
 * 两份都得上盘。落点用 `os.tmpdir()` 的真实 Windows 路径，不写 `/tmp`：那串在
 * MSYS 下能解析、到了 Windows 侧进程里是另一个地方，读不到文件会被当成「没有段落」。
 */
function fragRoot(files: Record<string, string>) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ship-ticket-"));
  const dir = path.join(root, "changelog.d");
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), text);
  }
  return root;
}

describe("cleanBranch：删的是 ref，判的还是回读 —— 两边各问一次事实", () => {
  type CleanBranchFakeResult = {
    error: string | null;
    status: number;
    stderr: string;
    stdout: string;
  };

  /**
   * git 的替身。形状按真实输出给：`ls-remote` 命中是一行 `<sha>\trefs/heads/<名>`、
   * 没命中是**空串退 0**（这正是这一格的判点：空与失败不是一件事）。
   */
  function gitIo(
    opts: {
      branchStatus?: number;
      /** `git branch -D` 的 stderr 原文（ISSUE #3617：拒删时 git 把占用路径写在这一侧）。 */
      branchStderr?: string;
      localStillThere?: boolean;
      lsRemoteFails?: boolean;
      pushStatus?: number;
      remoteStillThere?: boolean;
      /** `git rev-parse --show-toplevel` 的应答（当前检出根）。 */
      toplevel?: string;
    } = {},
  ) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const ok = (stdout = "", status = 0): CleanBranchFakeResult => ({
      status,
      stdout,
      stderr: "",
      error: null,
    });
    const run = (_cmd: string, args: Array<string>): CleanBranchFakeResult => {
      calls.push(args.join(" "));
      const key = args.join(" ");
      if (key.startsWith("rev-parse --short")) {
        return ok("dead123");
      }
      if (key.startsWith("rev-parse --show-toplevel")) {
        return ok(opts.toplevel ?? "");
      }
      if (key.startsWith("push cnb --delete")) {
        return ok("", opts.pushStatus ?? 0);
      }
      if (key.startsWith("ls-remote --heads")) {
        if (opts.lsRemoteFails === true) {
          return ok("", 128);
        }
        return ok(opts.remoteStillThere === true ? "abc123\trefs/heads/feat/x" : "", 0);
      }
      if (key.startsWith("branch -D")) {
        return {
          status: opts.branchStatus ?? 0,
          stdout: "",
          stderr: opts.branchStderr ?? "",
          error: null,
        };
      }
      if (key.startsWith("show-ref --verify")) {
        return ok("", opts.localStillThere === true ? 0 : 1);
      }
      return ok("");
    };
    return { run, calls, log };
  }

  const base = { remote: "cnb", branch: "feat/x", landedVerified: true };

  it("两边都回读到「没有了」才算清理完成，并把恢复线那行 sha 打出来", () => {
    const f = gitIo();
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      ...base,
      cleanBranch: true,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.log.join("\n")).toContain("git branch feat/x dead123");
    expect(f.calls).toEqual([
      "rev-parse --short feat/x",
      "push cnb --delete feat/x",
      "ls-remote --heads cnb feat/x",
      "branch -D feat/x",
      "show-ref --verify --quiet refs/heads/feat/x",
    ]);
  });

  it("负控制①：push 退 0 但远端回读仍然有 ⇒ 红（回执不算结论）", () => {
    const f = gitIo({ remoteStillThere: true });
    expect(
      cleanupBranch({
        run: f.run,
        log: (l) => f.log.push(l),
        ...base,
        cleanBranch: true,
      }),
    ).toBe(CODE.RED);
  });

  it("负控制②：远端回读**没跑起来** ⇒ 2，不判「已删」也不判「还在」", () => {
    const f = gitIo({ lsRemoteFails: true });
    expect(
      cleanupBranch({
        run: f.run,
        log: (l) => f.log.push(l),
        ...base,
        cleanBranch: true,
      }),
    ).toBe(CODE.NOT_RUN);
  });

  it("负控制③：本地 show-ref 仍查得到 ⇒ 红，不记「已清理」", () => {
    const f = gitIo({ localStillThere: true });
    expect(
      cleanupBranch({
        run: f.run,
        log: (l) => f.log.push(l),
        ...base,
        cleanBranch: true,
      }),
    ).toBe(CODE.RED);
  });

  it("没有验真的合并 ⇒ 一次伸手都不伸（`-D` 那一步是删唯一的对象）", () => {
    const f = gitIo();
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      remote: "cnb",
      branch: "feat/x",
      landedVerified: false,
      cleanBranch: true,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls).toEqual([]);
  });

  it("没要求 ⇒ 这一格根本不存在（不落码、不打字、不伸手）", () => {
    const f = gitIo();
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      ...base,
      cleanBranch: false,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls).toEqual([]);
    expect(f.log).toEqual([]);
  });

  it("远端名取不到 ⇒ 2，且不去删本地那一半冒充「清理完成」", () => {
    const f = gitIo();
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      remote: null,
      branch: "feat/x",
      landedVerified: true,
      cleanBranch: true,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls.filter((c) => c.startsWith("branch -D"))).toEqual([]);
  });

  it("本地删被别的 worktree 占用拒掉 ⇒ 仍红，但带出占用路径与切走出口（ISSUE #3617）", () => {
    const f = gitIo({
      branchStatus: 1,
      branchStderr: "error: cannot delete branch 'feat/x' used by worktree at 'C:/ws/sunny-canyon'",
      localStillThere: true,
      toplevel: "C:/ws/branch3",
    });
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      ...base,
      cleanBranch: true,
    });
    expect(code).toBe(CODE.RED);
    const all = f.log.join("\n");
    expect(all).toContain("原因与出口");
    expect(all).toContain("别的 worktree 检出占用");
    expect(all).toContain("C:/ws/sunny-canyon");
    expect(all).toContain("git branch -D feat/x");
  });

  it("被当前检出占用 ⇒ 出口是先 detach 到恢复线那一笔再删（ISSUE #3617）", () => {
    const f = gitIo({
      branchStatus: 1,
      branchStderr: "error: cannot delete branch 'feat/x' used by worktree at 'C:/ws/branch3'",
      localStillThere: true,
      toplevel: "C:/ws/branch3",
    });
    const code = cleanupBranch({
      run: f.run,
      log: (l) => f.log.push(l),
      ...base,
      cleanBranch: true,
    });
    expect(code).toBe(CODE.RED);
    const all = f.log.join("\n");
    expect(all).toContain("当前检出");
    expect(all).toContain("git checkout --detach dead123");
  });
});

describe("classifyBranchDeleteRefusal：git branch -D 拒删的现场归因（ISSUE #3617）", () => {
  it("别的 worktree 占用：从 stderr 原话里分出占用路径", () => {
    const r = classifyBranchDeleteRefusal(
      "error: cannot delete branch 'feat/x' used by worktree at 'C:/ws/sunny-canyon'",
      "C:/ws/branch3",
    );
    expect(r.kind).toBe("other-worktree");
    expect(r.path).toBe("C:/ws/sunny-canyon");
  });

  it("当前检出占用：路径与 show-toplevel 同形 ⇒ current-worktree（Windows 盘符路径大小写不敏感）", () => {
    const r = classifyBranchDeleteRefusal(
      "error: cannot delete branch 'feat/x' checked out at 'G:/Ws/Branch3'",
      "G:/ws/branch3",
    );
    expect(r.kind).toBe("current-worktree");
    expect(r.path).toBe("G:/Ws/Branch3");
  });

  it("认不出的形状 ⇒ other 且 path 为空（不猜）；不给当前根时占用路径只报 other-worktree", () => {
    expect(classifyBranchDeleteRefusal("error: some other reason", "G:/ws")).toEqual({
      kind: "other",
      path: null,
    });
    expect(classifyBranchDeleteRefusal("error: x used by worktree at 'C:/a'")).toEqual({
      kind: "other-worktree",
      path: "C:/a",
    });
  });
});

describe("ticketReading：这次变更挂在哪张单子上（读数，不是闸）", () => {
  it("带号的碎片被列出来（`<号>-` 与 `#<号>-` 两种形态都认，与形态门禁同一条正则）", () => {
    const root = fragRoot({
      "2127-a.md": "## Fixed\n\n- 条目\n",
      "#408-b.md": "## Changed\n\n- 条目\n",
    });
    try {
      const r = ticketReading({
        root,
        fragments: ["changelog.d/2127-a.md", "changelog.d/#408-b.md"],
      });
      expect(r.numbers).toEqual([2127, 408]);
      expect(r.anonymous).toEqual([]);
      expect(r.lines[0]).toContain("#2127 #408");
      expect(r.lines.join("\n")).not.toContain("先立案");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("`## Fixed` 而号是 0 ⇒ 点名「先立案」，并给建单出口（本脚本不替人按下去）", () => {
    const root = fragRoot({ "0-a14-kernel.md": "## Fixed\n\n- 条目\n" });
    try {
      const r = ticketReading({
        root,
        fragments: ["changelog.d/0-a14-kernel.md"],
      });
      expect(r.anonymousFixed).toEqual(["0-a14-kernel.md"]);
      const all = r.lines.join("\n");
      expect(all).toContain("0-a14-kernel.md");
      expect(all).toContain("先立案");
      // 命令只有一份实现（在 `issueAuthoring` 那两行里）⇒ 这一格只指路，不抄第二份。
      expect(all).toContain("建单的出口在下面那两行");
      expect(all).not.toContain("cnb issues create-issue");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("负控制①：段落不是 Fixed 的无号碎片**不报违规** —— §13.10.8 第 2 条那条 `0-` 出口照旧可用", () => {
    const root = fragRoot({ "0-ship-driver.md": "## Added\n\n- 条目\n" });
    try {
      const r = ticketReading({
        root,
        fragments: ["changelog.d/0-ship-driver.md"],
      });
      expect(r.anonymous).toEqual(["0-ship-driver.md"]);
      expect(r.anonymousFixed).toEqual([]);
      expect(r.lines.join("\n")).not.toContain("先立案");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("负控制②：首行读不到 ⇒ 不判段落，**不凭空指控**人没立案", () => {
    const root = fragRoot({});
    try {
      const r = ticketReading({
        root,
        fragments: ["changelog.d/0-not-on-disk.md"],
      });
      expect(r.anonymous).toEqual(["0-not-on-disk.md"]);
      expect(r.anonymousFixed).toEqual([]);
      expect(r.lines.join("\n")).not.toContain("先立案");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("号去重按出现顺序、非 `<号>-` 形态的文件不参与（README.md 没有号这一格可判）", () => {
    const root = fragRoot({
      "2070-a.md": "## Fixed\n\n- 条目\n",
      "2070-b.md": "## Added\n\n- 条目\n",
      "0-c.md": "## Fixed\n\n- 条目\n",
      "0-d.md": "## Added\n\n- 条目\n",
      "README.md": "# changelog.d —— CHANGELOG 碎片目录\n",
    });
    try {
      const r = ticketReading({
        root,
        fragments: [
          "changelog.d/2070-a.md",
          "changelog.d/2070-b.md",
          "changelog.d/0-c.md",
          "changelog.d/0-d.md",
          "changelog.d/README.md",
        ],
      });
      expect(r.numbers).toEqual([2070]);
      expect(r.anonymous).toEqual(["0-c.md", "0-d.md"]);
      expect(r.anonymousFixed).toEqual(["0-c.md"]);
      // 两份无号里只有一份是 Fixed：另一份要在话术上被明确排除，不然读者会以为全部碎片都违规。
      expect(r.lines.join("\n")).toContain("另 1 份无号碎片的段落不是");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("issueAuthoring：单子的两格身份（提单人 / 优先级）—— 是读数，不参与判决", () => {
  it("配了留痕 ⇒ 念出 `提单人:<短名>` 标签，优先级指回平台原生 --priority（本脚本不代填）", () => {
    const all = issueAuthoring({
      handle: "yuedu-win",
      platform: "linux",
      showExits: true,
    }).lines.join("\n");
    expect(all).toContain("提单人=yuedu-win");
    expect(all).toContain("标签 提单人:yuedu-win");
    expect(all).toContain("读数，不改退码");
    // 实测 `create-issue --labels` 不落地（回读是空）⇒ 出口必须是两条，而不是一条说了不算。
    expect(all).toContain("cnb issues create-issue");
    expect(all).toContain("--priority <P0|P1|P2|P3>");
    expect(all).toContain("cnb issues post-issue-labels");
    expect(all).toContain("--labels 提单人:yuedu-win");
    // 前缀是角色（谁提的），不是仓库名 —— 换仓库由 --repo 区分。
    expect(all).not.toContain("dev:");
  });

  it("Windows 且没配 ⇒ 点名要配，并给 `.env` 里那个键名与占位标签", () => {
    const r = issueAuthoring({
      handle: null,
      platform: "win32",
      root: "/checkout/one",
      showExits: true,
    });
    expect(r.required).toBe(true);
    const all = r.lines.join("\n");
    expect(all).toContain("Windows 开发者");
    expect(all).toContain("COMFYAPP_DEV_HANDLE");
    expect(all).toContain("--labels 提单人:<名称>");
    // 一台机器上多份并行检出时，「去 .env 里加一行」指不出是哪一份（#2186 的现场），
    // 而整行缺失时下一动作是那一条命令 —— 两句都要把人带到能动的地方。
    expect(all).toContain("checkout");
    expect(all).toContain("env:init");
  });

  it("负控制：非 Windows 且调用方给了空值 ⇒ 不点名要求，但把取值链与出口都念出来", () => {
    /* `handle: null` 现在只可能来自装配层显式传空 —— 取值链保证给得出名字。
     * 这一格钉的是「不点名要求配」（本轮只管 Windows）+「照旧指得出能动的地方」。 */
    const r = issueAuthoring({ handle: null, platform: "linux" });
    expect(r.required).toBe(false);
    const all = r.lines.join("\n");
    expect(all).toContain("dev-handle.mjs");
    expect(all).toContain("COMFYAPP_DEV_HANDLE");
    expect(all).not.toContain("Windows 开发者按规范在");
  });

  it("两格都在场、又不缺单 ⇒ 只念身份那一行（出口每次都刷屏就没人看了）", () => {
    const r = issueAuthoring({
      handle: "yuedu-win",
      platform: "win32",
      showExits: false,
    });
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toContain("提单人=yuedu-win");
  });

  it("出口只教「怎么按对」，不出现任何跳过形态", () => {
    const all = issueAuthoring({
      handle: null,
      platform: "win32",
      showExits: true,
    }).lines.join("\n");
    expect(all).not.toContain("--no-verify");
    expect(all).not.toContain("--allow");
  });
});

describe("issueItemShapes：一张单子正文里的条目形态（#2251 —— 是读数，不是「剩余条数」）", () => {
  it("真实那张单的形态：`###` + 序号在场，而复选框一条都没有", () => {
    /* 立案现场：标题列了 7 条待办的那张单，正文用的是小节与序号，不是 checkbox。
     * 这一格钉的就是「只按 `- [ ]` 数会把 7 条读成 0 条」那一族误读。 */
    const body = [
      "## 读数",
      "### 第 1 条：红的那格",
      "### 第 2 条：警告那三格",
      "1. 待确认 A",
      "2) 待确认 B",
      "- 项目符不算条目形态（它太常见）",
    ].join("\n");
    const s = issueItemShapes(body);
    expect(s.headings).toBe(2);
    expect(s.ordered).toBe(2);
    expect(s.unchecked).toBe(0);
    expect(s.checked).toBe(0);
    expect(s.total).toBe(4);
  });

  it("复选框分未勾 / 已勾两档，缩进的也数得到", () => {
    const s = issueItemShapes("- [ ] 甲\n  - [ ] 乙\n- [x] 丙\n* [X] 丁\n");
    expect(s.unchecked).toBe(2);
    expect(s.checked).toBe(2);
  });

  it("`###` 后面没内容不算小节；空正文与非字符串输入都归零而不是抛", () => {
    expect(issueItemShapes("###   \n### 有内容\n").headings).toBe(1);
    expect(issueItemShapes("").total).toBe(0);
    /* 故意喂非串（undefined / null）——判的就是「非字符串输入归零而不是抛」。
       类型层不让直说，就地豁免这一格（B5 清账：文件级豁免收到行级）。 */
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
    expect(issueItemShapes(undefined as never).total).toBe(0);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
    expect(issueItemShapes(null as never).total).toBe(0);
  });

  it("编号紧贴汉字（`1未给…`）也算序号条目；日期 / 规格行不误计（#4564）", () => {
    const body = [
      "1未给工作流配置模式时，按默认模式跑",
      "2. 工作流有默认尺寸时，按默认尺寸跑",
      "2026-11-23 修的",
      "16GB 内存",
    ].join("\n");
    const s = issueItemShapes(body);
    expect(s.ordered).toBe(2);
    expect(s.total).toBe(2);
  });
});

describe("withCommentHeader：开头署名有且只有一行（ISSUE #2268）", () => {
  it("没有 ⇒ 补本检出那一行；已有 ⇒ 原样保留，不再前插", () => {
    expect(withCommentHeader("## 症状\n\nCI 红了\n", "yuedu-win")).toBe(
      "**[评论人：yuedu-win]**\n\n## 症状\n\nCI 红了\n",
    );
    const once = "**[评论人：yuedu-win]**\n\n## 症状\n\n正文\n";
    expect(withCommentHeader(once, "yuedu-win")).toBe(once);
  });

  it("重复的两行收成一行（#2258 的现场）", () => {
    const dup = "**[评论人：b-win]**\n**[评论人：b-win]**\n\n## 症状\n\n正文\n";
    const got = withCommentHeader(dup, "yuedu-win");
    expect(got.startsWith("**[评论人：b-win]**\n\n## 症状")).toBe(true);
    expect(got.match(/\*\*\[评论人：/g) ?? []).toHaveLength(1);
  });

  it("不改写人名：开头那行是谁写的就留谁，工具只管「有且只有一行」", () => {
    const got = withCommentHeader("**[评论人：b-win]**\n\n## 症状\n", "yuedu-win");
    expect(got).toContain("b-win");
    expect(got).not.toContain("yuedu-win");
  });

  it("前导空行与正文中间的同形文字都不误伤", () => {
    expect(
      withCommentHeader("\n\n  \n## 症状\n", "h").startsWith("**[评论人：h]**\n\n## 症状"),
    ).toBe(true);
    /* 中间那行是正文内容（比如文档里在讲这个格式），不算署名、不许被吃掉。 */
    const mid = "## 说明\n\n**[评论人：x]** 这一行的形状是……\n\n结尾\n";
    const got = withCommentHeader(mid, "h");
    expect(got.startsWith("**[评论人：h]**\n\n## 说明")).toBe(true);
    expect(got).toContain("**[评论人：x]** 这一行的形状是");
  });

  it("幂等：跑第二遍与第一遍逐字节相同", () => {
    const once = withCommentHeader("**[评论人：a]**\n**[评论人：a]**\n正文\n", "b");
    expect(withCommentHeader(once, "b")).toBe(once);
  });
});

describe("readDevHandle：进程环境优先，回落本检出 .env，读不到就是「没配」", () => {
  /** 造一份只有 `.env` 的临时检出根。 */
  function envRoot(text: string) {
    const root = mkdtempSync(path.join(os.tmpdir(), "ship-handle-"));
    fs.writeFileSync(path.join(root, ".env"), text);
    return root;
  }

  it("进程环境里给了就用它（首尾空白吃掉）", () => {
    const root = envRoot('COMFYAPP_DEV_HANDLE="from-file"');
    try {
      expect(
        readDevHandle({
          root,
          env: { COMFYAPP_DEV_HANDLE: "  from-env  " },
        }),
      ).toBe("from-env");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("回落到 `.env`：与 `COMFYAPP_PORT` 同一份最小解析（引号、行尾注释都算对）", () => {
    const root = envRoot('COMFYAPP_DEV_HANDLE="yuedu-win" # 提单留痕\n');
    try {
      expect(readDevHandle({ root, env: {} })).toBe("yuedu-win");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("负控制：`.env.example` 那种**注释掉**的形态不算填了 ⇒ 走取值链，不念成空短名", () => {
    const root = envRoot('# COMFYAPP_DEV_HANDLE="yuedu-win"\n');
    try {
      const r = readDevHandleWithSource({ root, env: {} });
      expect(r.name.trim()).not.toBe("");
      expect(r.explicit).toBe(false);
      expect(r.source).not.toBe(".env");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("没有 `.env`（CI / 干净检出）⇒ 取值链给一个名字，而不是抛错也不是空串", () => {
    const r = readDevHandleWithSource({
      root: path.join(os.tmpdir(), "comfy-no-such-checkout"),
      env: {},
    });
    expect(r.name.trim()).not.toBe("");
    expect(r.explicit).toBe(false);
  });
});

describe("角色标签与署名：提单人 / 处理人 / 参与人 —— 只有一份生成处（ISSUE #2204 / #2213 / #2215）", () => {
  it("同一份短名派生三枚标签：issue 侧 `提单人:`、PR / 领取侧 `处理人:`、只增不删的 `参与人:`", () => {
    expect(authorLabel("yuedu-win")).toBe("提单人:yuedu-win");
    expect(handlerLabel("yuedu-win")).toBe("处理人:yuedu-win");
    expect(participantLabel("yuedu-win")).toBe("参与人:yuedu-win");
    expect(commentHeader("yuedu-win")).toBe("**[评论人：yuedu-win]**");
    // 首尾空白吃掉 —— 与 `readDevHandle` 同一条口径。
    expect(authorLabel("  yuedu-win  ")).toBe("提单人:yuedu-win");
    expect(handlerLabel("  yuedu-win  ")).toBe("处理人:yuedu-win");
    expect(participantLabel("  yuedu-win  ")).toBe("参与人:yuedu-win");
  });

  it("未配 / 空白 ⇒ 标签 null、署名如实写「未配」，不编一个名字", () => {
    for (const v of [null, undefined, "", "   "]) {
      expect(authorLabel(v)).toBeNull();
      expect(handlerLabel(v)).toBeNull();
      expect(participantLabel(v)).toBeNull();
      expect(commentHeader(v)).toBe("**[评论人：未配]**");
    }
  });

  it("--whoami 出口：三枚标签、三条规则与可粘贴命令都在", () => {
    const all = whoamiLines({
      handle: "yuedu-win",
      root: "/checkout/one",
      slug: "moon-read/comfy-app-t3",
    }).join("\n");
    expect(all).toContain("提单人:yuedu-win");
    expect(all).toContain("处理人:yuedu-win");
    expect(all).toContain("参与人:yuedu-win");
    expect(all).toContain("正文最前面带一行粗体署名 `**[评论人：yuedu-win]**`");
    expect(all).toContain("提单 / PR 正文与领取 / 结束评论同一格式");
    expect(all).toContain(
      "cnb pulls post-pull-labels --repo moon-read/comfy-app-t3 --number <PR号> --labels 处理人:yuedu-win -v",
    );
    // 回读那一行不是可选提示：回执不算结论，看得见名字才算打上了。
    expect(all).toContain("cnb pulls list-pull-labels");
    expect(all).toContain("回读里看得见那个名字才算打上了");
    // 领取 / 结束 / 列表的入口也要在这里列出来（手工通道的自查出口）。
    expect(all).toContain("pnpm ship --claim <号>");
    expect(all).toContain("pnpm ship --release <号>");
    expect(all).toContain("pnpm ship --claims");
  });

  it("没配 ⇒ 点到这一份检出的 .env 与 env:init，而不是只说「未配」", () => {
    const all = whoamiLines({ handle: null, root: "/checkout/one" }).join("\n");
    expect(all).toContain("未配");
    expect(all).toContain(path.join("/checkout/one", ".env"));
    expect(all).toContain("pnpm env:init");
    expect(all).toContain("**[评论人：未配]**");
    // 仓库取不到时占位，而不是把 `undefined` 拼进一条能粘贴的命令。
    expect(all).toContain("--repo <组织>/<仓库>");
  });
});

describe("ship-claim：领取 / 结束释放 / 我的领取列表（ISSUE #2213）", () => {
  /**
   * 有状态的假平台：标签、评论、状态都能被写动作改到，**回读读的是改过之后的事实**。
   * 这一点是本组的要害 —— 若回读始终返回夹具的初值，「写后独立回读」那几格用假执行者
   * 就永远测不出来（回执与事实永远一致）。
   */
  function issueIo(
    opts: {
      commentListFails?: boolean;
      /** 这个号属于 PR：单子评论路由回 404，评论落在 PR 评论区（ISSUE #6360）。 */
      commentOnPull?: boolean;
      /** 平台落下来的正文被别人改过（回读只剩「形似」，用于负控制）。 */
      commentRewrite?: (text: string) => string;
      comments?: Array<string>;
      getIssueFails?: boolean;
      labels?: Array<string>;
      listFails?: boolean;
      listRows?: Array<{ number: number; priority: string; title: string }>;
      pages?: Array<Array<{ number: number; priority: string; title: string }>>;
      postCommentFails?: boolean;
      /** PR 评论路由也 404（两处都不认这个号）。 */
      pullPostFails?: boolean;
      state?: string;
      /** 平台落评论时把末尾那个换行收掉（实测口径，ISSUE #2719 的 ⑤）。 */
      stripCommentTail?: boolean;
      writeExtraHandler?: string | null;
    } = {},
  ) {
    let state = opts.state ?? "open";
    let labels = [...(opts.labels ?? [])];
    const comments = [...(opts.comments ?? [])];
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const json = (data: unknown) =>
      JSON.stringify({ status: 200, contentType: "application/json", data });
    const arg = (args: Array<string>, name: string) => {
      const i = args.indexOf(name);
      return i === -1 ? "" : String(args[i + 1] ?? "");
    };
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      calls.push(args.join(" "));
      if (args[0] === "issues" && args[1] === "update-issue") {
        state = "closed";
        return {
          status: 0,
          stdout: json({ number: 2187, state }),
          stderr: "",
          error: null,
        };
      }
      if (args[0] === "issues" && args[1] === "get-issue") {
        if (opts.getIssueFails === true) {
          return { status: 0, stdout: "boom", stderr: "", error: null };
        }
        return {
          status: 0,
          stdout: json({
            number: "2187",
            state,
            title: "领一张单试试",
            priority: "P1",
            labels: labels.map((name) => ({ name })),
          }),
          stderr: "",
          error: null,
        };
      }
      if (args[0] === "issues" && args[1] === "post-issue-labels") {
        const name = arg(args, "--labels");
        if (name) {
          labels.push(name);
        }
        // 竞态夹具：另一个会话在我之后也把它的处理人标签打了上来。
        if (opts.writeExtraHandler !== undefined && opts.writeExtraHandler !== "") {
          labels.push(`处理人:${opts.writeExtraHandler}`);
        }
        return { status: 0, stdout: json({}), stderr: "", error: null };
      }
      if (args[0] === "issues" && args[1] === "delete-issue-label") {
        const name = arg(args, "--name");
        labels = labels.filter((x) => x !== name);
        return { status: 0, stdout: json({}), stderr: "", error: null };
      }
      if (args[0] === "issues" && args[1] === "post-issue-comment") {
        if (opts.postCommentFails === true) {
          return { status: 0, stdout: "boom", stderr: "", error: null };
        }
        /* 号在 PR 命名空间时，平台回 404 信封而进程仍退 0（ISSUE #6360 的现场形态）。 */
        if (opts.commentOnPull === true) {
          return {
            status: 0,
            stdout: JSON.stringify({
              status: 404,
              data: { errcode: 404, errmsg: "not found" },
            }),
            stderr: "",
            error: null,
          };
        }
        const text = fs.readFileSync(arg(args, "--body-file"), "utf8");
        const stored = opts.stripCommentTail === true ? text.replace(/\r?\n$/, "") : text;
        comments.unshift(opts.commentRewrite ? opts.commentRewrite(stored) : stored);
        return { status: 0, stdout: json({}), stderr: "", error: null };
      }
      if (args[0] === "pulls" && args[1] === "post-pull-comment") {
        if (opts.pullPostFails === true) {
          return {
            status: 0,
            stdout: JSON.stringify({
              status: 404,
              data: { errcode: 404, errmsg: "not found" },
            }),
            stderr: "",
            error: null,
          };
        }
        const text = fs.readFileSync(arg(args, "--body-file"), "utf8");
        const stored = opts.stripCommentTail === true ? text.replace(/\r?\n$/, "") : text;
        comments.unshift(opts.commentRewrite ? opts.commentRewrite(stored) : stored);
        return { status: 0, stdout: json({}), stderr: "", error: null };
      }
      if (args[0] === "pulls" && args[1] === "list-pull-comments") {
        /* PR 侧没有 `--sort`（ISSUE #3279）；顺序由夹具的「新到旧」保证。 */
        if (opts.commentListFails === true) {
          return { status: 0, stdout: "boom", stderr: "", error: null };
        }
        return {
          status: 0,
          stdout: json(comments.map((body) => ({ body }))),
          stderr: "",
          error: null,
        };
      }
      if (args[0] === "issues" && args[1] === "list-issue-comments") {
        if (opts.commentListFails === true) {
          return { status: 0, stdout: "boom", stderr: "", error: null };
        }
        return {
          status: 0,
          stdout: json(comments.map((body) => ({ body }))),
          stderr: "",
          error: null,
        };
      }
      if (args[0] === "issues" && args[1] === "list-issues") {
        if (opts.listFails === true) {
          return { status: 0, stdout: "boom", stderr: "", error: null };
        }
        const page = Number(arg(args, "--page") || "1");
        const rows = opts.pages ? (opts.pages[page - 1] ?? []) : (opts.listRows ?? []);
        return {
          status: 0,
          stdout: json(rows),
          stderr: "",
          error: null,
        };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    return {
      run,
      calls,
      log,
      labels: () => labels,
      comments: () => comments,
    };
  }

  /** 评论正文要落盘（`--body-file` 那条路），用完清掉。 */
  function scratch() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ship-claim-test-"));
    let n = 0;
    return {
      mkTmp: (_name: string, text: string) => {
        const p = path.join(dir, `f-${n++}.tmp`);
        fs.writeFileSync(p, text, "utf8");
        return p;
      },
      cleanup: () => {
        rmSync(dir, { recursive: true, force: true });
      },
    };
  }

  const slug = "moon-read/comfy-app-t3";
  const handle = "yuedu-win";
  const opts = (argv: Array<string>) => parseArgs(argv);

  it("评论文案：第一行是粗体署名，正文那句人话在下面 —— 领取 / 结束各一条", () => {
    /* 尾部那个换行来自 `withCommentHeader` 的统一收口（正文类文字以换行结尾）；
     * 状态判据走 `handleCommentState` 的 `includes`，不依赖尾部形状。 */
    expect(claimComment(handle)).toBe(
      `**[评论人：${handle}]**\n\n开发者 ${handle} 已接单，正在开发中。\n`,
    );
    expect(releaseComment(handle)).toBe(`**[评论人：${handle}]**\n\n开发者 ${handle} 开发结束。\n`);
  });

  it("handleCommentState 认的是**最新一条**自己的状态评论（领取→结束→再领取）", () => {
    const claim = claimComment(handle);
    const release = releaseComment(handle);
    expect(handleCommentState([], handle)).toBeNull();
    expect(handleCommentState([claim], handle)).toBe("claim");
    // 列表是「新到旧」：第一条命中的才是这一轮的状态。
    expect(handleCommentState([release, claim], handle)).toBe("release");
    expect(handleCommentState([claim, release], handle)).toBe("claim");
    // 别人的状态评论不影响我的判读。
    expect(handleCommentState([claimComment("someone-else")], handle)).toBeNull();
    // 旧格式（末尾 `处理人:`）的评论仍认得出动作 —— 换格式不能把历史评论读丢。
    expect(handleCommentState([`开发者 ${handle} 开发结束。\n\n处理人:${handle}`], handle)).toBe(
      "release",
    );
  });

  it("decideClaim：未配 ⇒ 2；非 open ⇒ 1；别人名下 ⇒ 1 且说明「仍可评论」", () => {
    expect(decideClaim({ number: 7, state: "open", labels: [], handle: null }).code).toBe(
      CODE.NOT_RUN,
    );
    expect(decideClaim({ number: 7, state: "closed", labels: [], handle }).code).toBe(CODE.RED);
    const taken = decideClaim({
      number: 7,
      state: "open",
      labels: [{ name: "处理人:someone-else" }],
      handle,
    });
    expect(taken.act).toBe(false);
    expect(taken.code).toBe(CODE.RED);
    expect(taken.reason).toContain("仍然可以在单子上评论");
  });

  it("decideClaim：我是唯一处理人 ⇒ 幂等；我和别人同时挂着 ⇒ 冲突（不替谁撤标签）", () => {
    const mine = decideClaim({
      number: 7,
      state: "open",
      labels: [{ name: `处理人:${handle}` }],
      handle,
    });
    expect(mine).toMatchObject({ act: true, already: true, others: [] });
    const conflict = decideClaim({
      number: 7,
      state: "open",
      labels: [{ name: `处理人:${handle}` }, { name: "处理人:someone-else" }],
      handle,
    });
    expect(conflict.act).toBe(false);
    expect(conflict.code).toBe(CODE.RED);
    expect(conflict.others).toEqual(["someone-else"]);
    expect(conflict.reason).toContain("人裁定");
  });

  it("decideRelease：不是我且开着 ⇒ 1；不是我且已关 ⇒ 0 无需动作；是我 ⇒ act", () => {
    expect(decideRelease({ number: 7, state: "open", labels: [], handle }).code).toBe(CODE.RED);
    const closed = decideRelease({
      number: 7,
      state: "closed",
      labels: [],
      handle,
    });
    expect(closed.act).toBe(false);
    expect(closed.code).toBe(CODE.GREEN);
    expect(
      decideRelease({
        number: 7,
        state: "open",
        labels: [{ name: `处理人:${handle}` }],
        handle,
      }).act,
    ).toBe(true);
  });

  it("--claim：先打标签、再评论，两件都独立回读", () => {
    const f = issueIo();
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      const put = f.calls.findIndex((c) => c.includes("post-issue-labels"));
      const said = f.calls.findIndex((c) => c.includes("post-issue-comment"));
      expect(put).toBeGreaterThan(-1);
      // 标签先落地（别人刷新时立刻看得见），评论晚一步。
      expect(put).toBeLessThan(said);
      // 两处写动作之后各问了一次平台（不是拿回执当结论）。
      expect(f.calls.slice(put + 1).some((c) => c.startsWith("issues get-issue"))).toBe(true);
      expect(f.calls.slice(said + 1).some((c) => c.startsWith("issues list-issue-comments"))).toBe(
        true,
      );
      expect(f.labels()).toContain(`处理人:${handle}`);
      expect(f.labels()).toContain(`参与人:${handle}`);
      expect(f.comments()[0]).toContain("已接单");
      expect(f.comments()[0]?.startsWith(`${commentHeader(handle)}\n\n`)).toBe(true);
    } finally {
      s.cleanup();
    }
  });

  it("--claim：别人已领取 ⇒ 红，且一次写动作都不发", () => {
    const f = issueIo({ labels: ["处理人:someone-else"] });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.RED);
      expect(
        f.calls.some(
          (c) =>
            c.includes("post-issue-labels") ||
            c.includes("post-issue-comment") ||
            c.includes("delete-issue-label"),
        ),
      ).toBe(false);
      expect(f.log.join("\n")).toContain("仍然可以在单子上评论");
    } finally {
      s.cleanup();
    }
  });

  it("--claim：单子已关闭 ⇒ 红（不是「已经领好了」）", () => {
    const f = issueIo({ state: "closed" });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.RED);
      expect(f.calls.some((c) => c.includes("post-issue-labels"))).toBe(false);
    } finally {
      s.cleanup();
    }
  });

  it("--claim：未配留痕 ⇒ 2，且一次 cnb 都不碰（连读都不读）", () => {
    const f = issueIo();
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle: null,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.calls).toEqual([]);
      // 空短名只可能来自装配层显式传空 ⇒ 话术点的是取值链，而不是「去配那个键」。
      expect(f.log.join("\n")).toContain("dev-handle.mjs");
    } finally {
      s.cleanup();
    }
  });

  it("--claim：写后回读里冒出第二个处理人 ⇒ 红（标签不是锁，冲突要人裁定）", () => {
    const f = issueIo({ writeExtraHandler: "someone-else" });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.RED);
      expect(f.log.join("\n")).toContain("冲突");
      // 冲突之后不再往下写评论 —— 先把这个事实交给人才说「正在开发中」。
      expect(f.calls.some((c) => c.includes("post-issue-comment"))).toBe(false);
    } finally {
      s.cleanup();
    }
  });

  it("--claim：已在名下、只缺评论 ⇒ 只补评论，不重复打标签（幂等）", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`, `参与人:${handle}`],
    });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.calls.some((c) => c.includes("post-issue-labels"))).toBe(false);
      expect(f.comments()[0]).toContain("已接单");
    } finally {
      s.cleanup();
    }
  });

  it("--claim：旧单只有处理人、缺参与人 ⇒ 只补参与人（不重复打处理人）", () => {
    const f = issueIo({ labels: [`处理人:${handle}`] });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      const puts = f.calls.filter((c) => c.includes("post-issue-labels"));
      expect(puts).toHaveLength(1);
      expect(puts[0]).toContain(`--labels 参与人:${handle}`);
      expect(f.labels()).toContain(`参与人:${handle}`);
      expect(f.comments()[0]).toContain("已接单");
    } finally {
      s.cleanup();
    }
  });

  it("--claim：评论写失败 ⇒ 2 且标签**保留**（下一跑只补评论）", () => {
    const f = issueIo({ postCommentFails: true });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.labels()).toContain(`处理人:${handle}`);
      expect(f.comments()).toEqual([]);
    } finally {
      s.cleanup();
    }
  });

  it("--claim --dry-run：只念计划，一次写动作都不发", () => {
    const f = issueIo();
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187", "--dry-run"]),
        mkTmp: s.mkTmp,
        dryRun: true,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.labels()).toEqual([]);
      expect(f.calls.some((c) => c.includes("post-issue"))).toBe(false);
      expect(f.log.join("\n")).toContain("一条都没写");
    } finally {
      s.cleanup();
    }
  });

  it("--release：评论先于撤标签，撤后独立回读；参与人保留", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`, `参与人:${handle}`],
    });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--release", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      const said = f.calls.findIndex((c) => c.includes("post-issue-comment"));
      const drop = f.calls.findIndex((c) => c.includes("delete-issue-label"));
      expect(said).toBeGreaterThan(-1);
      expect(said).toBeLessThan(drop);
      // 撤完标签再问一次事实：回执不算结论。
      expect(f.calls.slice(drop + 1).some((c) => c.startsWith("issues get-issue"))).toBe(true);
      expect(f.comments()[0]).toContain("开发结束");
      expect(f.labels()).not.toContain(`处理人:${handle}`);
      expect(f.labels()).toContain(`参与人:${handle}`);
      expect(f.calls.some((c) => c.includes("delete-issue-label") && c.includes("参与人:"))).toBe(
        false,
      );
    } finally {
      s.cleanup();
    }
  });

  it("--release：不在我名下且单子开着 ⇒ 红，一次写动作都不发", () => {
    const f = issueIo({ labels: ["处理人:someone-else"] });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--release", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.RED);
      expect(f.calls.some((c) => c.includes("post-issue"))).toBe(false);
      expect(f.labels()).toEqual(["处理人:someone-else"]);
    } finally {
      s.cleanup();
    }
  });

  it("--release：结束评论没落地 ⇒ 2 且标签保留（不出现无声释放）", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`],
      postCommentFails: true,
    });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--release", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.labels()).toContain(`处理人:${handle}`);
      expect(f.calls.some((c) => c.includes("delete-issue-label"))).toBe(false);
      expect(f.log.join("\n")).toContain("保留");
    } finally {
      s.cleanup();
    }
  });

  it("--release --misclaim：评论用误领文案，处理人与参与人两枚都撤（#3809）", () => {
    const f = issueIo({ labels: [`处理人:${handle}`, `参与人:${handle}`] });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--release", "2187", "--misclaim"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.comments()[0]).toContain("误领释放");
      expect(f.comments()[0]).not.toContain("开发结束");
      expect(f.labels()).not.toContain(`处理人:${handle}`);
      expect(f.labels()).not.toContain(`参与人:${handle}`);
    } finally {
      s.cleanup();
    }
  });

  it("--release --misclaim：幂等 —— 误领释放在场就不再发评论，直接补撤标签", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`, `参与人:${handle}`],
      comments: [misclaimReleaseComment(handle)],
    });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--release", "2187", "--misclaim"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.calls.some((c) => c.includes("post-issue-comment"))).toBe(false);
      expect(f.labels()).not.toContain(`处理人:${handle}`);
    } finally {
      s.cleanup();
    }
  });

  it("--misclaim：单独出现 ⇒ 2（只跟 --release 同用，不当独立旗标）", () => {
    const f = issueIo();
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--misclaim"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.log.join("\n")).toContain("只跟 --release");
      expect(f.calls.some((c) => c.includes("issues"))).toBe(false);
    } finally {
      s.cleanup();
    }
  });

  it("--claim：先念「领取对象」读数（标题 / 状态 / 现有处理人）再动手（#3809）", () => {
    const f = issueIo({ labels: ["处理人:someone-else"] });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claim", "2187"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.RED);
      const text = f.log.join("\n");
      const at = text.indexOf("领取对象");
      expect(at).toBeGreaterThan(-1);
      expect(text.slice(at)).toContain("领一张单试试");
      expect(text.slice(at)).toContain("someone-else");
      /* 读数在判决之前：先看到要领的是哪张，再看到「不领取」。 */
      expect(text.indexOf("已在 处理人")).toBeGreaterThan(at);
    } finally {
      s.cleanup();
    }
  });

  it("--claims：按 `处理人:` 标签列 open 的单子；空列表念「没有」", () => {
    const rows = [
      { number: 2187, priority: "P1", title: "领一张单试试" },
      { number: 2190, priority: "P2", title: "另一张" },
    ];
    const f = issueIo({ listRows: rows });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claims"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.calls[0]).toContain("--labels 处理人:yuedu-win");
      expect(f.calls[0]).toContain("--state open");
      expect(f.log.join("\n")).toContain("2 张");
      expect(f.log.join("\n")).toContain("#2187 · P1 · 领一张单试试");

      const empty = issueIo({ listRows: [] });
      const code2 = runIssueAction({
        run: empty.run,
        log: (l) => empty.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claims"]),
        mkTmp: s.mkTmp,
      });
      expect(code2).toBe(CODE.GREEN);
      expect(empty.log.join("\n")).toContain("没有你领取中的单子");
    } finally {
      s.cleanup();
    }
  });

  it("--claims：列表读不到 ⇒ 2，不念成「没有领取中的单子」", () => {
    const f = issueIo({ listFails: true });
    const s = scratch();
    try {
      const code = runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(["--claims"]),
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.log.join("\n")).not.toContain("没有你领取中的单子");
    } finally {
      s.cleanup();
    }
  });

  it("互斥：一次只做一件，且不与主流程（--merge / --close-issue / --branch…）同跑", () => {
    for (const argv of [
      ["--claim", "2187", "--release", "2188"],
      ["--claim", "2187", "--claims"],
      ["--claim", "2187", "--merge"],
      ["--release", "2187", "--close-issue", "2187"],
      ["--claim", "2187", "--branch", "feat/x"],
      ["--claim", "2187", "--only=commit"],
    ]) {
      const f = issueIo();
      const s = scratch();
      try {
        const code = runIssueAction({
          run: f.run,
          log: (l) => f.log.push(l),
          slug,
          cnbOk: true,
          handle,
          root: os.tmpdir(),
          opt: opts(argv),
          mkTmp: s.mkTmp,
        });
        expect(code, `argv=${argv.join(" ")}`).toBe(CODE.NOT_RUN);
        expect(f.calls, `argv=${argv.join(" ")} 不该碰平台`).toEqual([]);
      } finally {
        s.cleanup();
      }
    }
  });

  it("不像号 / 重复点名 ⇒ 2 并逐条点名，不去猜是哪一张", () => {
    for (const argv of [
      ["--claim", "abc"],
      ["--claim"],
      ["--claim", "2187", "--claim", "2188"],
      ["--release", "#x"],
    ]) {
      const f = issueIo();
      const s = scratch();
      try {
        const code = runIssueAction({
          run: f.run,
          log: (l) => f.log.push(l),
          slug,
          cnbOk: true,
          handle,
          root: os.tmpdir(),
          opt: opts(argv),
          mkTmp: s.mkTmp,
        });
        expect(code, `argv=${argv.join(" ")}`).toBe(CODE.NOT_RUN);
        expect(f.calls).toEqual([]);
      } finally {
        s.cleanup();
      }
    }
  });

  it("cnb 不在 / slug 取不到 ⇒ 2（没有执行者，不去猜单子状态）", () => {
    for (const ctx of [
      { cnbOk: false, slug },
      { cnbOk: true, slug: null },
    ]) {
      const f = issueIo();
      const s = scratch();
      try {
        const code = runIssueAction({
          run: f.run,
          log: (l) => f.log.push(l),
          cnbOk: ctx.cnbOk,
          slug: ctx.slug,
          handle,
          root: os.tmpdir(),
          opt: opts(["--claim", "2187"]),
          mkTmp: s.mkTmp,
        });
        expect(code).toBe(CODE.NOT_RUN);
        expect(f.calls).toEqual([]);
      } finally {
        s.cleanup();
      }
    }
  });

  it("finishIssueWork：处理人是我 ⇒ 结束评论 + 撤处理人（参与人保留）", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`, `参与人:${handle}`],
    });
    const s = scratch();
    try {
      const code = finishIssueWork({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        handle,
        number: 2187,
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.comments()[0]).toContain("开发结束");
      expect(f.labels()).not.toContain(`处理人:${handle}`);
      expect(f.labels()).toContain(`参与人:${handle}`);
      expect(f.calls.findIndex((c) => c.includes("post-issue-comment"))).toBeLessThan(
        f.calls.findIndex((c) => c.includes("delete-issue-label")),
      );
    } finally {
      s.cleanup();
    }
  });

  it("finishIssueWork：处理人是别人 / 不在场 ⇒ 不代发、不动标签（退 0）", () => {
    for (const labels of [["处理人:someone-else"], []]) {
      const f = issueIo({ labels });
      const s = scratch();
      try {
        const code = finishIssueWork({
          run: f.run,
          log: (l) => f.log.push(l),
          slug,
          handle,
          number: 2187,
          mkTmp: s.mkTmp,
        });
        expect(code).toBe(CODE.GREEN);
        expect(
          f.calls.some((c) => c.includes("post-issue-comment") || c.includes("delete-issue-label")),
        ).toBe(false);
      } finally {
        s.cleanup();
      }
    }
  });

  it("finishIssueWork：取的名字撞上别人的处理人 ⇒ 话术把『我是谁是怎么来的』说出来（ISSUE #2833）", () => {
    /* 「不代发」背后是两件事：处理人真是别人，与这份检出的「我是谁」落到了**取的**名字上
     * （链接 worktree 不带 .env ⇒ 跌到 git user.name）。后者要修留痕通道，话术必须分开。 */
    const f = issueIo({ labels: ["处理人:someone-else"] });
    const s = scratch();
    try {
      const code = finishIssueWork({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        handle,
        handleExplicit: false,
        number: 2833,
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.log.join("\n")).toContain("取的");
      expect(f.log.join("\n")).toContain("ISSUE #2833");
      expect(
        f.calls.some((c) => c.includes("post-issue-comment") || c.includes("delete-issue-label")),
      ).toBe(false);
    } finally {
      s.cleanup();
    }
  });

  it("finishIssueWork：显式的名字撞上别人的处理人 ⇒ 不打 worktree 提示（那真是别人在收尾）", () => {
    const f = issueIo({ labels: ["处理人:someone-else"] });
    const s = scratch();
    try {
      const code = finishIssueWork({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        handle,
        handleExplicit: true,
        number: 2833,
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.log.join("\n")).not.toContain("ISSUE #2833");
    } finally {
      s.cleanup();
    }
  });

  it("finishIssueWork：结束评论没落地 ⇒ 2 且标签保留", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`],
      postCommentFails: true,
    });
    const s = scratch();
    try {
      const code = finishIssueWork({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        handle,
        number: 2187,
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.labels()).toContain(`处理人:${handle}`);
    } finally {
      s.cleanup();
    }
  });

  it("closeIssues 验真关闭后带上 handle：补「开发结束」评论并撤自己的处理人标签，参与人保留", () => {
    const f = issueIo({
      labels: [`处理人:${handle}`, `参与人:${handle}`],
    });
    const s = scratch();
    try {
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        closeIssue: true,
        landed: {
          title: "fix(x): 一格 (#2187)",
          sha: "abc1234",
          verified: true,
        },
        handle,
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.comments()[0]).toContain("开发结束");
      expect(f.labels()).not.toContain(`处理人:${handle}`);
      expect(f.labels()).toContain(`参与人:${handle}`);
    } finally {
      s.cleanup();
    }
  });

  it("closeIssues 验真关闭但处理人是别人：不代发结束评论、不动标签", () => {
    const f = issueIo({ labels: ["处理人:someone-else"] });
    const s = scratch();
    try {
      const code = closeIssues({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        closeIssue: true,
        landed: {
          title: "fix(x): 一格 (#2187)",
          sha: "abc1234",
          verified: true,
        },
        handle,
        mkTmp: s.mkTmp,
      });
      expect(code).toBe(CODE.GREEN);
      expect(f.comments()).toEqual([]);
      expect(f.labels()).toEqual(["处理人:someone-else"]);
    } finally {
      s.cleanup();
    }
  });

  /**
   * `--comment`（ISSUE #2719）：正文只从文件读、写完独立回读、**逐字相同**才退 0。与状态评论共用「落盘 → post
   * → 回读」实现（`scripts/ship/ship-comment.mjs`）；这组钉其上多出的三件：① 正文文件是唯一入口；② 回读比对先归一
   * 末尾换行；③ 不相等就是红，不是「差不多」。
   */
  /**
   * `readCommentBodies` / `appendComment` 的命令形状与 PR 落点（ISSUE #3279）：
   * 写那一半按 route 分叉是后加的，读那一半曾共用单子评论区的参数尾巴 ——
   * `--sort -created` 在 `pulls list-pull-comments` 上不存在，PR 侧写成功也
   * 念成「回读没跑起来」。
   */
  describe("ship-comment：PR 落点的回读命令形状（ISSUE #3279）", () => {
    const PULL_PAGE = {
      status: 200,
      stdout: JSON.stringify({
        status: 200,
        data: [{ body: "读数：回执两条，逐字比对通过。" }],
      }),
      stderr: "",
      error: null,
    };
    const POST_OK = {
      /* status 是 cnb 的**进程退出码**（0 = 命令正常结束）；HTTP 201 在 stdout JSON 里
       *（#3279 的现场读数：`status 201、data.id=…`）。 */
      status: 0,
      stdout: JSON.stringify({ status: 201, data: { id: "1" } }),
      stderr: "",
      error: null,
    };

    it("pull 侧回读命令的形状里没有 --sort（list-pull-comments 不支持它）", () => {
      const calls: Array<Array<string>> = [];
      const run = (_cmd: string, args: Array<string>) => {
        calls.push(args);
        return PULL_PAGE;
      };
      const bodies = readCommentBodies({
        run,
        slug: "o/r",
        number: 3277,
        route: "pull",
      });
      expect(bodies).toEqual(["读数：回执两条，逐字比对通过。"]);
      const list = calls.find((a) => a.includes("list-pull-comments"));
      expect(list).toBeTruthy();
      expect(list?.includes("--sort")).toBe(false);
    });

    it("issue 侧回读照旧带 --sort -created（单子评论区支持它）", () => {
      const calls: Array<Array<string>> = [];
      const run = (_cmd: string, args: Array<string>) => {
        calls.push(args);
        return PULL_PAGE;
      };
      readCommentBodies({ run, slug: "o/r", number: 2187, route: "issue" });
      const list = calls.find((a) => a.includes("list-issue-comments"));
      expect(list).toBeTruthy();
      const at = list?.indexOf("--sort") ?? -1;
      expect(at).toBeGreaterThan(-1);
      expect(list?.[at + 1]).toBe("-created");
    });

    it("PR 落点正向链：写成功 + 回读读到 ⇒ posted 且 bodies 含正文（不再念「没跑起来」）", () => {
      const calls: Array<Array<string>> = [];
      const run = (_cmd: string, args: Array<string>) => {
        calls.push(args);
        return args.includes("post-pull-comment") ? POST_OK : PULL_PAGE;
      };
      const logs: Array<string> = [];
      const wrote = appendComment({
        run,
        log: (line) => {
          logs.push(line);
        },
        slug: "o/r",
        number: 3277,
        body: "读数：回执两条，逐字比对通过。",
        mkTmp: (_name, text) => {
          const f = path.join(mkdtempSync(path.join(os.tmpdir(), "ship-pull-comment-")), "c.md");
          fs.writeFileSync(f, text, "utf8");
          return f;
        },
        route: "pull",
      });
      expect(wrote.posted).toBe(true);
      expect(wrote.bodies).toEqual(["读数：回执两条，逐字比对通过。"]);
      // post 与回读都是 pulls 命名空间，且回读尾巴没有 --sort。
      expect(calls.some((a) => a.includes("post-pull-comment"))).toBe(true);
      const list = calls.find((a) => a.includes("list-pull-comments"));
      expect(list?.includes("--sort")).toBe(false);
      // 「写那一步没跑起来」那句话不再出现（ISSUE #3279 的症状本体）。
      expect(logs.join("\n")).not.toContain("没跑起来");
    });
  });

  describe("--comment：往单子上写一条读数（ISSUE #2719）", () => {
    const bodyText = "读数：回执两条，逐字比对通过。\n";

    function commentFixture(body = bodyText) {
      const dir = mkdtempSync(path.join(os.tmpdir(), "ship-comment-test-"));
      const bodyFile = path.join(dir, "comment.md");
      fs.writeFileSync(bodyFile, body, "utf8");
      return { dir, bodyFile };
    }

    function runComment(
      f: ReturnType<typeof issueIo>,
      s: ReturnType<typeof scratch>,
      argv: Array<string>,
    ) {
      return runIssueAction({
        run: f.run,
        log: (l) => f.log.push(l),
        slug,
        cnbOk: true,
        handle,
        root: os.tmpdir(),
        opt: opts(argv),
        mkTmp: s.mkTmp,
        commentIssue: runIssueComment,
        dryRun: opts(argv).dryRun,
      });
    }

    it("写成并逐字回读 ⇒ 0：先 post 再 list，评论首行是本检出的署名", () => {
      const f = issueIo();
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "2187", "--body-file", bodyFile]);
        expect(code).toBe(CODE.GREEN);
        const said = f.calls.findIndex((c) => c.includes("post-issue-comment"));
        expect(said).toBeGreaterThan(-1);
        /* 写完之后必须再问平台一次（回执不是结论）。 */
        expect(f.calls.slice(said + 1).some((c) => c.includes("list-issue-comments"))).toBe(true);
        expect(f.comments()[0]?.startsWith(`${commentHeader(handle)}\n\n`)).toBe(true);
        expect(f.comments()[0]).toContain("读数：回执两条");
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("号属于 PR：单子路由 404 ⇒ 自动改走 pulls post-pull-comment，回读也走 PR 侧（#6360）", () => {
      const f = issueIo({ commentOnPull: true });
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "6348", "--body-file", bodyFile]);
        expect(code).toBe(CODE.GREEN);
        expect(f.calls.some((c) => c.includes("post-issue-comment"))).toBe(true);
        const pullAt = f.calls.findIndex((c) => c.includes("post-pull-comment"));
        expect(pullAt).toBeGreaterThan(-1);
        /* 回读必须跟着实际路由切（PR 侧没有 `--sort`，见 ISSUE #3279）。 */
        const listAt = f.calls.findIndex((c) => c.includes("list-pull-comments"));
        expect(listAt).toBeGreaterThan(pullAt);
        expect(f.calls.slice(pullAt + 1).some((c) => c.includes("list-issue-comments"))).toBe(
          false,
        );
        expect(f.log.join("\n")).toContain("改试 PR 评论路由");
        expect(f.log.join("\n")).toContain("list-pull-comments");
        expect(f.comments()[0]).toContain("读数：回执两条");
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("两条路由都 404 ⇒ 2，且失败读数带平台 errcode / errmsg（不再吞成「没跑起来」）", () => {
      const f = issueIo({ commentOnPull: true, pullPostFails: true });
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "6348", "--body-file", bodyFile]);
        expect(code).toBe(CODE.NOT_RUN);
        expect(f.calls.filter((c) => c.includes("post-issue-comment")).length).toBe(1);
        expect(f.calls.filter((c) => c.includes("post-pull-comment")).length).toBe(1);
        const said = f.log.join("\n");
        expect(said).toContain("pull 路由");
        expect(said).toContain("errcode 404");
        expect(said).toContain("not found");
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("平台收掉末尾换行（1818 ⇄ 1817 那一跑）⇒ 仍判 0：比对先归一", () => {
      const f = issueIo({ stripCommentTail: true });
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "2187", "--body-file", bodyFile]);
        expect(code).toBe(CODE.GREEN);
        /* 回读里那条确实少了末尾换行 —— 判 0 是因为归一口径，不是因为平台原样存下。 */
        expect(f.comments()[0]?.endsWith("\n")).toBe(false);
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("回读里没有逐字相同的那一条 ⇒ 1（不念「已评论」），且不重复投递", () => {
      const f = issueIo({ commentRewrite: (t) => `${t}（平台改过）` });
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "2187", "--body-file", bodyFile]);
        expect(code).toBe(CODE.RED);
        expect(f.calls.filter((c) => c.includes("post-issue-comment")).length).toBe(1);
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("写动作失败 ⇒ 2；写成功但回读没跑起来 ⇒ 2（两件事话术分开）", () => {
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const failed = issueIo({ postCommentFails: true });
        expect(runComment(failed, s, ["--comment", "2187", "--body-file", bodyFile])).toBe(
          CODE.NOT_RUN,
        );
        const halfDone = issueIo({ commentListFails: true });
        expect(runComment(halfDone, s, ["--comment", "2187", "--body-file", bodyFile])).toBe(
          CODE.NOT_RUN,
        );
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("缺 --body-file / 空文件 ⇒ 2，且一条 cnb 都不发", () => {
      const s = scratch();
      const { dir, bodyFile } = commentFixture("");
      try {
        for (const argv of [
          ["--comment", "2187"],
          ["--comment", "2187", "--body-file", bodyFile],
        ]) {
          const f = issueIo();
          expect(runComment(f, s, argv)).toBe(CODE.NOT_RUN);
          expect(f.calls).toEqual([]);
        }
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("与 --claim 同跑 / --body-file 单独出现 ⇒ 2，一次写动作都不发", () => {
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const both = issueIo();
        expect(
          runComment(both, s, ["--comment", "2187", "--claim", "2187", "--body-file", bodyFile]),
        ).toBe(CODE.NOT_RUN);
        expect(both.calls).toEqual([]);
        const orphan = issueIo();
        expect(runComment(orphan, s, ["--body-file", bodyFile])).toBe(CODE.NOT_RUN);
        expect(orphan.calls).toEqual([]);
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("--dry-run：只念计划，一条都不写", () => {
      const f = issueIo();
      const s = scratch();
      const { dir, bodyFile } = commentFixture();
      try {
        const code = runComment(f, s, ["--comment", "2187", "--body-file", bodyFile, "--dry-run"]);
        expect(code).toBe(CODE.GREEN);
        expect(f.calls).toEqual([]);
      } finally {
        s.cleanup();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("CI 那条链（runAppendIssueComment）改用同一份写+回读后，仍按 marker 认回读", () => {
      const f = issueIo();
      const s = scratch();
      try {
        const yes = runAppendIssueComment({
          run: f.run,
          log: (l) => f.log.push(l),
          slug,
          number: 2187,
          body: "构建 cnb-x-1 读数。",
          marker: "cnb-x-1",
          mkTmp: s.mkTmp,
        });
        expect(yes).toBe(true);
        const no = runAppendIssueComment({
          run: f.run,
          log: (l) => f.log.push(l),
          slug,
          number: 2187,
          body: "另一条读数。",
          marker: "cnb-y-2",
          mkTmp: s.mkTmp,
        });
        expect(no).toBe(false);
      } finally {
        s.cleanup();
      }
    });

    it("比对口径：只吃末尾那一个换行，正文里任何一处差异都不许被抹平", () => {
      expect(sameCommentBody("a\n\nb\n", "a\n\nb")).toBe(true);
      expect(sameCommentBody("a\n\nb\r\n", "a\n\nb")).toBe(true);
      expect(sameCommentBody("a\n\nb", "a\n\nc")).toBe(false);
      expect(sameCommentBody("a\n\nb\n\n", "a\n\nb")).toBe(false);
      expect(stripTrailingNewline("x\r\n")).toBe("x");
    });

    it("带图正文：平台把上传图片的相对链接改写成绝对地址后，逐字比对仍判同一条（ISSUE #3655）", () => {
      /* 平台改写的真实形状：正文里是相对形态，落库后每张图被加上域名前缀
       * （#3623 那条截图回帖实测：四张图各差 39 字 = `https://cnb.cool/moon-read/comfy-app-t3`）。 */
      const rel = "/-/imgs/issues/3623/abc/screenshot.png";
      const abs = `https://cnb.cool/moon-read/comfy-app-t3${rel}`;
      expect(normalizeImageAssetLinks(`![](${abs})`)).toBe(`![](${rel})`);
      expect(sameCommentBody(`![](${rel})`, `![](${abs})`)).toBe(true);
      expect(sameCommentBody(`![](${abs})`, `![](${rel})`)).toBe(true);
      expect(sameCommentBody(`![](${abs})`, `![](${abs})`)).toBe(true);
      // 附件（/-/files/）与 HTML <img src> 形态同吃（ISSUE #3636 的现场：总结评论
      // 带四张 <img src='/-/imgs/...'> 相对链接，回读被平台绝对化）。
      expect(normalizeImageAssetLinks("https://cnb.cool/o/r/-/files/issues/1/k/a.zip")).toBe(
        "/-/files/issues/1/k/a.zip",
      );
      expect(
        sameCommentBody(
          "<img alt='s.png' src='/-/imgs/issues/1/k/s.png'>",
          "<img alt='s.png' src='https://cnb.cool/moon-read/comfy-app-t3/-/imgs/issues/1/k/s.png'>",
        ),
      ).toBe(true);
      // 归一只覆盖「指向 /-/imgs/ 资产的绝对地址」这一类：不同的图、不同的文字仍判不同。
      expect(sameCommentBody(`![](${rel})`, "![](/-/imgs/issues/3623/abc/other.png)")).toBe(false);
      expect(sameCommentBody(`![](${rel}) 前文`, `![](${abs}) 后文`)).toBe(false);
      // 非 /-/imgs/ 的绝对地址不归一 —— 别的 URL 差异照旧逐字，不放宽。
      expect(
        sameCommentBody("见 https://cnb.cool/x/y/-/pulls/1", "见 https://cnb.cool/x/z/-/pulls/1"),
      ).toBe(false);
    });
  });
});

describe("reapCheckoutInstances：只收 via port 那批，session 那一档不归它收", () => {
  type Live = { pids?: Array<number>; running?: boolean; via?: string | null };

  /** 「判据 + 执行者」的替身：`before` 是收尾那一格第一次读到的形状。 */
  function io(before: Live | null | Error, after: Live | null | Error, reapStatus = 0) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    let n = 0;
    const read = (_root: string): Promise<Live> => {
      const one = n++ === 0 ? before : after;
      if (one instanceof Error) {
        throw one;
      }
      if (one === null) {
        throw new Error("判据返回了空形状");
      }
      return Promise.resolve(one);
    };
    const run = (_cmd: string, args: Array<string>) => {
      calls.push(args.join(" "));
      return {
        status: reapStatus,
        stdout: `via taskkill /PID ${args[1]} /T /F`,
        stderr: "",
        error: null,
      };
    };
    return { read, run, calls, log };
  }

  const portLive = { running: true, pids: [4242], via: "port" };
  const sessionLive = { running: true, pids: [777, 778], via: "session" };
  const noneLive = { running: false, pids: [], via: null };

  it("判据答「无」⇒ 绿、且一次回收都不发", async () => {
    const f = io(noneLive, noneLive);
    const code = await reapCheckoutInstances({
      root: "/tmp",
      log: (s) => f.log.push(s),
      run: f.run,
      read: f.read,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls).toEqual([]);
    expect(f.log.join("\n")).toContain("没有需要收的");
  });

  it("via port：逐个发 reap-process.mjs，然后**独立回读**才算收干净", async () => {
    const f = io(portLive, noneLive);
    const code = await reapCheckoutInstances({
      root: "/tmp",
      log: (s) => f.log.push(s),
      run: f.run,
      read: f.read,
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls).toEqual(["scripts/reap-process.mjs 4242"]);
    expect(f.log.join("\n")).toContain("已无在跑的应用实例");
  });

  it("关键负控制：via session ⇒ 不杀会话，也**不许**念成「没有需要收的」", async () => {
    const f = io(sessionLive, sessionLive);
    const code = await reapCheckoutInstances({
      root: "/tmp",
      log: (s) => f.log.push(s),
      run: f.run,
      read: f.read,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls).toEqual([]);
    const all = f.log.join("\n");
    expect(all).toContain("不是残留");
    // 关键的那一句：不许走到「无事可做」那条出口（它打的是一句把在跑的服务报成没东西可收的话）。
    expect(all).not.toContain("没有在跑的应用实例");
    // 出口要指到编排器自己的收尾路径，不然这一句只是拒绝。
    expect(all).toContain("dev-launcher.mjs");
  });

  it("decideReap 四态各给一个动作（判断与效应分家，这条边界不写在效应代码里）", () => {
    expect(decideReap(noneLive)).toEqual({
      act: "none",
      code: CODE.GREEN,
      pids: [],
      reason: "",
    });
    expect(decideReap(sessionLive).act).toBe("session");
    expect(decideReap(sessionLive).code).toBe(CODE.NOT_RUN);
    expect(decideReap(portLive)).toEqual({
      act: "port",
      code: null,
      pids: [4242],
      reason: "",
    });
    // running:true 却没 pid ⇒ 不猜、不按端口反查。
    const odd = decideReap({ running: true, pids: [], via: "port" });
    expect(odd.code).toBe(CODE.NOT_RUN);
    expect(odd.act).toBe("none");
  });

  it("负控制：回收全退 0 而回读说还在 ⇒ 红（退码不算结论）", async () => {
    const f = io(portLive, portLive);
    expect(
      await reapCheckoutInstances({
        root: "/tmp",
        log: (s) => f.log.push(s),
        run: f.run,
        read: f.read,
      }),
    ).toBe(CODE.RED);
  });

  it("负控制：归属判据本身抛错 ⇒ 2 且不发回收（读不出来 ≠ 没有残留）", async () => {
    const f = io(new Error("netstat 起不来"), noneLive);
    const code = await reapCheckoutInstances({
      root: "/tmp",
      log: (s) => f.log.push(s),
      run: f.run,
      read: f.read,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls).toEqual([]);
  });

  it("负控制：回读那一次抛错 ⇒ 2（收令发出去了，落没落不知道）", async () => {
    const f = io(portLive, new Error("第二次查询失败"));
    const code = await reapCheckoutInstances({
      root: "/tmp",
      log: (s) => f.log.push(s),
      run: f.run,
      read: f.read,
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls).toEqual(["scripts/reap-process.mjs 4242"]);
  });

  it("instanceReading：无 / 在场 / 读不出 / 矛盾形状各有一句实话", () => {
    expect(instanceReading(noneLive)).toBe("无");
    expect(instanceReading(portLive)).toContain("1 个（via port · pids 4242）");
    expect(instanceReading(sessionLive)).toContain("via session");
    expect(instanceReading(null)).toContain("没读到");
    expect(instanceReading({ running: false, pids: [7], via: "port" })).toContain("形状矛盾");
  });
});

describe("pollUntilTerminal：读数连着若干次一模一样就断流，不烧墙钟", () => {
  /* 实测：20 次轮询全是同一句「还没解析到 build」后落 exit 2 —— 等待没换来任何新事实。断流依据是签名
   * （sn / data.status / pipeline 完成数-总数 / stage 完成数-总数），任一件变了就归零，故只掐重复不掐慢。
   * stage 级是 2026-10-22 补的（PR 一条 pipeline 三十几个 stage）；另须「此刻没有一格在飞」（#2184：计数离散）才叫停滞。
   */
  type StallFakeResult = {
    error: string | null;
    status: number;
    stderr: string;
    stdout: string;
  };
  const SHA = "d02ec96364d5f3713b77c91b0d3fe789878f1747";
  const ok = (stdout: string): StallFakeResult => ({
    status: 0,
    stdout,
    stderr: "",
    error: null,
  });

  function io(opts: {
    /** `pulls get-pull` 回读的 blocked_on。 */
    blockedOn?: string;
    /** false = 列表里没有这条 sha（平台还没开跑）。 */
    found?: boolean;
    /** `pulls get-pull` 回读的 mergeable_state；不给则这一问回空（读不到）。 */
    mergeableState?: string;
    /** true = 响应里**根本没有** mergeable_state 这个键（ISSUE #3083 缺键夹具）。 */
    omitMergeableState?: boolean;
    /** 每次的 pipeline 计数（"0-1" 这种 `完成-总`），与 statuses 同长。 */
    progress?: Array<string>;
    /** 每次的 stage 计数（"12/33" 这种 `完成/总`）；不给就造不出 stages 字段。 */
    stageProgress?: Array<string>;
    /** 每次 get-build-status 的 data.status；用完后重复最后一个。 */
    statuses?: Array<string>;
  }) {
    const log: Array<string> = [];
    const calls: Array<string> = [];
    let i = 0;
    const run = (_cmd: string, args: Array<string>): StallFakeResult => {
      calls.push(args.join(" "));
      if (args[1] === "get-build-logs") {
        const builds =
          opts.found === false
            ? []
            : [{ sn: "b1", sha: SHA, event: "pull_request", createTime: "t" }];
        return ok(JSON.stringify({ status: 200, data: { data: builds } }));
      }
      if (args[0] === "pulls" && args[1] === "get-pull") {
        const data: Record<string, unknown> = {
          number: 2633,
          blocked_on: opts.blockedOn ?? "",
          is_merged: false,
          state: "open",
        };
        if (!opts.omitMergeableState) {
          data["mergeable_state"] = opts.mergeableState ?? "mergeable";
        }
        return ok(JSON.stringify({ status: 200, data }));
      }
      if (args[1] === "get-build-status") {
        const statuses = opts.statuses ?? ["pending"];
        const progress = opts.progress ?? ["0-1"];
        const st = statuses[Math.min(i, statuses.length - 1)] ?? "pending";
        const [done, total] = (progress[Math.min(i, progress.length - 1)] ?? "0-1").split("-");
        const stage = (opts.stageProgress ?? [])[
          Math.min(i, (opts.stageProgress ?? []).length - 1)
        ];
        i += 1;
        /** 平台那一层的外部形状（本测试只造得出判据看得见的字段）。 */
        const pipelinesStatus: Record<
          string,
          {
            stages?: Array<{
              duration: number;
              id: string;
              name: string;
              status: string;
            }>;
            status: string;
          }
        > = {};
        for (let p = 0; p < Number(total); p += 1) {
          const pipeline: {
            stages?: Array<{
              duration: number;
              id: string;
              name: string;
              status: string;
            }>;
            status: string;
          } = { status: p < Number(done) ? "success" : "running" };
          pipelinesStatus[`p${p}`] = pipeline;
          if (stage !== undefined && stage !== "") {
            /* 只有第一条 pipeline 带 stages（与本仓的真实拓扑一致：一条流水线，
             * 里面几十格）。运行中那一格的 `duration` 是占位 0 —— 平台按格缓冲。 */
            const [sDone, sTotal] = stage.split("/");
            const stages: Array<{
              duration: number;
              id: string;
              name: string;
              status: string;
            }> = [];
            for (let s = 0; s < Number(sTotal); s += 1) {
              stages.push({
                status: s < Number(sDone) ? "success" : "start",
                duration: 0,
                name: `stage-${s}`,
                id: `stage-${s}`,
              });
            }
            pipeline.stages = stages;
          }
        }
        return ok(
          JSON.stringify({
            status: 200,
            data: { sn: "b1", status: st, pipelinesStatus },
          }),
        );
      }
      return ok("");
    };
    return {
      log,
      calls,
      run,
      polls: () => i,
      now: () => 0,
      sleep: () => undefined,
    };
  }

  const base = { slug: "org/repo", newSha: SHA };

  it("轮询取数带 --sha 定向枚举（每一眼都是），掉出全量第一页的 build 照样钉住（2026-12-21 单子）", async () => {
    /* 现场：CI 已绿等合并的 PR build 是几分钟前的跑，全量列表第一页（page-size 30）
     * 滑过它 ⇒ 旧取数 `pickBuildForSha` 恒 null ⇒ 连续 10 眼「还没解析到」落
     * CI_PENDING，merge / close-issue 两格一条都执行不到；同一 PR `--status` 却读
     * 得到绿。定向枚举后窗口不存在——平台侧按 sha 过滤，没起跑就是真空列表。 */
    const f = io({ statuses: ["success"], progress: ["1-1"] });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => {
        f.log.push(s);
      },
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    /* 钉住成功：按 sn 读状态，绿到终态（绿收口的 stop 是 null —— 「自然走完」）。 */
    expect(out.buildSn).toBe("b1");
    expect(out.buildState).toBe("green");
    expect(out.stop).toBeNull();
    /* 每一次列表取数都带 --sha 且值就是本跑的 40 位 sha（定向，不是全量翻页）。 */
    const listCalls = f.calls.filter((c) => c.includes("get-build-logs"));
    expect(listCalls.length).toBeGreaterThan(0);
    for (const c of listCalls) {
      expect(c).toContain(`--sha ${SHA}`);
    }
  });

  it("同一读数连续 10 次 ⇒ 断流、记「没有终态结论」（退 4 CI_PENDING，不是红）", async () => {
    const f = io({ statuses: ["pending"], progress: ["0-1"] });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    /* 属「没跑起来家族」而不是 1：签名含 stage 级进度之后，「连着 10 眼一模一样」意味着
     * 一个格都没推进过，那是「拿不到测量」而不是「测出一个红」（#2152 当初落红，理由在
     * 只看 pipeline 级计数的签名下会把推进中的流水线也念成没动；业主定：改记没跑起来）。
     * #3083 码表化把它从泛化的 2 细分到 4（CI 无终态、PR 可合并那一类）。 */
    expect(out.stop).toBe(CODE.CI_PENDING);
    expect(f.polls()).toBe(10);
    const all = f.log.join("\n");
    expect(all).toContain("连续 10 次读数没变");
    expect(all).toContain("没有终态结论");
    // 断流那句要带着日志页，否则「不再等了」等于把人赶进下一步去猜。
    expect(all).toContain("/-/build/logs/b1");
  });

  it("ISSUE #2645：按 sha 查不到 build 且 PR 冲突 ⇒ 念 mergeable_state 并指明「平台不跑 CI」（每轮只念一次）", async () => {
    /* 真因常在冲突：mergeable_state=conflict 的 PR 平台不派生构建，干等只会烧预算。
     * 这一条喂 `found:false`（列表里没有这条 sha）+ PR 冲突。#2645 只念警告却继续轮；
     * #3083 改成当场收口。验四件事：① 读出 `mergeable_state`/`blocked_on`；② 只念一次；
     * ③ 念出口命令；④ **第一眼就停**（断流那句「读数没变」不出现，
     * 「还没解析到 build」只念一次）。 */
    const f = io({
      found: false,
      mergeableState: "conflict",
      blockedOn: "code_conflict",
    });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
      number: 2633,
      baseRef: "origin/master",
    });
    expect(out.stop).toBe(CODE.CONFLICT);
    const all = f.log.join("\n");
    expect(all).toContain("PR #2633：mergeable_state=conflict blocked_on=code_conflict");
    expect(all).toContain("冲突的 PR 平台不派生 CI");
    expect(all).toContain("git fetch origin && git merge origin/master");
    expect(all).toContain("pnpm ship");
    // 只念一次：反复复述「PR 冲突」与复述「没变化」是同一类噪音。
    expect(all.split("mergeable_state=conflict").length - 1).toBe(1);
    /* 当场收口的钉子：继续轮才会出现的两句话都不许出现。 */
    expect(all.split("还没解析到 build").length - 1).toBe(1);
    expect(all).not.toContain("读数没变");
  });

  it("ISSUE #3083：mergeable_state 缺键 ⇒ 按「未知」念一句继续轮，既不当冲突也不当可合并", async () => {
    /* 缺键夹具（#3059 口径）：响应里根本没有这个键 ⇒ 归一为 unknown。轮询不许把它
     * 读成冲突（不误退），也不许读成「可合并 ⇒ 排队」，只念「取不到，不猜」，
     * 然后照原样走到断流才停。 */
    const f = io({ found: false, omitMergeableState: true });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
      number: 2633,
    });
    /* 缺键按未知不拦，照原样走到断流才停 ⇒ 断流那一格给 4（CI 无终态）。 */
    expect(out.stop).toBe(CODE.CI_PENDING);
    const all = f.log.join("\n");
    expect(all).toContain("mergeable_state=unknown");
    expect(all).toContain("不猜");
    expect(all).not.toContain("不派生 CI");
    expect(all).toContain("读数没变");
  });

  it("ISSUE #2645（负控制）：查不到 build 但 PR 可合并 ⇒ 只念 mergeable_state，不报冲突提示", async () => {
    const f = io({ found: false, mergeableState: "mergeable" });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
      number: 2633,
    });
    /* 可合并 ⇒ 不是冲突；查不到 build 走断流 ⇒ 4（CI 无终态）。 */
    expect(out.stop).toBe(CODE.CI_PENDING);
    const all = f.log.join("\n");
    expect(all).toContain("PR #2633：mergeable_state=mergeable");
    expect(all).not.toContain("冲突的 PR 平台不派生 CI");
  });

  it("负控制：pipeline 级读数一字不动、stage 一路推进 ⇒ 不算断流，继续轮到终态", async () => {
    /* 这一条就是本仓那条拓扑的反例钉子：一条 pipeline、三十几个 stage 时 `done-total`
     * 整跑都停在 `0-1`。序列刻意排到 12 眼（> `POLL_STALL_MAX`）—— 只看 pipeline 级计数的
     * 旧版本会在第 10 眼断流落红，而那条流水线其实正推进到 28/33
     * （2026-10-22 实测 `cnb-7d9-1k5h9edct`）。 */
    const f = io({
      statuses: [...Array<string>(11).fill("pending"), "success"],
      progress: Array(12).fill("0-1"),
      stageProgress: [
        "1/33",
        "4/33",
        "7/33",
        "9/33",
        "12/33",
        "15/33",
        "18/33",
        "21/33",
        "24/33",
        "26/33",
        "28/33",
        "33/33",
      ],
    });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("green");
    expect(f.polls()).toBe(12);
    expect(f.log.join("\n")).not.toContain("读数没变");
  });

  it("负控制（ISSUE #2184 那一形）：签名冻住但有一格在飞 ⇒ 不断流，且那句说明每轮只念一次", async () => {
    /* #2167 把 stage 计数取进签名之后，「一格跑了很久」仍然会被念成停滞：计数是离散的，
     * 那一格在 `start` 里自己不动签名（现场读数 `…/pending/0-1+11/33` 连满 10 眼，
     * 而几分钟后同一条构建是 28/33）。这一条喂 13 眼完全相同的签名 + 32/33（= 一格在飞），
     * 旧版本会在第 10 眼断流。 */
    const f = io({
      statuses: [...Array<string>(13).fill("pending"), "success"],
      progress: Array(14).fill("0-1"),
      stageProgress: Array(14).fill("32/33"),
    });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("green");
    expect(f.polls()).toBe(14);
    const all = f.log.join("\n");
    expect(all).not.toContain("不再轮询");
    expect(all).toContain("有 1 格在飞");
    // 只念一次：反复复述「还在跑」与复述「没变化」是同一类噪音。
    expect(all.split("格在飞").length - 1).toBe(1);
  });

  it("负控制：所有格都已落定、签名还冻着 ⇒ 第 10 眼照旧断流（那一判不因为加了格数而失效）", async () => {
    const f = io({
      statuses: [...Array<string>(12).fill("pending"), "success"],
      progress: Array(13).fill("0-1"),
      stageProgress: Array(13).fill("33/33"),
    });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    expect(out.stop).toBe(CODE.CI_PENDING);
    expect(f.polls()).toBe(10);
    expect(f.log.join("\n")).toContain("且此刻没有一格在飞");
  });

  it("负控制：第 4 眼签名变了（pipeline 从 0-1 走到 1-1）⇒ 计数归零，继续轮到终态", async () => {
    const f = io({
      statuses: ["running", "running", "running", "running", "success"],
      progress: ["0-1", "0-1", "0-1", "1-1", "1-1"],
    });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("green");
    expect(f.polls()).toBe(5);
    expect(f.log.join("\n")).not.toContain("读数没变");
  });

  it("「按 sha 还没解析到 build」刷 20 次那一形：第 10 次就断，不再烧满预算", async () => {
    const f = io({ found: false });
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      ...base,
      now: f.now,
      sleep: f.sleep,
    });
    expect(out.stop).toBe(CODE.CI_PENDING);
    const repeated = f.log.filter((s) => s.includes("还没解析到 build"));
    expect(repeated).toHaveLength(10);
    expect(f.log.join("\n")).toContain("(未解析到 build)");
  });

  it("ISSUE #3070：钉住 sn 之后不再拉列表 —— 第二眼起 get-build-logs 调用为 0", async () => {
    /* 签名序列论证：签名只看 (statusJson, sn)，列表从来不是输入；sha 已钉死（#2812）、
     * sn 是平台分配的 ⇒ 钉住后再拉列表只是重复确认同一件事。这里第一眼钉住 b1，
     * 之后列表**即便一直在变**也不该再被问 —— 读数只许来自钉住的那一条。 */
    const log: Array<string> = [];
    const statusCalls: Array<string> = [];
    let logsCalls = 0;
    let statusReads = 0;
    const run = (_cmd: string, args: Array<string>): StallFakeResult => {
      if (args[1] === "get-build-logs") {
        logsCalls += 1;
        const builds =
          logsCalls === 1
            ? [{ sn: "b1", sha: SHA, event: "pull_request", createTime: "t" }]
            : [{ sn: "b2", sha: "0".repeat(40), event: "pull_request", createTime: "t2" }];
        return ok(JSON.stringify({ status: 200, data: { data: builds } }));
      }
      if (args[1] === "get-build-status") {
        statusCalls.push(args.join(" "));
        statusReads += 1;
        return ok(
          JSON.stringify({
            status: 200,
            data: { sn: "b1", status: statusReads === 1 ? "running" : "success" },
          }),
        );
      }
      return ok("");
    };
    const out = await pollUntilTerminal({
      run,
      log: (s) => log.push(s),
      ...base,
      now: () => 0,
      sleep: () => undefined,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("green");
    expect(out.buildSn).toBe("b1");
    expect(logsCalls, "钉住之后还在拉列表").toBe(1);
    expect(log.join("\n")).not.toContain("还没解析到 build");
    // 第二眼起读的都是钉住的那一条，不是列表里新来的 b2。
    expect(statusCalls.every((c) => c.includes("--sn b1"))).toBe(true);
  });

  it("ISSUE #3070：钉住之后列表的瞬时失败不再有话语权（不再把整跑掐成 NOT_RUN）", async () => {
    /* 改前：钉住之后每一轮仍先拉列表，列表一抖（取不到）整跑退 2 —— 那一拉本来
     * 就是冗余的。这条把列表做成**第一次之后必炸**的饵：只要钉住后还去问它，
     * 这条就红。 */
    const log: Array<string> = [];
    let logsCalls = 0;
    let statusReads = 0;
    const run = (_cmd: string, args: Array<string>): StallFakeResult => {
      if (args[1] === "get-build-logs") {
        logsCalls += 1;
        if (logsCalls > 1) {
          return { status: 1, stdout: "boom", stderr: "boom", error: "boom" };
        }
        return ok(
          JSON.stringify({
            status: 200,
            data: { data: [{ sn: "b1", sha: SHA, event: "pull_request", createTime: "t" }] },
          }),
        );
      }
      if (args[1] === "get-build-status") {
        statusReads += 1;
        return ok(
          JSON.stringify({
            status: 200,
            data: { sn: "b1", status: statusReads === 1 ? "running" : "success" },
          }),
        );
      }
      return ok("");
    };
    const out = await pollUntilTerminal({
      run,
      log: (s) => log.push(s),
      ...base,
      now: () => 0,
      sleep: () => undefined,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("green");
    expect(logsCalls).toBe(1);
  });

  it("buildSignature：四件原值进签名，缺 data / 缺 sn / 缺 stages 都各有稳定形状", () => {
    expect(
      buildSignature(
        {
          data: {
            status: "running",
            pipelinesStatus: {
              p0: { status: "success" },
              p1: {
                status: "running",
                stages: [{ status: "success" }, { status: "start" }, { status: "pending" }],
              },
            },
          },
        },
        "b1",
      ),
    ).toBe("b1/running/1-2+1/3");
    /* stage 级那两件必须真的进签名 —— 本仓一条 pipeline 的拓扑下，它是唯一会动的量。
     * 两段的差别只在「多一格从 pending 走到 start」：运行中的那一格在平台词汇里就叫 `start`，
     * 把它数成已完成的话，这一对签名会相等，断流照旧掐掉正在推进的流水线。 */
    expect(
      buildSignature(
        {
          data: {
            status: "pending",
            pipelinesStatus: {
              p0: { status: "running", stages: [{ status: "success" }] },
            },
          },
        },
        "b1",
      ),
    ).not.toBe(
      buildSignature(
        {
          data: {
            status: "pending",
            pipelinesStatus: {
              p0: {
                status: "running",
                stages: [{ status: "success" }, { status: "start" }],
              },
            },
          },
        },
        "b1",
      ),
    );
    /* 外部形状不完整（没有 stages 字段）时按 0 计，不替平台补一个「大概在进行」的形状。 */
    expect(
      buildSignature(
        {
          data: {
            status: "running",
            pipelinesStatus: { p0: { status: "running" } },
          },
        },
        "b1",
      ),
    ).toBe("b1/running/0-1+0/0");
    expect(buildSignature(null, "")).toContain("(未解析到 build)");
    expect(buildSignature({}, "b2")).toContain("(取不到 data)");
  });
});

describe("#3620：门禁本体在 GA 的那一跑，读数要说明「绿是谁给的」", () => {
  const GA_SHA = "d02ec96364d5f3713b77c91b0d3fe789878f1747";
  const ok = (body: string) => ({ status: 0, stdout: body, stderr: "", error: null });
  const GA_STATUS = {
    status: 200,
    data: {
      sn: "b1",
      status: "success",
      pipelinesStatus: {
        p0: {
          status: "success",
          stages: [
            { id: "prepare", name: "Prepare", status: "success", duration: 4202 },
            { id: "ga", name: "GA 回调结论回读", status: "success", duration: 201_265 },
            { id: "end", name: "End", status: "success", duration: 1200 },
          ],
        },
      },
    },
  };

  it("gaReadoutStage：按格名找到 GA 回读格，带出 status 与 duration（毫秒）", () => {
    expect(gaReadoutStage(GA_STATUS)).toEqual({
      name: "GA 回调结论回读",
      status: "success",
      durationMs: 201_265,
    });
    expect(gaReadoutStage({ data: { status: "success", pipelinesStatus: {} } })).toBeNull();
    expect(gaReadoutStage(null)).toBeNull();
    expect(GA_READOUT_STAGE_NAME).toBe("GA 回调结论回读");
  });

  it("轮询命中终态 ⇒ 念「门禁本体在 GA」+ 等了多久 + --gh-logs 出口", async () => {
    const log: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-logs") {
        return ok(
          JSON.stringify({
            status: 200,
            data: { data: [{ sn: "b1", sha: GA_SHA, event: "pull_request", createTime: "t" }] },
          }),
        );
      }
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(GA_STATUS));
      }
      return ok("");
    };
    const out = await pollUntilTerminal({
      run,
      log: (s) => log.push(s),
      slug: "org/repo",
      newSha: GA_SHA,
      now: () => 0,
      sleep: () => undefined,
      number: 3616,
    });
    expect(out.buildState).toBe("green");
    const all = log.join("\n");
    expect(all).toContain("门禁本体在 GA");
    expect(all).toContain("等了 3m21s");
    expect(all).toContain("pnpm ship --gh-logs 3616");
  });

  it("--diagnose：绿 ⇒ 念「本次绿来自 GA 回读」，不再让 11s 的 success 冒充门禁", () => {
    const log: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(GA_STATUS));
      }
      return ok("");
    };
    const code = runDiagnose({
      run,
      log: (s) => log.push(s),
      slug: "org/repo",
      cnbOk: true,
      sn: "b1",
    });
    expect(code).toBe(CODE.GREEN);
    const all = log.join("\n");
    expect(all).toContain("本次绿来自 GA 回读");
    expect(all).toContain("门禁本体在 GA");
    expect(all).toContain("等了 3m21s");
  });

  it("--diagnose：GA 回读还在跑 ⇒ 念「未取到终态」，不许把 CNB 侧的壳当绿", () => {
    const log: Array<string> = [];
    const running = {
      status: 200,
      data: {
        sn: "b1",
        status: "running",
        pipelinesStatus: {
          p0: {
            status: "running",
            stages: [
              { id: "prepare", name: "Prepare", status: "success", duration: 4202 },
              { id: "ga", name: "GA 回调结论回读", status: "start", duration: 201_265 },
            ],
          },
        },
      },
    };
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(running));
      }
      return ok("");
    };
    const code = runDiagnose({
      run,
      log: (s) => log.push(s),
      slug: "org/repo",
      cnbOk: true,
      sn: "b1",
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(log.join("\n")).toContain("GA 回读未取到终态");
  });

  /* ISSUE #6515：红在「GA 回调结论回读」那一格时，**判据 fail-closed 收工**与
   * **执行器自己跑挂**在平台读数上一模一样（同一个格名、同一个 `return code 2`），
   * 而下一动作是反的。这一段钉的是「--diagnose 把它们分开念」的接线。 */
  const GA_STAGE_STATUS = {
    status: 200,
    data: {
      status: "error",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          stages: [
            { duration: 1200, id: "prepare", name: "Prepare", status: "success" },
            {
              duration: 11_500,
              error: "任务执行失败，返回码：2, signal: -1",
              id: "stage-0",
              name: "GA 回调结论回读",
              status: "error",
            },
            { duration: 3000, id: "stage-1", name: "ESLint（零警告）", status: "error" },
          ],
          status: "error",
        },
      },
    },
  };

  it("--diagnose：回读格 fail-closed 收工 ⇒ 明说「不是执行器崩溃」，并指向真正的红格", () => {
    const log: Array<string> = [];
    const stageBody = {
      status: 200,
      data: {
        content: [
          "[ga-readout] 归属链三环全被读权挡回来了（403）",
          "[ga-readout] 结论：exit 2 —— 没判过（fail-closed：没等到结论不许合）",
        ],
        duration: 11_500,
        error: "任务执行失败，返回码：2, signal: -1",
      },
    };
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(GA_STAGE_STATUS));
      }
      if (args[1] === "get-build-stage") {
        /* 两格都要取：内容按格 id 分流。 */
        return ok(JSON.stringify(args.includes("stage-0") ? stageBody : { status: 200, data: {} }));
      }
      return ok("");
    };
    const code = runDiagnose({
      cnbOk: true,
      log: (s) => log.push(s),
      run,
      slug: "org/repo",
      sn: "cnb-kf1-1k9hjp6fn",
    });
    const text = log.join("\n");
    expect(text).toContain("fail-closed 收工");
    expect(text).toContain("不是执行器崩溃");
    expect(text).toContain("真正的代码红在别的格：ESLint（零警告）");
    /* 红仍是红：退码不看这段读数。 */
    expect(code).toBe(CODE.RED);
  });

  it("--diagnose：回读格正文里没有那句收工读数 ⇒ 念「更可能是自己跑挂了」", () => {
    const log: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(GA_STAGE_STATUS));
      }
      if (args[1] === "get-build-stage") {
        return ok(
          JSON.stringify(
            args.includes("stage-0")
              ? { data: { content: ["Error: boom", "    at main"] }, error: "返回码：2" }
              : { data: {} },
          ),
        );
      }
      return ok("");
    };
    const code = runDiagnose({
      cnbOk: true,
      log: (s) => log.push(s),
      run,
      slug: "org/repo",
      sn: "cnb-kf1-1k9hjp6fn",
    });
    expect(log.join("\n")).toContain("更可能是自己跑挂了");
    expect(code).toBe(CODE.RED);
  });
});

describe("被取消的那一跑：结论是「没有结论」，不是「CI 红」（ISSUE #2158 第 2 条）", () => {
  type CancelledFakeResult = {
    error: string | null;
    status: number;
    stderr: string;
    stdout: string;
  };
  const SHA = "d02ec96364d5f3713b77c91b0d3fe789878f1747";
  const ok = (stdout: string): CancelledFakeResult => ({
    status: 0,
    stdout,
    stderr: "",
    error: null,
  });

  /* 真形状（`cnb-lm1-1k5h1otqt`）：第二格被顶掉、第三格根本没跑，而**构建级**是
     `error` —— 平台把「被取消」写成「红」，这正是这一族要分开的那个混淆。 */
  const CANCELLED = {
    status: 200,
    data: {
      status: "error",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "cancel",
          stages: [
            { status: "success", name: "工作区出处", id: "stage-0" },
            { status: "cancel", name: "被顶掉的那格", id: "stage-1" },
            { status: "skipped", name: "下面那一格", id: "stage-2" },
          ],
        },
      },
    },
  };

  function io() {
    const log: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): CancelledFakeResult => {
      if (args[1] === "get-build-logs") {
        return ok(
          JSON.stringify({
            status: 200,
            data: {
              data: [{ sn: "b1", sha: SHA, event: "pull_request", createTime: "t" }],
            },
          }),
        );
      }
      if (args[1] === "get-build-status") {
        return ok(JSON.stringify(CANCELLED));
      }
      if (args[1] === "get-pull") {
        return ok(
          JSON.stringify({
            status: 200,
            data: {
              number: 7,
              mergeable_state: "mergeable",
              blocked_on: "",
              is_merged: false,
              state: "open",
            },
          }),
        );
      }
      return ok("");
    };
    return { log, run };
  }

  it("轮询那一格：状态是 cancelled，日志点名被顶掉的那一格与下面根本没跑的那几格", async () => {
    const f = io();
    const out = await pollUntilTerminal({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "org/repo",
      newSha: SHA,
      now: () => 0,
      sleep: () => undefined,
    });
    expect(out.stop).toBeNull();
    expect(out.buildState).toBe("cancelled");
    const all = f.log.join("\n");
    expect(all).toContain("被取消");
    expect(all).toContain("被顶掉的那格");
    expect(all).toContain("下面那一格");
  });

  it("判决那一格：退 2（没有结论），并且**不**说「CI 红」", () => {
    const f = io();
    const code = reportVerdict({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "org/repo",
      number: 7,
      buildState: "cancelled",
      buildSn: "b1",
    });
    expect(code).toBe(CODE.NOT_RUN);
    const all = f.log.join("\n");
    expect(all).toContain("被取消");
    expect(all).toContain("不要去查产物");
    expect(all).not.toContain("CI 红");
  });

  it("负控制：真红的那一跑仍然是红、仍然退 1（这一族的行为一个字没改）", () => {
    const f = io();
    const code = reportVerdict({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "org/repo",
      number: 7,
      buildState: "red",
      buildSn: "b1",
    });
    expect(code).toBe(CODE.RED);
    expect(f.log.join("\n")).toContain("CI 红");
  });
});

/**
 * 「PR 冲突 ⇒ 平台不跑 CI」的分型与念法（ISSUE #3083，活证据 PR #3075：解完 8 份冲突 push 后 CI 才起跑）。
 * 判四件：① `classifyPrMergeable` 三态各归各位（缺键 ≠ 冲突 ≠ 可合并，#3059）；② 出口话术一份，有基线点名、缺则占位。
 * ③ 判决格「没拿到终态」按冲突 / 缺键 / 可合并三种念法，同退码 2；④ 合并格只有正面读到冲突才退 2（没跑起来），否则维持红。
 */
describe("ISSUE #3083：冲突三态分型与判决 / 合并两格的念法", () => {
  const ok = (stdout: string): FakeResult => ({
    status: 0,
    stdout,
    stderr: "",
    error: null,
  });
  /** 只会答 `pulls get-pull` 的量具（判决 / 合并两格的冲突分型只需要这一问）。 */
  const pullIo = (pull: unknown) => {
    const log: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      if (cmd === "cnb" && args[1] === "get-pull") {
        return ok(JSON.stringify({ status: 200, data: pull }));
      }
      return ok("");
    };
    return { run, log };
  };
  const CONFLICT_PULL = {
    number: 7,
    mergeable_state: "conflict",
    blocked_on: "code_conflict",
    is_merged: false,
    state: "open",
  };
  const MERGEABLE_PULL = {
    number: 7,
    mergeable_state: "mergeable",
    blocked_on: "",
    is_merged: false,
    state: "open",
  };

  it("classifyPrMergeable：conflict / mergeable / 缺键三态各归各位", () => {
    expect(classifyPrMergeable({ mergeableState: "conflict", blockedOn: "" })).toBe("conflict");
    /* mergeable_state 还在算，但 blocked_on 已经点名冲突 ⇒ 仍是冲突（两个键任一命中）。 */
    expect(classifyPrMergeable({ mergeableState: "unknown", blockedOn: "code_conflict" })).toBe(
      "conflict",
    );
    expect(classifyPrMergeable({ mergeableState: "mergeable", blockedOn: "" })).toBe("mergeable");
    /* 缺键（readPullVerdict 归一为 "unknown"）/ 回读没跑起来 ⇒ unknown，不猜。 */
    expect(classifyPrMergeable({ mergeableState: "unknown", blockedOn: "" })).toBe("unknown");
    expect(classifyPrMergeable(null)).toBe("unknown");
  });

  it("conflictAdviceLines：基线在就点名基线；缺基线给占位，不猜远端名", () => {
    const withBase = conflictAdviceLines({ number: 3075, baseRef: "origin/master" }).join("\n");
    expect(withBase).toContain("git fetch origin && git merge origin/master");
    expect(withBase).toContain("PR #3075");
    expect(withBase).toContain("pnpm ship");
    const noBase = conflictAdviceLines({ number: 3075, baseRef: null }).join("\n");
    expect(noBase).toContain("<远端>/<主干>");
    expect(noBase).not.toContain("git merge origin/master");
  });

  it("判决格：没拿到终态 + PR 冲突 ⇒ 退 3，报冲突与出口，不念「排队」", () => {
    const f = pullIo(CONFLICT_PULL);
    const code = reportVerdict({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "x/y",
      number: 7,
      buildState: "unknown",
      buildSn: null,
      baseRef: "origin/master",
    });
    expect(code).toBe(CODE.CONFLICT);
    const all = f.log.join("\n");
    expect(all).toContain("与 base 冲突");
    expect(all).toContain("不是「还在排队」");
    expect(all).toContain("git fetch origin && git merge origin/master");
    expect(all).not.toContain("可能仍在排队");
  });

  it("判决格：没拿到终态 + mergeable_state 缺键 ⇒ 退 5 并照实念「取不到」，不猜排队", () => {
    const f = pullIo({ number: 7, is_merged: false, state: "open" });
    const code = reportVerdict({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "x/y",
      number: 7,
      buildState: "unknown",
      buildSn: null,
    });
    expect(code).toBe(CODE.READOUT_MISSING);
    const all = f.log.join("\n");
    expect(all).toContain("取不到");
    expect(all).not.toContain("可能仍在排队");
    expect(all).not.toContain("与 base 冲突");
  });

  it("判决格：没拿到终态 + 可合并 ⇒ 退 4 且明说「可能仍在排队」", () => {
    const f = pullIo(MERGEABLE_PULL);
    const code = reportVerdict({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "x/y",
      number: 7,
      buildState: "unknown",
      buildSn: null,
    });
    expect(code).toBe(CODE.CI_PENDING);
    expect(f.log.join("\n")).toContain("可能仍在排队");
  });

  it("合并格：CI 未绿 + PR 冲突 ⇒ 退 3（没跑起来 ≠ 失败），不是误导性的红", () => {
    const f = pullIo(CONFLICT_PULL);
    const code = mergeAndVerify({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "x/y",
      number: 7,
      frags: [],
      baseRef: "origin/master",
      up: { remote: "origin", base: "origin/master", source: "origin" },
      merge: true,
      buildState: "unknown",
    });
    expect(code).toBe(CODE.CONFLICT);
    const all = f.log.join("\n");
    expect(all).toContain("与 base 冲突");
    expect(all).not.toContain("CI 不是绿的");
  });

  it("合并格（负控制）：CI 红 + 可合并 ⇒ 维持退 1，并明说「CI 是红的」", () => {
    const f = pullIo(MERGEABLE_PULL);
    const code = mergeAndVerify({
      run: f.run,
      log: (s) => f.log.push(s),
      slug: "x/y",
      number: 7,
      frags: [],
      baseRef: "origin/master",
      up: { remote: "origin", base: "origin/master", source: "origin" },
      merge: true,
      buildState: "red",
    });
    expect(code).toBe(CODE.RED);
    expect(f.log.join("\n")).toContain("CI 是红的");
  });
});

/**
 * ISSUE #3465：合并验真读的「主干顶端」必须来自合并回执的 sha，不是刷新前的
 * `origin/master`。squash 合并回执与 git 服务端 ref 传播之间有窗口：窗口内本地那条
 * 远端跟踪引用仍指向上一笔，拿它查本轮净新增的碎片必然得 false ⇒ 把「合上了」
 * 读成红。这组用例把「按哪一笔查」「查不到时算不算红」两件事分别钉住。
 */
describe("ISSUE #3465：合并验真读的是合并后的那一笔提交", () => {
  const MERGE_SHA = "b7663a9b1234567890abcdef1234567890abcdef12";
  const ok = (stdout = ""): FakeResult => ({ status: 0, stdout, stderr: "", error: null });
  const cnbEnvelope = (data: unknown) => ok(JSON.stringify({ status: 200, data }));

  /** 只答合并那一段要问的几件事；`cat-file -e` 按参数形状分别给结论。 */
  function mergeIo(opts: {
    /** 合并提交对象在不在本地（模拟 ref 传播窗口）。 */
    commitLocal?: boolean;
    /** 首查碎片不在、复取后在（模拟 #3714 的 ref 传播窗口）。 */
    fragHitsAfterRefetch?: boolean;
    /** 碎片在不在合并提交里。 */
    fragInCommit?: boolean;
    /** PR 回读的 is_merged；缺键用 undefined。 */
    isMerged?: boolean | undefined;
    /** 合并回执给不给 sha。 */
    withSha?: boolean;
  }) {
    const log: Array<string> = [];
    const calls: Array<string> = [];
    let fragmentProbes = 0;
    const run = (cmd: string, args: Array<string>): FakeResult => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "merge-pull") {
        return cnbEnvelope({
          merged: true,
          ...(opts.withSha === false ? {} : { sha: MERGE_SHA }),
        });
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        /* 合并前的标题回读、合并后的验真回读共用这一问；给一份可合并 / 已合并的形状。 */
        return cnbEnvelope({
          number: 3464,
          mergeable_state: "mergeable",
          blocked_on: "",
          is_merged: opts.isMerged ?? true,
          state: "closed",
          title: "revert(ci): 撤掉 push 档受控造红探针 (#3464)",
          base: { ref: "refs/heads/master" },
        });
      }
      if (cmd === "git" && args[0] === "cat-file" && args[2]?.startsWith(MERGE_SHA)) {
        const spec = args[2];
        if (spec.endsWith("^{commit}")) {
          return opts.commitLocal === false ? { ...ok(), status: 1 } : ok();
        }
        fragmentProbes += 1;
        if (opts.fragHitsAfterRefetch === true && fragmentProbes === 1) {
          /* 首查落在传播窗口里：对象已在、引用/内容还在路上。 */
          return { ...ok(), status: 1 };
        }
        return opts.fragInCommit === false ? { ...ok(), status: 1 } : ok();
      }
      /* 旧引用一律判「查不到」：这一组就是要证明验真不再问它。 */
      if (cmd === "git" && args[0] === "cat-file" && args[2]?.includes("origin/master")) {
        return { ...ok(), status: 1 };
      }
      return ok();
    };
    return { run, log, calls };
  }

  const ctx = (f: ReturnType<typeof mergeIo>) => ({
    run: f.run,
    log: (s: string) => f.log.push(s),
    slug: "moon-read/comfy-app-t3",
    number: 3464,
    frags: ["changelog.d/3457-push-real-red-revert.md"],
    baseRef: "origin/master",
    up: { remote: "origin", base: "origin/master", source: "upstream" },
    merge: true,
    buildState: "green" as const,
    explicitTitle: "revert(ci): 撤掉 push 档受控造红探针",
  });

  it("合并提交对象已在本地、碎片在其中 ⇒ 退 0；且 cat-file 查的是 mergeSha，不是 origin/master", () => {
    const f = mergeIo({ commitLocal: true, fragInCommit: true, isMerged: true });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.GREEN);
    const all = f.log.join("\n");
    expect(all).toContain("合并提交可解析=true");
    expect(all).toContain("碎片在合并提交里=true");
    /* 钉住 #3465 的根因：验真那一查必须按合并回执的 sha 问，不许再问陈旧引用。 */
    const checks = f.calls.filter((c) => c.startsWith("git cat-file -e "));
    expect(checks.length).toBeGreaterThan(0);
    expect(checks.every((c) => c.includes(MERGE_SHA))).toBe(true);
    expect(checks.some((c) => c.includes("origin/master"))).toBe(false);
  });

  it("窗口内合并对象还没同步到本地 ⇒ 退 5「没有读数」，不把 is_merged=true 读成红", () => {
    const f = mergeIo({ commitLocal: false, isMerged: true });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.READOUT_MISSING);
    const all = f.log.join("\n");
    expect(all).toContain("合并提交可解析=false");
    expect(all).toContain("碎片在合并提交里=(未判定)");
    expect(all).toContain("还没同步到本检出");
    expect(all).toContain("不把「引用未刷新」读成「没合上」");
  });

  it("回执没给 sha ⇒ 同样没有测量对象，退 5 而不是红", () => {
    const f = mergeIo({ withSha: false, isMerged: true });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.READOUT_MISSING);
    expect(f.log.join("\n")).toContain("合并提交可解析=false");
  });

  it("对象在、碎片确实不在 ⇒ 退 1（真事实为红，这一格不因新口径被绕过）", () => {
    const f = mergeIo({ commitLocal: true, fragInCommit: false, isMerged: true });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.RED);
    const all = f.log.join("\n");
    expect(all).toContain("合并提交可解析=true");
    expect(all).toContain("碎片在合并提交里=false");
    /* #3714：判 false 时把比对对象与缺的路径念出来 —— 「没找到」要可归因
     * （本地滞后 / 传播窗口 ≠ 平台没落地）。 */
    expect(all).toContain("碎片验真比对对象：合并提交 b7663a9b");
    expect(all).toContain("changelog.d/3457-push-real-red-revert.md");
  });

  it("首查落在传播窗口（碎片暂时查不到）⇒ 复取一次再判，仍在 ⇒ 退 0（#3714）", () => {
    const f = mergeIo({
      commitLocal: true,
      fragHitsAfterRefetch: true,
      fragInCommit: true,
      isMerged: true,
    });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.GREEN);
    const all = f.log.join("\n");
    expect(all).toContain("复取主干后确认碎片都在合并提交里");
    expect(all).toContain("碎片在合并提交里=true");
    /* 复取那一次真的又 fetch 了一回：窗口内的第一眼不算结论。 */
    expect(f.calls.filter((c) => c === "git fetch origin master").length).toBe(2);
  });

  it("PR 回读 is_merged=false ⇒ 仍是红（平台明确说没合上，与窗口那一格分开）", () => {
    const f = mergeIo({ commitLocal: true, fragInCommit: true, isMerged: false });
    expect(mergeAndVerify(ctx(f))).toBe(CODE.RED);
  });

  it("is_merged 缺键 ⇒ 退 5，不按「没合上」落红（与 #3059 同一口径）", () => {
    const f = mergeIo({ commitLocal: true, fragInCommit: true, isMerged: undefined });
    /* 夹具的 `?? true` 会把 undefined 变成 true，这里直接覆盖 get-pull 的应答。 */
    const run = (cmd: string, args: Array<string>): FakeResult => {
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        return cnbEnvelope({
          number: 3464,
          mergeable_state: "mergeable",
          state: "closed",
          title: "t",
        });
      }
      return f.run(cmd, args);
    };
    expect(mergeAndVerify({ ...ctx(f), run })).toBe(CODE.READOUT_MISSING);
  });
});

describe("parseSlug：https 与 ssh 两种 origin 都要认", () => {
  it("取不到就回 null（不猜一个仓库名 —— 猜错会把 PR 开到别处）", () => {
    expect(parseSlug("https://cnb.cool/moon-read/comfy-app-t3")).toBe("moon-read/comfy-app-t3");
    expect(parseSlug("https://cnb.cool/moon-read/comfy-app-t3.git")).toBe("moon-read/comfy-app-t3");
    expect(parseSlug("git@cnb.cool:moon-read/comfy-app-t3.git")).toBe("moon-read/comfy-app-t3");
    expect(parseSlug("")).toBeNull();
    expect(parseSlug("https://cnb.cool/")).toBeNull();
  });
});

/**
 * 远端名与上游基线的推导。这版曾把 `origin` 写死在五处（`get-url origin` / `origin/master...HEAD` / `push -u origin` /
 * `fetch origin master` / `cat-file origin/master:<碎片>`），而本仓按硬规则 6 只有 `cnb` 一个远端 —— 五条全失败，
 * 且每一处都长得像「答案为空」：碎片那查拿到空串 ⇒ preflight 报「没有 changelog.d 碎片」⇒ `pnpm ship` 自第一次跑起就没工作过。
 */
describe("looksNewlineMangled：`pnpm run` 把 argv 里的换行改写成字面量这一格", () => {
  it(String.raw`认「没有真换行 + 带字面量 \n」这一形，其余一律不拦`, () => {
    // 实测形状：`pnpm ship --message "一行<换行>二行"` 到 node 手里成了一条
    // `一行\n二行`（真换行没了）；`pnpm exec node` 那条路径则保留真换行。
    expect(looksNewlineMangled(String.raw`标题\n\n正文一段\n正文二段`)).toBe(true);
    /* 真换行在 ⇒ 不是改写产物（`--message-file` 读出来的、`pnpm exec` 传进来的都是这形）。 */
    expect(looksNewlineMangled("标题\n\n正文")).toBe(false);
    // 普通单行不受影响 —— 判据必须只认那一形，别顺手多拦。
    expect(looksNewlineMangled("fix(a): 单行提交信息")).toBe(false);
    expect(looksNewlineMangled("")).toBe(false);
    expect(looksNewlineMangled(null)).toBe(false);
  });
});

describe("resolveUpstream：远端名与主干基线（两处都是每台克隆自己的事实）", () => {
  it("① 有上游就用上游 —— 这是 git 已经知道的事，不另推", () => {
    expect(resolveUpstream({ upstream: "cnb/master", remotes: ["cnb"] })).toEqual({
      remote: "cnb",
      base: "cnb/master",
      source: "upstream",
    });
    /* 带斜杠的分支名不能被截断（`cnb` + `release/2026-10`）。 */
    expect(resolveUpstream({ upstream: "cnb/release/2026-10", remotes: ["cnb"] }).base).toBe(
      "cnb/release/2026-10",
    );
  });

  it("② 没有上游但只有唯一远端 ⇒ 推 `<远端>/master`，并标明是推的", () => {
    const got = resolveUpstream({ upstream: "", remotes: ["cnb"] });
    expect(got).toEqual({
      remote: "cnb",
      base: "cnb/master",
      source: "sole-remote",
    });
    /* 推出来的东西必须读得出它是推的：默认分支不叫 master 时这一档会偏，
     * 而调用方靠「基线引用验不过」那一格把它抓住 —— 不是靠这里猜对。 */
    expect(got.source).not.toBe("upstream");
  });

  it("③ 多个远端且没有上游 ⇒ 回到 origin 的习惯；再没有就给 null", () => {
    expect(resolveUpstream({ upstream: null, remotes: ["origin", "gitee"] }).remote).toBe("origin");
    expect(resolveUpstream({ upstream: null, remotes: ["cnb", "gitee"] })).toEqual({
      remote: null,
      base: null,
      source: "none",
    });
    /* `null` 是「没有执行者」的入参，不是「基线是空字符串」——
     * 后者会让 `${base}...HEAD` 变成一条语法合法、语义全错的 git 命令。 */
    expect(resolveUpstream({ upstream: null, remotes: [] }).base).toBeNull();
  });

  it("④ 上游取的是「谁在跟踪」，不是「主干在哪」 —— 自跟踪必须退回主干", () => {
    /* `git push -u origin feat/x` 之后 `@{u}` = `cnb/feat/x`（分支自己在远端的副本）。
     * 拿它当基线 ⇒ `cnb/feat/x...HEAD` 恒空 ⇒ 碎片那一查报 0 份。这一档必须让位于
     * 「远端默认分支」那条事实。 */
    expect(
      resolveUpstream({
        upstream: "cnb/feat/x",
        remotes: ["cnb"],
        localBranch: "feat/x",
        remoteHead: "refs/remotes/cnb/master",
      }),
    ).toEqual({ remote: "cnb", base: "cnb/master", source: "remote-head" });

    /* 反过来：上游是**别的目标分支**（人显式设的，如往 release 线开 PR）时，
     * 那仍然是最贴事实的基线，不能被默认分支顶掉。 */
    expect(
      resolveUpstream({
        upstream: "cnb/release/2026-10",
        remotes: ["cnb"],
        localBranch: "feat/x",
        remoteHead: "refs/remotes/cnb/master",
      }).base,
    ).toBe("cnb/release/2026-10");

    /* 这台克隆没有 `refs/remotes/<远端>/HEAD`（手工 clone 常见）⇒ 只能推
     * `<远端>/master`，且来源要读得出是推的，不能冒充 `upstream`。 */
    const guessed = resolveUpstream({
      upstream: "cnb/feat/x",
      remotes: ["cnb"],
      localBranch: "feat/x",
      remoteHead: null,
    });
    expect(guessed.base).toBe("cnb/master");
    expect(guessed.source).not.toBe("upstream");

    /* 在 master 上自跟踪时，「基线 = 上游」本来就成立 —— 这一档不能把那条也顶掉，
     * 否则①那一档的真语义就没了。 */
    expect(
      resolveUpstream({
        upstream: "cnb/master",
        remotes: ["cnb"],
        localBranch: "master",
        remoteHead: "refs/remotes/cnb/master",
      }).base,
    ).toBe("cnb/master");
  });
});

describe("findPullForBranch：重跑不产生第二个 PR", () => {
  const LIST = {
    data: [
      { number: 2029, state: "open", head: { ref: "refs/heads/fix/a" } },
      { number: 2025, state: "open", head: { ref: "refs/heads/feat/b" } },
    ],
  };

  it("按 head.ref 命中；没有就回 null（⇒ 才去建）", () => {
    expect(findPullForBranch(LIST, "feat/b")).toBe(2025);
    expect(findPullForBranch(LIST, "feat/nope")).toBeNull();
    expect(findPullForBranch({}, "feat/b")).toBeNull();
    expect(findPullForBranch(null, "feat/b")).toBeNull();
  });
});

describe("findMergedPullForHeadSha：这一笔是不是已经随某条已合并的 PR 落过地（ISSUE #2250）", () => {
  /* 样本取**平台真实形状**（`list-pulls --state closed -v` 实测）：列表页没有 `merged`
   * 这一档，`closed` 里混着「合了」与「关了没合」，所以只认逐条 `is_merged`。 */
  const CLOSED = {
    data: [
      {
        number: 2237,
        state: "closed",
        is_merged: true,
        head: { ref: "refs/heads/fix/a", sha: "dd16f7ec" },
      },
      {
        number: 2244,
        state: "closed",
        is_merged: false,
        head: { ref: "refs/heads/fix/b", sha: "aa11bb22" },
      },
      {
        number: 2245,
        state: "closed",
        is_merged: true,
        head: { ref: "refs/heads/fix/c", sha: "cc33dd44" },
      },
    ],
  };

  it("sha 逐字相等且 `is_merged` 为真才算命中", () => {
    expect(findMergedPullForHeadSha(CLOSED, "dd16f7ec")).toBe(2237);
    /* 同一笔 sha 挂在别的分支上也算：判的是「这一笔进过主干」，不是「这条分支合过」。 */
    expect(findMergedPullForHeadSha(CLOSED, "cc33dd44")).toBe(2245);
  });

  it("三条反面各拦一种误读：关了没合 / sha 不同 / sha 为空", () => {
    /* is_merged=false 的那条 sha 就算撞上也不算 —— 列表状态词与「合了」是两件事。 */
    expect(findMergedPullForHeadSha(CLOSED, "aa11bb22")).toBeNull();
    expect(findMergedPullForHeadSha(CLOSED, "ff99ee88")).toBeNull();
    expect(findMergedPullForHeadSha(CLOSED, "")).toBeNull();
    expect(
      /* 故意喂非串（undefined）——判的就是「sha 缺席要落 null」。
         类型层不让直说，就地豁免这一格（B5 清账：文件级豁免收到行级）。 */
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
      findMergedPullForHeadSha(CLOSED, undefined as never),
    ).toBeNull();
  });

  it("信封形状：只给 HTTP `status` 不给 data 时不算命中（与「信封不等于终态」同一条）", () => {
    expect(findMergedPullForHeadSha({ status: 200 }, "dd16f7ec")).toBeNull();
    expect(findMergedPullForHeadSha(null, "dd16f7ec")).toBeNull();
    /* `data.data` 那一层嵌套（分页信封）也要认，否则整格恒为「没查到」。 */
    expect(
      findMergedPullForHeadSha(
        {
          data: { data: [{ number: 1, is_merged: true, head: { sha: "x" } }] },
        },
        "x",
      ),
    ).toBe(1);
  });
});

describe("findMergedPullForBranch：这条分支是不是已有已合并的历史 PR（ISSUE #3642）", () => {
  it("head.ref 同名且 is_merged 为真 ⇒ 命中那条 PR 号", () => {
    const closed = {
      data: [
        {
          number: 3640,
          state: "closed",
          is_merged: true,
          head: { ref: "refs/heads/fix/3632-io-panel", sha: "c5ced5fd" },
        },
      ],
    };
    expect(findMergedPullForBranch(closed, "fix/3632-io-panel")).toBe(3640);
  });

  it("三条反面各拦一种：关了没合 / 缺键 / 别的分支名都不算", () => {
    const closed = {
      data: [
        { number: 1, is_merged: false, head: { ref: "refs/heads/feat/x" } },
        { number: 2, state: "closed", head: { ref: "refs/heads/feat/x" } },
        { number: 3, is_merged: true, head: { ref: "refs/heads/feat/y" } },
      ],
    };
    expect(findMergedPullForBranch(closed, "feat/x")).toBeNull();
    expect(findMergedPullForBranch(closed, "feat/y")).toBe(3);
    expect(findMergedPullForBranch(closed, "feat/none")).toBeNull();
    expect(findMergedPullForBranch(closed, "")).toBeNull();
    expect(findMergedPullForBranch(null, "feat/x")).toBeNull();
  });
});

describe("findLandedPull：两档命中分开报 kind（sha 强证据 / ref 弱证据，ISSUE #3642）", () => {
  const okJson = (body: string): FakeResult => ({
    status: 0,
    stdout: body,
    stderr: "",
    error: null,
  });

  function scanIo(pages: Array<string>) {
    const calls: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      calls.push(args.join(" "));
      const page = Number(/--page (?<page>\d+)/.exec(args.join(" "))?.groups?.["page"] ?? "1");
      return okJson(pages[page - 1] ?? '{"status":200,"data":[]}');
    };
    return { run, calls };
  }

  it("sha 命中 ⇒ kind=sha（比同页的 ref 命中优先）", () => {
    const f = scanIo([
      '{"status":200,"data":[{"number":7,"is_merged":true,"head":{"ref":"refs/heads/fix/a","sha":"dd16f7ec"}}]}',
    ]);
    const landed = findLandedPull({
      run: f.run,
      slug: "o/r",
      headSha: "dd16f7ec",
      branch: "fix/a",
    });
    expect(landed).toMatchObject({ prNumber: 7, kind: "sha", unknownPr: null, ran: true });
  });

  it("sha 对不上但同名分支有已合并历史 PR ⇒ kind=branch（#3642 的那一形）", () => {
    const f = scanIo([
      '{"status":200,"data":[{"number":3640,"is_merged":true,"head":{"ref":"refs/heads/fix/a","sha":"c5ced5fd"}}]}',
    ]);
    const landed = findLandedPull({
      run: f.run,
      slug: "o/r",
      headSha: "3ea02903",
      branch: "fix/a",
    });
    expect(landed).toMatchObject({ prNumber: 3640, kind: "branch" });
  });

  it("closed 清单取不到 ⇒ ran=false（未判定，不撤销建 PR）", () => {
    const run = (_cmd: string, _args: Array<string>): FakeResult => ({
      status: 1,
      stdout: "boom",
      stderr: "",
      error: null,
    });
    const landed = findLandedPull({ run, slug: "o/r", headSha: "dd16f7ec", branch: "fix/a" });
    expect(landed).toMatchObject({ prNumber: null, kind: null, ran: false });
  });
});

describe("readPullVerdict：字段缺省时不抛，缺键走 unknown 三态（ISSUE #3059）", () => {
  it("缺 data / 缺字段都归一到安全默认", () => {
    expect(readPullVerdict(null)).toEqual({
      number: null,
      mergeableState: "unknown",
      blockedOn: "",
      isMerged: false,
      isMergedTri: "unknown",
      state: "unknown",
      /* squash 标题那一格（ISSUE #2806）要读的字段：缺省同样是安全默认（空串 ⇒
       * 推导退回 branch-first），不是 undefined 漏到标题里。 */
      title: "",
      /* 标题与 diffstat 的区间基线（ISSUE #3021）：`base.ref` 缺键给空串 ——
       * 调用方按「目标分支取不到」退回 upstream，不猜成主干。 */
      baseBranch: "",
      /* 源分支头的 sha（ISSUE #3811，--status 按 sha 归属 build 用）：缺键同样
       * 给空串 —— 调用方按「归属不了」处理，不猜 HEAD。 */
      headSha: "",
      /* 源分支名（--status 清单截断时按它核对落盘读数那条 PR）：缺键给空串。 */
      headBranch: "",
      /* 目标分支头的 sha（ISSUE #5475，「这枚 PR 还有没有内容」要拿它取 base 侧内容）：
       * 缺键给空串 ⇒ 调用方按「没有 base 读数」收，不猜 HEAD。 */
      baseSha: "",
      /* 平台「是否在 PR 详情里带了文件差异片段」：缺键按 false —— 差异不在手上时
       * 那格只能落 unknown，不冒充「零内容」。 */
      hasPatches: false,
    });
    expect(
      readPullVerdict({
        data: { number: 2027, is_merged: true, mergeable_state: "mergeable" },
      }).isMerged,
    ).toBe(true);
  });
});

describe("ISSUE #3059：is_merged / state 缺键三态分型（缺键 ≠ false）", () => {
  /* 平台应答间歇缺 is_merged / state 键：`=== true` 会把「没取到」读成「未合并 /
   * 没关成」。四种夹具：缺键、null、两键都在但值不同、确认真假值 —— 分型只有
   * merged / not_merged / unknown 三档，缺键一律 unknown 并给退 5 READOUT_MISSING。 */
  it("classifyIsMerged：true / false 确认值；缺键、null、非布尔 ⇒ unknown（不按 false）", () => {
    expect(classifyIsMerged(true)).toBe("merged");
    expect(classifyIsMerged(false)).toBe("not_merged");
    expect(classifyIsMerged(undefined)).toBe("unknown");
    expect(classifyIsMerged(null)).toBe("unknown");
    expect(classifyIsMerged("yes")).toBe("unknown");
    /* 两者都在但值不同：判读只认 is_merged 原值，不认状态词。 */
    expect(readPullVerdict({ data: { is_merged: true, state: "open" } }).isMergedTri).toBe(
      "merged",
    );
    expect(readPullVerdict({ data: { is_merged: false, state: "closed" } }).isMergedTri).toBe(
      "not_merged",
    );
    expect(readPullVerdict({ data: { state: "closed" } }).isMergedTri).toBe("unknown");
  });

  /* 走 main() 整链的三格（落地守卫 / 合并后回读 / 关单回读）依赖 fake + proofRoot，
   * 嵌在下方 main() 那一组里（同名 describe「ISSUE #3059 …走 main() 整链的三格」）。 */
  it("关单证明扫描：标题点名目标单子而那条 PR 的 is_merged 为 null ⇒ unknown 出口指到那条 PR", () => {
    /* 纯函数层：findMergedPullProofs 的 unknown 出口（缺键不是「没证明」）。 */
    const run = () => ({
      status: 0,
      stdout:
        '{"status":200,"data":[{"number":3101,"is_merged":null,"title":"fix(x): 那笔 (#3059)"}]}',
      stderr: "",
      error: null,
    });
    const out = findMergedPullProofs({ run, slug: "a/b", numbers: [3059], pages: 1 });
    expect(out.proofs.size).toBe(0);
    expect(out.unknown.get(3059)).toEqual({ prNumber: 3101 });
    /* 确认假值照旧只是「没证明」，不进 unknown。 */
    const runFalse = () => ({
      status: 0,
      stdout:
        '{"status":200,"data":[{"number":3101,"is_merged":false,"title":"fix(x): 那笔 (#3059)"}]}',
      stderr: "",
      error: null,
    });
    const outFalse = findMergedPullProofs({
      run: runFalse,
      slug: "a/b",
      numbers: [3059],
      pages: 1,
    });
    expect(outFalse.proofs.size).toBe(0);
    expect(outFalse.unknown.size).toBe(0);
  });

  it("findMergedPullForHeadSha：sha 相同而 is_merged 缺键 ⇒ 不命中、经 sink 报 unknownPr", () => {
    const sink: { unknownPr?: number | null } = {};
    expect(
      findMergedPullForHeadSha({ data: [{ number: 55, head: { sha: "aaa" } }] }, "aaa", sink),
    ).toBeNull();
    expect(sink.unknownPr).toBe(55);
    /* null 同型；确认 false 则不报 unknown（那是确凿的「没合」）。 */
    const sink2: { unknownPr?: number | null } = {};
    expect(
      findMergedPullForHeadSha(
        { data: [{ number: 56, is_merged: null, head: { sha: "aaa" } }] },
        "aaa",
        sink2,
      ),
    ).toBeNull();
    expect(sink2.unknownPr).toBe(56);
    const sink3: { unknownPr?: number | null } = {};
    expect(
      findMergedPullForHeadSha(
        { data: [{ number: 57, is_merged: false, head: { sha: "aaa" } }] },
        "aaa",
        sink3,
      ),
    ).toBeNull();
    expect(sink3.unknownPr).toBeUndefined();
  });
});

describe("planCommands：dry-run 打印的就是真跑时会执行的同一份 argv", () => {
  const st = {
    branch: "feat/x",
    sha: "abcdef1234567890",
    slug: "moon-read/comfy-app-t3",
    adds: ["src/a.ts"],
    hasMessage: true,
    merge: true,
    /* 远端名是**每台克隆机器自己的事实**（并行检出里实测见过 `cnb`，本检出是
     * `origin`，见 docs/audits/2026-10-12 R12-01），所以夹具故意给一个不是 `origin`
     * 的名字：计划里那一行必须用**解析出的**远端名 —— 写死 `origin` 时这一版在 push
     * 那一段就起不来，而 dry-run 照样打印得很漂亮：计划与执行两头都写着同一条错。 */
    remote: "cnb",
    baseBranch: "master",
  };

  it("逐条含命令本体，且平台调用一律带 -v（JSON 是唯一取数面）", () => {
    const plan = planCommands(st);
    expect(plan).toContain("git add -- src/a.ts");
    expect(plan).toContain("git push -u cnb feat/x");
    expect(plan.some((l) => l.includes("--base master --head feat/x"))).toBe(true);
    for (const line of plan.filter((l) => l.startsWith("cnb "))) {
      expect(line, `计划里这条 cnb 调用没带 -v：${line}`).toContain("-v");
    }
  });

  it("#3597 封闭暂存面那一读在计划里：只在给了 --add 时出现", () => {
    /* dry-run 是给人的第一份说明书。执行面在 `git add` 与 `git commit` 之间多了一次
     * 暂存清单的读，计划里不写它，读者就会以为这两个动作之间没有收口 —— 而那个收口
     * 正是 #3597 补上的东西。没给 `--add` 时那条路不判暂存面，计划里也不该有它。 */
    const withAdd = planCommands(st);
    expect(withAdd).toContain("git diff --cached --name-only -z");
    expect(withAdd.indexOf("git add -- src/a.ts")).toBeLessThan(
      withAdd.indexOf("git diff --cached --name-only -z"),
    );
    expect(withAdd.indexOf("git diff --cached --name-only -z")).toBeLessThan(
      withAdd.indexOf("git commit --message=<提交信息原文>"),
    );
    expect(planCommands({ ...st, adds: [] }).join("\n")).not.toContain("--cached");
  });

  it("#3619/#3676：--no-commit ⇒ 计划里没有 add / 暂存面 / commit，代之以一句跳过说明", () => {
    const plan = planCommands({ ...st, noCommit: true }).join("\n");
    expect(plan).not.toContain("git add -- src/a.ts");
    expect(plan).not.toContain("--cached");
    expect(plan).not.toContain("git commit --message=");
    expect(plan).toContain("--no-commit：跳过提交段");
    /* push 与平台段照旧：跳过的只是提交段，后面的链路原样走。 */
    expect(plan).toContain("git push -u cnb feat/x");
  });

  it("PR 处理人标签与独立回读成对出现，且只在配了留痕时进计划", () => {
    const plain = planCommands(st).join("\n");
    expect(plain).not.toContain("post-pull-labels");
    const withLabel = planCommands({ ...st, handle: "yuedu-win" }).join("\n");
    expect(withLabel).toContain("cnb pulls post-pull-labels");
    expect(withLabel).toContain("--labels 处理人:yuedu-win");
    // 回读不是可选步骤：只打不回读，dry-run 就把「回执即结论」教给读者。
    expect(withLabel).toContain("cnb pulls list-pull-labels");
    expect(withLabel.indexOf("post-pull-labels")).toBeLessThan(
      withLabel.indexOf("list-pull-labels"),
    );
  });

  it("领取 / 结束 / 列表三格只在各自旗标下进计划，且每条写动作后都有回读", () => {
    const plain = planCommands(st).join("\n");
    expect(plain).not.toContain("--claim");
    expect(plain).not.toContain("delete-issue-label");
    expect(plain).not.toContain("list-issues");

    const claim = planCommands({
      ...st,
      handle: "yuedu-win",
      claim: 2187,
    }).join("\n");
    expect(claim).toContain("cnb issues post-issue-labels");
    expect(claim).toContain("--labels 处理人:yuedu-win");
    expect(claim).toContain("--labels 参与人:yuedu-win");
    expect(claim).toContain("cnb issues post-issue-comment");
    // 两枚标签都打完才回读：两枚都看得见才念「已打上」。
    expect(claim.lastIndexOf("--labels 参与人:yuedu-win")).toBeLessThan(
      claim.lastIndexOf("get-issue"),
    );
    // 打标签与发评论之后各有一处独立回读（get-issue / list-issue-comments）。
    expect(claim.indexOf("post-issue-labels")).toBeLessThan(claim.lastIndexOf("get-issue"));
    expect(claim.indexOf("post-issue-comment")).toBeLessThan(
      claim.lastIndexOf("list-issue-comments"),
    );

    const release = planCommands({
      ...st,
      handle: "yuedu-win",
      release: 2188,
    }).join("\n");
    expect(release).toContain("cnb issues post-issue-comment");
    expect(release).toContain("cnb issues delete-issue-label");
    expect(release).toContain("--name 处理人:yuedu-win");
    // 先评论、再撤标签：反过来的顺序会把「结束」这句话丢掉。
    expect(release.indexOf("post-issue-comment")).toBeLessThan(
      release.indexOf("delete-issue-label"),
    );

    const list = planCommands({
      ...st,
      handle: "yuedu-win",
      claims: true,
    }).join("\n");
    expect(list).toContain("cnb issues list-issues");
    expect(list).toContain("--labels 处理人:yuedu-win");
    expect(list).toContain("--state open");
  });

  it("合并那一行只在 merge 为真时出现（默认不合并这条纪律的自证）", () => {
    expect(planCommands(st).some((l) => l.includes("merge-pull"))).toBe(true);
    expect(planCommands({ ...st, merge: false }).some((l) => l.includes("merge-pull"))).toBe(false);
  });

  it("建分支与清分支那两跳同样只在旗标下出现，且清分支的**回读**也在计划里", () => {
    /* 默认那份计划里两条都不该有 —— 「不给旗标就出现在计划里」意味着 dry-run 教的
     * 执行面比人请求过的大。 */
    const plain = planCommands(st).join("\n");
    expect(plain).not.toContain("git checkout -b");
    expect(plain).not.toContain("branch -D");
    const made = planCommands({ ...st, createBranch: "feat/new" }).join("\n");
    expect(made).toContain("git checkout -b feat/new");
    const cleaned = planCommands({ ...st, cleanBranch: true });
    expect(cleaned).toContain("git push cnb --delete feat/x");
    expect(cleaned).toContain("git ls-remote --heads cnb feat/x");
    expect(cleaned).toContain("git branch -D feat/x");
    expect(cleaned).toContain("git show-ref --verify --quiet refs/heads/feat/x");
    /* 远端名用解析出来的那个（夹具里是 cnb），写死 origin 就是两头一起错。 */
    expect(cleaned.join("\n")).not.toContain("origin --delete");
  });

  it("计划里的碎片那一查与执行面同形（取并的两条，不是那条已经没人跑的 ls-files）", () => {
    /* `planCommands` 是抄本，抄本会过期：#2034 把执行面从 `git ls-files changelog.d`
     * （数出整个目录 118 份 ⇒ 那条守卫恒真）改成「分支相对主干已提交的 ∪ 还没提交的」
     * 之后，计划里那一行还停在旧取数面上。dry-run 是给人的第一份说明书，
     * 它写着一件不存在的查询，就把错的取数面教给了读者。 */
    const plan = planCommands(st);
    expect(plan).toContain("git diff --name-only cnb/master...HEAD -- changelog.d");
    expect(plan).toContain("git status --porcelain -- changelog.d");
    expect(plan.join("\n")).not.toContain("git ls-files");
    /* 带斜杠的主干名（往 release 线开 PR）不能被拼成 `cnb/release`。 */
    expect(
      planCommands({
        ...st,
        remote: "cnb",
        baseBranch: "release/2026-10",
      }).some((l) => l.includes("git diff --name-only cnb/release/2026-10...HEAD")),
    ).toBe(true);
  });

  it("--diagnose / --new-issue 的计划各自只在自己的旗标下出现", () => {
    /* 默认那份计划里两格都不该有：`--diagnose` 是额外读的一格，`--new-issue` 是
     * 伸手建单 —— 出现在默认计划里，dry-run 教的执行面就比人请求的大。 */
    const plain = planCommands(st).join("\n");
    expect(plain).not.toContain("get-build-stage");
    expect(plain).not.toContain("create-issue");

    expect(planCommands({ ...st, diagnose: true }).join("\n")).toContain(
      "cnb build get-build-stage",
    );
    const made = planCommands({
      ...st,
      handle: "yuedu-win",
      newIssue: true,
    }).join("\n");
    expect(made).toContain("cnb issues create-issue");
    expect(made).toContain("--labels 提单人:yuedu-win");
    // 标签只能建完之后按（create-issue --labels 实测不落地）。
    expect(made.indexOf("create-issue")).toBeLessThan(made.indexOf("post-issue-labels"));
    expect(made.indexOf("post-issue-labels")).toBeLessThan(made.indexOf("get-issue"));
  });

  it("#3965：--fetch-issue 的三条读命令只在它的旗标下进计划", () => {
    const plain = planCommands(st).join("\n");
    expect(plain).not.toContain("get-imgs");
    const plan = planCommands({ ...st, fetchIssue: 3965 }).join("\n");
    expect(plan).toContain("cnb issues get-issue --repo moon-read/comfy-app-t3 --number 3965 -v");
    expect(plan).toContain("cnb issues list-issue-comments");
    expect(plan).toContain("cnb issues get-imgs");
  });

  it("对账：计划里的「模块+工具」对 ⇄ 源码里真实调用的，必须同集合", () => {
    /* `planCommands` 是命令清单的第二份抄本 —— 正是要避免的形态，故与真执行面逐条对账：任何一侧新增/改名
     * 而另一侧没跟，这条就红。只比「模块 + 工具」对（参数值含 `<tmp>` / `…` 占位，逐字比会脆）。取数面是
     * `scripts/ship*.mjs` 整族 + `ci-build-readout.mjs`（`--diagnose` 与它共用取数）：只读单份会抓 0 条 ⇒ 两侧空集恒绿，前置断言拦这个。 */
    /* #3930 起 ship 族归入 `scripts/ship/`，`ci-build-readout.mjs` 归入 `scripts/ci/`：
     * 取数面按域目录各取一份再拼接，过滤口径不变。 */
    const scriptsDir = path.resolve(__dirname, "../scripts");
    const shipDir = path.join(scriptsDir, "ship");
    /* `ship-ga-logs-cnb.mjs` 是 `--gh-logs`（与主流程互斥的单件动作）的站内读回层：
     * 它的 cnb 调用不进主流程的 `--dry-run` 计划（那一条由 `runGhLogs` 自己念），
     * 所以不在这本「计划 ⇄ 执行」账的提取面里。排除它而不是给它编一条不会拨的
     * 旗标 —— 后者正是这条判据要防的「两处各写一遍」。 */
    const src = [
      ...readdirSync(shipDir)
        .filter((f) => /^ship.*\.mjs$/.test(f) && f !== "ship-ga-logs-cnb.mjs")
        .map((f) => `ship/${f}`),
      "ci/ci-build-readout.mjs",
    ]
      .map((f) => readFileSync(path.join(scriptsDir, f), "utf8"))
      .join("\n");
    /** 从 `cnbJson(run, ["pulls", "post-pull", …])` 里抽出前两个字符串。 */
    const called = new Set<string>();
    for (const m of src.matchAll(
      /cnbJson\(run,\s*\[\s*"(?<module>\w+)"\s*,\s*"(?<tool>[\w-]+)"/g,
    )) {
      called.add(`${m.groups?.["module"] ?? ""} ${m.groups?.["tool"] ?? ""}`);
    }
    const planned = new Set<string>();
    /* 两个显式动作**都拨上**才是「源码里可能伸手的全部集合」：`--merge` 与
     * `--close-issue` 各自的命令都只在对应旗标下进计划（默认那份是子集）。
     * 只拨一个的话，另一格新增的调用会在这条对账里被漏看 —— 而这条对账的存在
     * 理由恰恰是「计划与执行两头一起错时没人响」。`--diagnose` / `--new-issue`
     * 与领取那三格同理：它们的读 / 写命令只在各自旗标下出现。 */
    for (const line of planCommands({
      ...st,
      merge: true,
      closeIssue: true,
      handle: "yuedu-win",
      claim: 2187,
      release: 2188,
      claims: true,
      newIssue: true,
      comment: true,
      diagnose: true,
      prBodyFile: true,
      fetchIssue: 3965,
      screenshotReply: 5191,
      status: true,
    })) {
      const m = /^cnb (?<module>\w+) (?<tool>[\w-]+)/.exec(line);
      if (m) {
        planned.add(`${m.groups?.["module"] ?? ""} ${m.groups?.["tool"] ?? ""}`);
      }
    }
    // 前置断言：提取本身要真的抓到东西（正则写漂会让两侧都成空集、于是恒绿）。
    expect(called.size, "从源码里一条 cnb 调用都没抽到 ⇒ 提取正则坏了").toBeGreaterThan(0);
    expect(planned).toEqual(called);
  });
});

describe("deriveTitle：PR 标题与主干那一行该取自哪一笔", () => {
  it("① 分支相对主干的第一笔非常规提交 —— 合并节点与补碎片那一笔都不算", () => {
    /* 实测代价（主干上留着两条坏行）：标题取 `git log -1 --pretty=%s`，于是
     * 「先把 master 合进来再 `pnpm ship --merge`」把主干那一行写成
     * `Merge branch 'master' into fix/…`（#2057），而「最后补一笔碎片」把它写成
     * `docs(changelog): 碎片按合流后的实际落地面重写`（#2055）——
     * 两条都不描述这次变更，squash 之后读者只能看到一个与内容无关的标题。 */
    expect(
      deriveTitle({
        subjects: ["fix(ship): 主体的那一笔", "docs(changelog): 补碎片", "test: 加一条反向样本"],
        head: "Merge branch 'master' into fix/x",
      }),
    ).toEqual({ title: "fix(ship): 主体的那一笔", source: "branch-first" });
  });

  it("② 人显式给的 `--title` 压过一切推导", () => {
    expect(
      deriveTitle({
        subjects: ["fix(a): 一笔"],
        head: "fix(a): 一笔",
        explicit: "feat(b): 这整条 PR 是一件更大的事",
      }),
    ).toEqual({
      title: "feat(b): 这整条 PR 是一件更大的事",
      source: "flag",
    });
  });

  it("③ 分支上没有非常规提交时退回 HEAD，两处都空就是空 —— 不许编一个", () => {
    expect(deriveTitle({ subjects: [], head: "fix(c): 只有这一笔" })).toEqual({
      title: "fix(c): 只有这一笔",
      source: "head",
    });
    /* `subjects` 里塞合并节点是调用方的责任（`--no-merges`），这里不重复判；
     * 但两处都取不到时必须交回空串 —— 空标题会被调用方按「没跑起来」处理，
     * 而不是把 `--title ""` 发给平台建出一个没有标题的 PR。 */
    expect(deriveTitle({ subjects: [], head: "" })).toEqual({
      title: "",
      source: "none",
    });
    expect(deriveTitle({ subjects: ["  "], head: "" })).toEqual({
      title: "",
      source: "none",
    });
  });

  it("ISSUE #2806：复用平台上改过标题的 PR ⇒ 平台现标题插到 branch-first 之前", () => {
    /* 优先级是 `--title` > **平台现标题** > branch-first：平台上那条标题是最新的人意图，
     * 而 branch-first 只描述**第一笔**提交。给 `--title` 时平台那个仍要退位（人以显式旗标为准）。 */
    expect(
      deriveTitle({
        subjects: ["fix(ship): 第一笔"],
        head: "fix(ship): 第一笔",
        platform: "feat(ship): 评审后改的方向",
      }),
    ).toEqual({
      title: "feat(ship): 评审后改的方向",
      source: "platform",
    });
    expect(
      deriveTitle({
        subjects: ["fix(ship): 第一笔"],
        head: "fix(ship): 第一笔",
        explicit: "feat(x): 人给的",
        platform: "feat(ship): 平台上那版",
      }),
    ).toEqual({ title: "feat(x): 人给的", source: "flag" });
    /* 平台那个没给到 / 是空串 ⇒ 照原样退回 branch-first，不是退回 none。 */
    expect(
      deriveTitle({
        subjects: ["fix(ship): 第一笔"],
        head: "fix(ship): 第一笔",
        platform: "  ",
      }),
    ).toEqual({ title: "fix(ship): 第一笔", source: "branch-first" });
  });
});

describe("buildPullBody：只搬量到的事实，不生成会被复核的因果句", () => {
  it("碎片标题与 diffstat 进正文", () => {
    const body = buildPullBody({
      root: process.cwd(),
      fragments: ["changelog.d/0-nonexistent-for-test.md"],
      diffstat: " 1 file changed",
    });
    expect(body).toContain("changelog.d/0-nonexistent-for-test.md");
    expect(body).toContain("1 file changed");
  });

  it("配了留痕 ⇒ 正文开头一行粗体署名；没配 ⇒ 写「未配」而不是编一个名字", () => {
    const withHandle = buildPullBody({
      root: process.cwd(),
      fragments: [],
      diffstat: " 1 file changed",
      handle: "yuedu-win",
    });
    expect(withHandle.startsWith("**[评论人：yuedu-win]**\n\n")).toBe(true);
    const without = buildPullBody({
      root: process.cwd(),
      fragments: [],
      diffstat: " 1 file changed",
    });
    expect(without.startsWith("**[评论人：未配]**\n\n")).toBe(true);
    expect(without).not.toContain("yuedu-win");
    // 正文里不出现旧的 `dev:` 形态：那一维已经拆成「提单人 / 处理人」两个角色。
    expect(withHandle).not.toContain("dev:");
  });

  it("负控制：正文里不许出现 check-commit-claims 会拿事实复核的那三种句式", () => {
    // ①「§x.y 照旧保留」②「<path> 一个字没动」③「N 处…收到 0」。
    // 脚本没跑过那些判据，写出来就是**未经验证的声明**进了历史。
    const body = buildPullBody({
      root: process.cwd(),
      fragments: ["changelog.d/0-x.md"],
      diffstat: " 3 files changed",
    });
    for (const banned of ["照旧保留", "一个字没动", "收到 0", "收到0", "没动"]) {
      expect(body, `正文里出现了未经验证的声明句式：${banned}`).not.toContain(banned);
    }
  });
});

/** 碎片正文照录进 PR 正文（ISSUE #3360）：PR 概览页要能直接看到「具体改了什么」。 */
describe("buildPullBody：碎片原文照录 + 字节量降级", () => {
  const root = fragRoot({
    "3360-a.md":
      "## Added\n\n- **改了 A**：根因是 X，动了 `src/a.ts`。\n- 用例：tests/a.test.ts 两条全绿。\n",
    "3360-b.md": "## Fixed\n\n- **修了 B**：证据是 Y。\n",
    "3360-empty.md": "## Changed\n",
  });

  it("fragmentBody：去掉首行段落标题，正文按盘上原样；读不到回空串", () => {
    expect(fragmentBody(root, "changelog.d/3360-a.md")).toBe(
      "- **改了 A**：根因是 X，动了 `src/a.ts`。\n- 用例：tests/a.test.ts 两条全绿。",
    );
    expect(fragmentBody(root, "changelog.d/3360-empty.md")).toBe("");
    expect(fragmentBody(root, "changelog.d/不存在.md")).toBe("");
  });

  it("盘上真有碎片 ⇒ 正文里出现片段原文（不只是文件名与段落标题）", () => {
    const body = buildPullBody({
      root,
      fragments: ["changelog.d/3360-a.md"],
      diffstat: " 1 file changed",
    });
    expect(body).toContain("## 碎片原文（照录 `changelog.d/`");
    expect(body).toContain("> - **改了 A**：根因是 X，动了 `src/a.ts`。");
    expect(body).toContain("> - 用例：tests/a.test.ts 两条全绿。");
    expect(body).toContain(
      "> 本段由 `pnpm ship` 拼装，内容全部是它当场量到的事实（碎片标题、碎片原文与 diffstat）。",
    );
    // 首行标题只在「清单」那一行出现，原文节里不重复贴一遍。
    expect(body.split("## Added").length - 1).toBe(1);
  });

  it("没有可贴的碎片正文 ⇒ 输出与旧形态逐字节相同", () => {
    const old = [
      "**[评论人：未配]**",
      "",
      "## 本 PR 带的变更碎片（`changelog.d/`）",
      "",
      "- `changelog.d/3360-empty.md` → ## Changed",
      "",
      "## 改动量（`git diff --stat` 对 PR 的目标分支）",
      "",
      "```",
      " 1 file changed",
      "```",
      "",
      "> 本段由 `pnpm ship` 拼装，内容全部是它当场量到的事实（碎片标题与 diffstat）。",
      "> 判断、读数与因果请写在下面的正文里 —— 脚本不代写；开头那行「评论人」只是这一跑的留痕，不是对正文的判断背书。",
      "",
    ].join("\n");
    expect(
      buildPullBody({
        root,
        fragments: ["changelog.d/3360-empty.md"],
        diffstat: " 1 file changed",
      }),
    ).toBe(old);
  });

  it("capFragmentBodies：按整份贴满预算，列出的 + 省略的 === 总份数，省略要念出来", () => {
    const many = Array.from({ length: 9 }, (_, i) => `changelog.d/3360-${i}.md`);
    // 每份约 1200 字节，9 份共约 10.8KB > 5KB 预算 ⇒ 减半后保留 4 份（不截断半份）。
    const manyRoot = fragRoot(
      Object.fromEntries(
        many.map((f) => [f.split("/").at(-1) ?? f, `## Added\n\n${"字".repeat(400)}\n`]),
      ),
    );
    const capped = capFragmentBodies({ root: manyRoot, fragments: many }, 5000);
    expect(capped.total).toBe(9);
    expect(capped.listed + capped.omitted).toBe(capped.total);
    expect(capped.listed).toBeGreaterThan(0);
    expect(capped.listed).toBeLessThan(9);
    expect(capped.note).toContain(`另有 ${capped.omitted} 份`);
  });

  it("长度按 UTF-8 字节判：纯中文碎片不会因 `.length` 低估而顶穿上限", () => {
    const bigRoot = fragRoot({ "3360-cn.md": `## Added\n\n${"中文".repeat(20_000)}\n` });
    const body = buildPullBody({
      root: bigRoot,
      fragments: ["changelog.d/3360-cn.md"],
      diffstat: Array.from({ length: 50 }, (_, i) => ` f${i}.ts | 1 +`).join("\n"),
    });
    expect(body.length).toBeLessThan(PULL_BODY_LIMIT + 1); // 字符数看着很小
    expect(Buffer.byteLength(body, "utf8")).toBeLessThanOrEqual(PULL_BODY_LIMIT);
    expect(Buffer.byteLength(body, "utf8")).toBeGreaterThan(0);
  });

  it("碎片原文预算减到 0 仍装不下 ⇒ 不贴原文、也不冒充「已贴」", () => {
    const hugeRoot = fragRoot({ "3360-huge.md": `## Added\n\n${"x".repeat(200)}\n` });
    const body = buildPullBody({
      root: hugeRoot,
      fragments: ["changelog.d/3360-huge.md"],
      diffstat: " 1 file changed",
      // 注入一份自己就顶穿上限的人写正文：两处摘要都减到 0 也装不下
      userBody: `## 正文\n\n${"字".repeat(PULL_BODY_LIMIT)}`,
    });
    expect(body).not.toContain("## 碎片原文");
    expect(body).toContain("## 本 PR 带的变更碎片");
  });

  it("FRAGMENT_BODY_BUDGET 与 capFragmentBodies 的缺省值同源（账本口径）", () => {
    // 缺省预算就是那份常量：改了常量而忘了账本，check-gate-thresholds 会红。
    expect(FRAGMENT_BODY_BUDGET).toBeGreaterThan(0);
    expect(FRAGMENT_BODY_BUDGET).toBeLessThan(PULL_BODY_LIMIT);
  });
});

/**
 * PR 正文的摘要性（ISSUE #2248）。#2231 改动面 2673 个文件，`git diff --stat` 原样贴进正文 = 166324 字节，超过
 * 平台硬上限 65535 ⇒ 建 PR 被拒（`errcode 2000003`），而屏幕只念「响应里没有 PR 号 ⇒ 没跑起来」，看不出是正文
 * 太长 —— 红的形态与被判对象毫无关系。所以 diffstat 只能是摘要。
 */
describe("PR 正文：diffstat 是摘要而不是清单，改动面再大也不许顶穿上限（ISSUE #2248）", () => {
  const ok = (stdout: string): FakeResult => ({
    status: 0,
    stdout,
    stderr: "",
    error: null,
  });

  /** 造一份 `git diff --stat` 的形状：N 行逐文件明细，末行是总数（顺序与 git 一致）。 */
  const statText = (n: number) =>
    [
      ...Array.from({ length: n }, (_, i) => `  docs/generated/x${i}.md | 1 +`),
      ` ${n} files changed, ${n} insertions(+)`,
    ].join("\n");

  /** 直调 `createOrReusePull` 的量具：记下每一次命令，以及交给 `mkTmp` 的那份正文。
   *  `openPullsPages` 给**开放清单**的逐页读数（下标 0 = 第 1 页），页号取自请求里的
   *  `--page N`（ISSUE #2964：复用判定必须翻页，量具得能按页给不同的答案）。 */
  function pullHarness(
    env: {
      /** closed 清单的分页（落地判定那一格用；#3642 的分支形守卫样本）。 */
      closedPullsPages?: Array<string>;
      echoBody?: boolean;
      /** `echoBody` 时平台回读的 `base.ref`（默认主干；栈式用例给父分支）。 */
      echoBodyBase?: string;
      /** 平台上**已有**的正文（复用路径没给 `--pr-body-file` 时，get-pull 回读拿它）。 */
      existingBody?: string;
      /** 平台上**已有**的标题（复用路径的标题回读比对用；#3629）。 */
      existingTitle?: string;
      /** `git fetch` 退非 0 且 stdout 无可解析内容 —— 引用可能过期那一格。 */
      fetchFail?: boolean;
      getPull?: FakeResult;
      /** 首拉就取不到（stdout 里没有可解析 JSON）—— `scanPullPages` 的 `ran=false` 那一格。 */
      openPullsFail?: boolean;
      openPullsPages?: Array<string>;
      /** 覆盖 io 里的 `explicitTitle`（默认「fix(x): 一句话说得完」；#3629 的标题用例用）。 */
      overrideExplicitTitle?: string | null;
      patchPull?: FakeResult;
      postPull?: FakeResult;
      /** 平台落库时对正文的改写（ISSUE #3655：上传图片的相对链接 → 绝对地址）。 */
      rewriteBody?: (body: string) => string;
      stat?: string;
      /** 目标分支的远端跟踪引用在本地解析不到（`rev-parse --verify` 退非 0）。 */
      targetRefMissing?: boolean;
    } = {},
  ) {
    const calls: Array<string> = [];
    const bodies: Array<string> = [];
    const heard: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      const key = args.join(" ");
      calls.push(`${cmd} ${key}`);
      if (cmd === "cnb" && key.includes("list-pulls")) {
        if (env.openPullsFail === true && key.includes("--state open")) {
          /* 平台没答：`cnbJson` 只认 stdout 里的 `{`，不给 JSON 就是「取不到」。 */
          return { status: 1, stdout: "boom", stderr: "list-pulls failed", error: null };
        }
        if (env.openPullsPages && key.includes("--state open")) {
          const page = Number(/--page (?<page>\d+)/.exec(key)?.groups?.["page"] ?? "1");
          return ok(env.openPullsPages[page - 1] ?? '{"status":200,"data":[]}');
        }
        if (env.closedPullsPages && key.includes("--state closed")) {
          const page = Number(/--page (?<page>\d+)/.exec(key)?.groups?.["page"] ?? "1");
          return ok(env.closedPullsPages[page - 1] ?? '{"status":200,"data":[]}');
        }
        return ok('{"status":200,"data":[]}');
      }
      if (env.fetchFail === true && cmd === "git" && key.startsWith("fetch")) {
        return { status: 1, stdout: "", stderr: "network down", error: null };
      }
      if (
        env.targetRefMissing === true &&
        cmd === "git" &&
        key.includes("rev-parse") &&
        key.includes("cnb/feat/parent")
      ) {
        return { status: 1, stdout: "", stderr: "", error: null };
      }
      if (cmd === "cnb" && key.includes("patch-pull")) {
        return env.patchPull ?? ok('{"status":200,"data":{}}');
      }
      if (cmd === "cnb" && key.includes("get-pull")) {
        if (env.echoBody) {
          /* 平台形状：目标分支在 `base.ref`，标题在 `title`，正文在 `body`。回读拿到的就是刚
           * `mkTmp` 落过的那一份 —— 与真平台「写什么读什么」同形；`rewriteBody`
           * 模拟平台对正文内容的改写（图片链接绝对化，ISSUE #3655）。 */
          const echoed = bodies.at(-1) ?? env.existingBody ?? "";
          return ok(
            JSON.stringify({
              status: 200,
              data: {
                number: 2649,
                title: env.existingTitle ?? "fix(x): 一句话说得完",
                base: { ref: env.echoBodyBase ?? "refs/heads/master" },
                mergeable_state: "mergeable",
                blocked_on: "",
                is_merged: false,
                state: "open",
                body: env.rewriteBody ? env.rewriteBody(echoed) : echoed,
              },
            }),
          );
        }
        /* 不给就回空（回读没跑起来）—— 正好也是「按未知处理、不拦」的夹具（#3083）。 */
        return env.getPull ?? ok("");
      }
      if (cmd === "cnb" && key.includes("post-pull")) {
        return env.postPull ?? ok('{"status":201,"data":{"number":3002}}');
      }
      if (cmd === "git" && key.startsWith("diff --stat")) {
        return ok(env.stat ?? "");
      }
      return ok("");
    };
    const io = {
      run,
      log: (s: string) => heard.push(s),
      mkTmp: (_name: string, text: string) => {
        bodies.push(text);
        return "C:/tmp/comfy-ship-tmp/body";
      },
      root: process.cwd(),
      slug: "x/y",
      branch: "feat/big",
      frags: ["changelog.d/0-x.md"],
      baseRef: "cnb/master",
      baseBranch: "master",
      explicitTitle:
        env.overrideExplicitTitle === undefined
          ? "fix(x): 一句话说得完"
          : env.overrideExplicitTitle,
      handle: null,
    };
    return { calls, bodies, heard, io };
  }

  describe("readListTotalPages：平台清单规模读数的三种形状与缺键回落（ISSUE #4768）", () => {
    it("顶层 totalPages 直接认", () => {
      expect(readListTotalPages({ status: 200, data: [], totalPages: 3 })).toBe(3);
    });
    it("header.x-cnb-total + pageSize 推页数", () => {
      expect(readListTotalPages({ data: [], header: { "x-cnb-total": "41" }, pageSize: 20 })).toBe(
        3,
      );
    });
    it("顶层 total + pageSize 推页数", () => {
      expect(readListTotalPages({ data: [], total: 40, pageSize: 20 })).toBe(2);
    });
    it("缺键 / 非法值一律回落 null（缺键不等于没有更多）", () => {
      expect(readListTotalPages({ status: 200, data: [] })).toBeNull();
      expect(readListTotalPages({ data: [], totalPages: 0 })).toBeNull();
      expect(readListTotalPages({ data: [], totalPages: "3" })).toBeNull();
      expect(readListTotalPages(null)).toBeNull();
    });
  });

  it("capDiffstat 对账：列出的 + 省略的 === 逐行明细总数，且总计数行永远留下", () => {
    const big = capDiffstat(statText(3000), 40);
    expect(big.total).toBe(3000);
    expect(big.listed + big.omitted).toBe(big.total);
    expect(big.omitted).toBe(2960);
    // 裁的是逐行明细，不是「这次动了多少」那一行 —— 被裁之后它是读者唯一的量。
    expect(big.text.split("\n")).toContain(" 3000 files changed, 3000 insertions(+)");
    expect(big.note).toContain("另有 2960 条未列出");
    const small = capDiffstat(" a.ts | 1 +\n b.ts | 2 +-\n 2 files changed, 1 insertion(+)");
    expect(small.omitted).toBe(0);
    expect(small.note, "没裁却念「被裁了」就是量具说谎").toBe("");
    expect(small.text).toContain("a.ts");
  });

  it("正文长度与改动面无关：3000 行的 diffstat 发出去的正文仍在上限之内", () => {
    const { calls, bodies, io } = pullHarness({ stat: statText(3000) });
    const out = createOrReusePull(io);
    expect(out.number).toBe(3002);
    expect(calls.some((c) => c.includes("post-pull"))).toBe(true);
    expect(bodies.length, "正文必须经 mkTmp 落一次，否则断的是空串").toBe(1);
    const [body = ""] = bodies;
    expect(body.length).toBeLessThan(PULL_BODY_LIMIT);
    // 省略必须被说出来：省了多少条、为什么，以及去哪里看全量。
    expect(body).toContain("前 40 条");
    expect(body).toContain("另有 2960 条未列出");
    expect(body).toContain(" 3000 files changed");
  });

  it("小改动面原样进正文，不出现「未列出」那句话", () => {
    const { bodies, io } = pullHarness({
      stat: " a.ts | 1 +\n b.ts | 2 +-\n 2 files changed, 1 insertion(+)",
    });
    createOrReusePull(io);
    expect(bodies[0]).toContain("a.ts | 1 +");
    expect(bodies[0]).not.toContain("未列出");
  });

  it("封顶之后仍然装不下（碎片清单自己就顶穿上限）⇒ 一次 post-pull 都不发，并念出「不建 PR」", () => {
    /* 这一格证明的是「减半」真的在承重：不是「40 条大概够用」的乐观假设。
     * 碎片清单不在裁剪面里（少列一份碎片就等于漏报这次带了什么），所以它自己超长时
     * 唯一诚实的出口是**不发**，并把已经量到的上限念出来。 */
    const frags = Array.from({ length: 900 }, (_, i) => `changelog.d/${"z".repeat(80)}${i}.md`);
    const { calls, bodies, heard, io } = pullHarness({ stat: statText(3000) });
    const out = createOrReusePull({ ...io, frags });
    expect(
      calls.some((c) => c.includes("post-pull")),
      "超上限还发给平台，拿到的是一条 400 而不是一个结论",
    ).toBe(false);
    expect(bodies).toEqual([]);
    expect(out.number).toBeFalsy();
    const all = heard.join("\n");
    expect(all).toContain("不建 PR");
    expect(all).toContain(String(PULL_BODY_LIMIT));
  });

  it("平台给的拒绝（errcode / errmsg）单独念一行，不靠响应原文那个字符窗口", () => {
    const { heard, io } = pullHarness({
      postPull: {
        status: 0,
        stdout:
          '{"status":400,"data":{"errcode":2000003,"errmsg":"body length exceeded the limit 65,535"}}',
        stderr: "",
        error: null,
      },
    });
    const out = createOrReusePull(io);
    expect(out.number).toBeFalsy();
    const all = heard.join("\n");
    expect(all).toContain("平台给的拒绝：errcode=2000003");
    expect(all).toContain("body length exceeded the limit 65,535");
    expect(all).toContain("没有 PR 号");
  });

  it("复用按页扫：目标 PR 被挤出第一页也认得到（ISSUE #2964），且复用了就不许再建", () => {
    const others = Array.from(
      { length: 20 },
      (_, i) => `{"number":${3000 - i},"head":{"ref":"refs/heads/feat/other-${i}"}}`,
    );
    const { calls, heard, io } = pullHarness({
      openPullsPages: [
        `{"status":200,"data":[${others.join(",")}]}`,
        /* 平台真实形状：`head.ref = "refs/heads/<分支名>"`（裸分支名比对会全条落空）。 */
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(2649);
    expect(calls.some((c) => c.includes("--state open") && c.includes("--page 2"))).toBe(true);
    expect(
      calls.some((c) => c.includes("post-pull")),
      "复用命中还发 post-pull，长出来的就是第二条 PR",
    ).toBe(false);
    /* 命中那一格不许念「没读到」/「撞上界」—— 那两句只在**没命中**时才成立。 */
    const all = heard.join("\n");
    expect(all).not.toContain("可能撞 409");
    expect(all).not.toContain("无法判断是否已有 PR");
  });

  it("平台明确还有下一页（totalPages>1）时，第一页不满页大小也要继续翻（ISSUE #4768）", () => {
    /* #4768 现场：目标 PR #4762 是这条分支的开放 PR，被排序挤到第 2 页；平台第一页只返回
     * 2 条（< 页大小 20），旧判据「不满页 ⇒ 到顶」当场 break，判成「没有开放 PR」并新建了
     * #4767 —— 而 #4762 一直 open、CI 全绿。平台响应里明明带 totalPages/total 说还有更多，
     * 终止判据必须信它，只有缺键时才回落「不足页 ⇒ 到顶」。 */
    const { calls, io } = pullHarness({
      openPullsPages: [
        /* 第一页不满 20 条，但平台明确 totalPages=3 —— 旧判据在这里错误 break。 */
        JSON.stringify({
          status: 200,
          data: [
            { number: 4770, head: { ref: "refs/heads/feat/other-a" } },
            { number: 4769, head: { ref: "refs/heads/feat/other-b" } },
          ],
          total: 3,
          totalPages: 3,
        }),
        /* 目标 PR 在第 2 页（同样只 1 条，但 totalPages 说后面还有）。 */
        JSON.stringify({
          status: 200,
          data: [{ number: 4762, head: { ref: "refs/heads/feat/big" } }],
          total: 3,
          totalPages: 3,
        }),
        JSON.stringify({
          status: 200,
          data: [{ number: 4760, head: { ref: "refs/heads/feat/other-c" } }],
          total: 3,
          totalPages: 3,
        }),
      ],
    });
    const out = createOrReusePull(io);
    expect(out.number, "必须复用第 2 页那条开放 PR，而不是新建").toBe(4762);
    expect(
      calls.some((c) => c.includes("--state open") && c.includes("--page 2")),
      "第一页不满也必须翻到第 2 页",
    ).toBe(true);
    expect(
      calls.some((c) => c.includes("post-pull")),
      "复用命中还发 post-pull，长出来的就是第二条 PR（#4767 现场）",
    ).toBe(false);
  });

  it("翻页撞上界：5 页 / 100 条仍未命中 ⇒ 明念上界与 409 风险，且仍走建 PR（ISSUE #2964）", () => {
    /* 上界是 5 页 × 20 条（`LIST_MAX_PAGES` / `LIST_PAGE_SIZE`）。开放 PR 超过 100 条时，
     * 目标 PR 可能永远扫不到 —— 这条缺陷的原始形态会回来。行为不变（照旧建 PR，平台 409
     * 是最后一道防线），但屏幕必须能自证「这一格已经扫到上界、不是确实没有」。 */
    const pages = Array.from({ length: 5 }, () =>
      JSON.stringify({
        status: 200,
        data: Array.from({ length: 20 }, (_, i) => ({
          number: 4000 - i,
          head: { ref: `refs/heads/feat/other-${i}` },
        })),
      }),
    );
    const { calls, heard, io } = pullHarness({ openPullsPages: pages });
    const out = createOrReusePull(io);
    expect(out.number).toBe(3002);
    const openCalls = calls.filter((c) => c.includes("list-pulls") && c.includes("--state open"));
    expect(openCalls.length, "页界是 5 页，第 6 页一次都不该发").toBe(5);
    expect(
      calls.some((c) => c.includes("post-pull")),
      "撞上界后仍要能建 PR",
    ).toBe(true);
    const all = heard.join("\n");
    expect(all).toContain("已扫 5 页 / 100 条仍未命中");
    expect(all).toContain("可能撞 409");
  });

  it("开放清单一页都取不到 ⇒ 明念「无法判断是否已有 PR」且仍继续建 PR（ISSUE #2964）", () => {
    /* 「取不到」不等于「没有」：缺读数不新增结论，也不撤销结论 —— 照旧往下走。
     * 挡住这一跳会让一次平台抖动直接停掉 ship，而 409 本来就会在真正重复时露头。 */
    const { calls, heard, io } = pullHarness({ openPullsFail: true });
    const out = createOrReusePull(io);
    expect(out.number).toBe(3002);
    expect(calls.some((c) => c.includes("post-pull"))).toBe(true);
    const all = heard.join("\n");
    expect(all).toContain("无法判断是否已有 PR（不等于没有）");
    expect(all).not.toContain("可能撞 409");
  });

  it("翻页扫满仍没见着这条分支 ⇒ 落回「建」那一支（翻页不许把建 PR 的路堵死）", () => {
    const others = Array.from(
      { length: 20 },
      (_, i) => `{"number":${3000 - i},"head":{"ref":"refs/heads/feat/other-${i}"}}`,
    );
    const { calls, io } = pullHarness({
      openPullsPages: [`{"status":200,"data":[${others.join(",")}]}`],
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(3002);
    expect(calls.some((c) => c.includes("post-pull"))).toBe(true);
  });

  it("ISSUE #3083：建 PR 后立即回读 —— 冲突 ⇒ stop=3 CONFLICT，念读数与出口（平台不会派生 CI）", () => {
    /* 活证据 PR #3075 的形状：建出来的那一刻 mergeable_state 就是 conflict。 */
    const { heard, io } = pullHarness({
      getPull: ok(
        '{"status":200,"data":{"number":3002,"mergeable_state":"conflict","blocked_on":"code_conflict","is_merged":false,"state":"open"}}',
      ),
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(3002);
    expect(out.stop).toBe(CODE.CONFLICT);
    const all = heard.join("\n");
    expect(all).toContain("mergeable_state=conflict");
    expect(all).toContain("平台不会为这条 PR 派生 CI");
    /* 出口点名这份检出的基线（量具的 baseRef 是 cnb/master），不许念成「排队」。 */
    expect(all).toContain("git fetch cnb && git merge cnb/master");
    expect(all).toContain("pnpm ship");
    expect(all).not.toContain("可能仍在排队");
  });

  it("ISSUE #3083：复用路径同样回读 —— 开放 PR 冲突 ⇒ stop=3 CONFLICT", () => {
    const { heard, io } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      getPull: ok(
        '{"status":200,"data":{"number":2649,"mergeable_state":"conflict","blocked_on":"","is_merged":false,"state":"open"}}',
      ),
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(2649);
    expect(out.stop).toBe(CODE.CONFLICT);
    expect(heard.join("\n")).toContain("平台不会为这条 PR 派生 CI");
  });

  it("ISSUE #3083（负控制）：可合并 ⇒ stop:null；回读没跑起来 ⇒ 按未知不拦（缺读数不新增结论）", () => {
    const good = pullHarness({
      getPull: ok(
        '{"status":200,"data":{"number":3002,"mergeable_state":"mergeable","blocked_on":"","is_merged":false,"state":"open"}}',
      ),
    });
    const goodOut = createOrReusePull(good.io);
    expect(goodOut.stop).toBeNull();
    expect(good.heard.join("\n")).toContain("mergeable_state=mergeable");
    expect(good.heard.join("\n")).not.toContain("派生 CI");

    /* 量具默认 get-pull 回空串 ⇒ cnbJson 取不到 ⇒ 按「未知」念一句，stop:null。 */
    const unread = pullHarness({});
    const unreadOut = createOrReusePull(unread.io);
    expect(unreadOut.number).toBe(3002);
    expect(unreadOut.stop).toBeNull();
    expect(unread.heard.join("\n")).toContain("按「未知」处理，不拦");
  });

  it("--pr-body-file：不给旗标 ⇒ 输出与旧形态逐字节相同（回归断言）", () => {
    /* 这一条钉的是「不给旗标 ⇒ 行为与现在**逐字**相同」：把整篇输出写成字面量，
     * 任何一处排版（多一个空行、少一句尾巴）动了，都会在这里红。 */
    const expected = [
      "**[评论人：未配]**",
      "",
      "## 本 PR 带的变更碎片（`changelog.d/`）",
      "",
      "",
      "## 改动量（`git diff --stat` 对 PR 的目标分支）",
      "",
      "```",
      " 1 file changed",
      "```",
      "",
      "> 本段由 `pnpm ship` 拼装，内容全部是它当场量到的事实（碎片标题与 diffstat）。",
      "> 判断、读数与因果请写在下面的正文里 —— 脚本不代写；开头那行「评论人」只是这一跑的留痕，不是对正文的判断背书。",
      "",
    ].join("\n");
    const noFlag = buildPullBody({
      root: process.cwd(),
      fragments: [],
      diffstat: " 1 file changed",
    });
    expect(noFlag).toBe(expected);
    expect(noFlag, "缺省值与显式 null 必须是同一支").toBe(
      buildPullBody({
        root: process.cwd(),
        fragments: [],
        diffstat: " 1 file changed",
        userBody: null,
      }),
    );
  });

  it("--pr-body-file：人写的正文在前、自动事实段在后，中间有分隔线", () => {
    const userBody = "## 根因\n\n读数：这一格此前只有碎片清单。\n";
    const body = buildPullBody({
      root: process.cwd(),
      fragments: ["changelog.d/0-x.md"],
      diffstat: " 1 file changed",
      handle: "yuedu-win",
      userBody,
    });
    expect(body.startsWith("**[评论人：yuedu-win]**\n\n## 根因")).toBe(true);
    expect(body).toContain("\n\n---\n\n");
    expect(body).toContain("以下为 `pnpm ship` 自动拼装的事实段");
    expect(body.indexOf("## 根因")).toBeLessThan(body.indexOf("## 本 PR 带的变更碎片"));
    /* 尾巴要改成「上面」：注入之后「下面的正文」已经没有正文了。 */
    expect(body).toContain("写在**上面那份正文**里");
    expect(body).not.toContain("写在下面的正文里");
  });

  it("mentionsCloses：只认整词 Closes（Refs / encloses 不算）", () => {
    expect(mentionsCloses("Closes #123")).toBe(true);
    expect(mentionsCloses("closes #1")).toBe(true);
    expect(mentionsCloses("Refs #123\n\n不关单")).toBe(false);
    expect(mentionsCloses("encloses #1")).toBe(false);
    expect(mentionsCloses("")).toBe(false);
  });

  it("建 PR：--pr-body-file 的正文与自动事实段都进 post-pull 的正文文件", () => {
    const { calls, bodies, io } = pullHarness();
    const out = createOrReusePull({ ...io, prBody: "## 根因\n\n读数：注入正文。" });
    expect(out.number).toBe(3002);
    expect(calls.some((c) => c.includes("post-pull"))).toBe(true);
    const [body = ""] = bodies;
    expect(body).toContain("## 根因");
    expect(body).toContain("## 本 PR 带的变更碎片");
    expect(body.indexOf("## 根因")).toBeLessThan(body.indexOf("## 本 PR 带的变更碎片"));
  });

  it("复用 PR + --pr-body-file：整篇更新经 patch-pull 写入，回读一致 ⇒ stop:null", () => {
    const { calls, bodies, heard, io } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      echoBody: true,
    });
    const out = createOrReusePull({ ...io, prBody: "## 改动\n\n读数：复用这一跳要把正文换掉。" });
    expect(out.number).toBe(2649);
    expect(out.stop).toBeNull();
    expect(calls.some((c) => c.includes("patch-pull"))).toBe(true);
    expect(
      calls.some((c) => c.includes("post-pull")),
      "复用命中还发 post-pull 会长出第二条 PR",
    ).toBe(false);
    expect(bodies.length).toBe(1);
    expect(bodies[0]).toContain("## 改动");
    expect(heard.join("\n")).toContain("正文已更新并回读一致");
  });

  it("#3629：复用 PR 未给 --pr-body-file ⇒ 自动事实段仍刷新，标记前的人写内容原样保留", () => {
    const existing = [
      "**[评论人：yuedu-win]**",
      "",
      "人写的正文（平台上手工补过的也算）。",
      "",
      "---",
      "",
      "> 以下为 `pnpm ship` 自动拼装的事实段（碎片清单 + diffstat），不是上面那份正文的一部分。",
      "",
      "## 本 PR 带的变更碎片（`changelog.d/`）",
      "",
      "- `changelog.d/0-x.md` → ## Added",
      "",
      "## 改动量（`git diff --stat` 对 PR 的目标分支）",
      "",
      "```",
      "1 file changed",
      "```",
    ].join("\n");
    const { calls, bodies, io, heard } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      echoBody: true,
      existingBody: existing,
      stat: "3 files changed, 12 insertions(+)",
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(2649);
    expect(out.stop).toBeNull();
    expect(calls.some((c) => c.includes("patch-pull") && c.includes("--body-file"))).toBe(true);
    const [body = ""] = bodies;
    /* 人写部分（含平台上手工补的内容）原样保留；自动事实段是这一跑现量的。 */
    expect(body).toContain("人写的正文（平台上手工补过的也算）。");
    expect(body).toContain("3 files changed, 12 insertions(+)");
    expect(body).not.toContain("1 file changed");
    expect(heard.join("\n")).toContain("自动事实段已刷新");
  });

  it("#3629：复用 PR 现正文没有自动事实段标记 ⇒ 不动正文并念出原因", () => {
    const { calls, bodies, io, heard } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      echoBody: true,
      existingBody: "纯手工写的正文（平台上改的）",
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(2649);
    expect(out.stop).toBeNull();
    expect(calls.some((c) => c.includes("patch-pull") && c.includes("--body-file"))).toBe(false);
    expect(bodies, "正文没动就不该有落盘").toEqual([]);
    expect(heard.join("\n")).toContain("正文未刷新");
  });

  it("#3629：复用 PR 给了 --title ⇒ patch-pull 更新标题并独立回读", () => {
    const { calls, io, heard } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      echoBody: true,
      existingTitle: "fix(x): 一句话说得完（含拖入字体文件）",
      overrideExplicitTitle: "fix(x): 一句话说得完（含拖入字体文件）",
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(2649);
    expect(out.stop).toBeNull();
    expect(calls.some((c) => c.includes("--title") && c.includes("含拖入字体文件"))).toBe(true);
    expect(heard.join("\n")).toContain("标题已按 --title 更新并回读一致");
  });

  it("#3629：复用 PR 未给 --title ⇒ 念「标题未刷新」，不再两头沉默", () => {
    const { calls, io, heard } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      echoBody: true,
      overrideExplicitTitle: null,
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(2649);
    expect(out.stop).toBeNull();
    expect(calls.some((c) => c.includes("--title"))).toBe(false);
    expect(heard.join("\n")).toContain("标题未刷新");
  });

  it("复用 PR 带图正文：平台把图片相对链接改写成绝对地址后回读仍一致 ⇒ stop:null（ISSUE #3655）", () => {
    const rel = "/-/imgs/issues/1/a/img.png";
    const { calls, io } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      echoBody: true,
      rewriteBody: (b) => b.replaceAll(rel, `https://cnb.cool/moon-read/comfy-app-t3${rel}`),
    });
    const out = createOrReusePull({ ...io, prBody: `![](${rel})` });
    expect(out.number).toBe(2649);
    expect(out.stop).toBeNull();
    expect(calls.some((c) => c.includes("patch-pull"))).toBe(true);
  });

  it("复用 PR 回写后回读不一致 ⇒ stop=1（有写入但没落地是红，不是「没跑起来」）", () => {
    const { io } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      getPull: ok(
        '{"status":200,"data":{"number":2649,"base":{"ref":"refs/heads/master"},"mergeable_state":"mergeable","body":"上一跑的旧正文"}}',
      ),
    });
    const out = createOrReusePull({ ...io, prBody: "## 新正文" });
    expect(out.number).toBe(2649);
    expect(out.stop).toBe(CODE.RED);
  });

  it("复用 PR 回读缺 body 键 ⇒ stop=2（没有落地证明，不当作「没落地」）", () => {
    const { io } = pullHarness({
      openPullsPages: [
        '{"data":[{"head":{"ref":"refs/heads/feat/big"},"number":2649}],"status":200}',
      ],
      getPull: ok(
        '{"status":200,"data":{"number":2649,"base":{"ref":"refs/heads/master"},"mergeable_state":"mergeable"}}',
      ),
    });
    const out = createOrReusePull({ ...io, prBody: "## 新正文" });
    expect(out.number).toBe(2649);
    expect(out.stop).toBe(CODE.NOT_RUN);
  });

  it("--pr-body-file 自己就顶穿上限 ⇒ 一次写入都不发，并念出正文自己的长度", () => {
    const { calls, bodies, heard, io } = pullHarness();
    const huge = `## 正文\n\n${"x".repeat(PULL_BODY_LIMIT)}`;
    const out = createOrReusePull({ ...io, prBody: huge });
    expect(out.number).toBeFalsy();
    expect(calls.some((c) => c.includes("post-pull"))).toBe(false);
    expect(bodies).toEqual([]);
    const all = heard.join("\n");
    expect(all).toContain("超过上限");
    // 平台拒的是 UTF-8 字节数，不是字符数（中文按字节算，ISSUE #3360 同款口径）。
    expect(all).toContain(`--pr-body-file\` ${Buffer.byteLength(huge, "utf8")} 字节`);
  });

  it("readPullCreateError：只认 errcode / errmsg 这两个键名，成功响应一律回 null", () => {
    expect(
      readPullCreateError({
        status: 400,
        data: {
          errcode: 2_000_003,
          errmsg: "body length exceeded the limit 65,535",
        },
      }),
    ).toEqual({
      errcode: "2000003",
      errmsg: "body length exceeded the limit 65,535",
    });
    expect(readPullCreateError({ status: 201, data: { number: 3002 } })).toBeNull();
    // 没有 errcode 的旧形状不猜：那一格仍由响应原文转述，不由这里编一个理由。
    expect(readPullCreateError({ status: 400, data: { message: "title invalid" } })).toBeNull();
    expect(readPullCreateError(null)).toBeNull();
  });

  /* ── #4318：建 PR 响应取号认两种来源 ──────────────────────────────────
   * 成功取 data.number；409「已有开放 PR」取 data.errparam.number。旧版只认前者，
   * list-pulls 抖动时误判无 PR、真去建、撞 409，号在响应里却退 2。 */
  it("readCreatedPullNumber：成功取 data.number，409 已有开放 PR 取 errparam.number（#4318）", () => {
    expect(readCreatedPullNumber({ status: 201, data: { number: 3002 } })).toEqual({
      number: 3002,
      via: "created",
    });
    const already = {
      status: 409,
      data: {
        errcode: PR_ALREADY_OPEN_ERRCODE,
        errmsg: "there is already have open pull from refs/heads/x into refs/heads/master",
        errparam: { number: 4316 },
      },
    };
    expect(readCreatedPullNumber(already)).toEqual({ number: 4316, via: "duplicate" });
    // errcode 数字字符串也认（平台两种形态都出现过）。
    expect(
      readCreatedPullNumber({
        status: 409,
        data: { errcode: String(PR_ALREADY_OPEN_ERRCODE), errparam: { number: "4316" } },
      }),
    ).toEqual({ number: 4316, via: "duplicate" });
  });

  it("readCreatedPullNumber：别的 errcode / 缺 errparam / 非数字号一律取不到，不猜（#4318）", () => {
    // 别的拒绝（如 body too long）即使带 errparam.number 也不许当成 PR 号。
    expect(
      readCreatedPullNumber({
        status: 400,
        data: { errcode: 2_000_003, errparam: { number: 9999 } },
      }),
    ).toEqual({ number: null, via: null });
    // errcode 对、但 errparam 缺号 / 号不是正整数。
    expect(
      readCreatedPullNumber({ status: 409, data: { errcode: PR_ALREADY_OPEN_ERRCODE } }),
    ).toEqual({ number: null, via: null });
    expect(
      readCreatedPullNumber({
        status: 409,
        data: { errcode: PR_ALREADY_OPEN_ERRCODE, errparam: { number: "abc" } },
      }),
    ).toEqual({ number: null, via: null });
    // 信封形状不对 / 空响应。
    expect(readCreatedPullNumber(null)).toEqual({ number: null, via: null });
    expect(readCreatedPullNumber({ status: 409 })).toEqual({ number: null, via: null });
  });

  it("建 PR 撞 409 已有开放 PR ⇒ 复用那个号继续走，不落 exit 2（#4318）", () => {
    /* 复现 issue 现场：list-pulls 抖动没读到开放清单 ⇒ 走建 PR ⇒ 平台 409 拒绝，
     * 号在 errparam.number 里。旧版把这一格判 exit 2；现在应复用 #4316。 */
    const { heard, io } = pullHarness({
      openPullsFail: true,
      closedPullsPages: ['{"status":200,"data":[]}'],
      postPull: {
        status: 0,
        stdout: JSON.stringify({
          status: 409,
          data: {
            errcode: PR_ALREADY_OPEN_ERRCODE,
            errmsg:
              "there is already have open pull from refs/heads/feat/big into refs/heads/master",
            errparam: { number: 4316 },
          },
        }),
        stderr: "",
        error: null,
      },
    });
    const out = createOrReusePull(io);
    expect(out.number).toBe(4316);
    expect(out.stop, "复用了就不该再收口为没跑起来").toBeNull();
    const all = heard.join("\n");
    expect(all).toContain("已有开放 PR #4316");
    expect(all).toContain("复用，不重建");
    expect(all).not.toContain("没有 PR 号");
    expect(all, "复用不是本次新建，不许念「已建」").not.toContain("✓ 已建 PR #4316");
    // 别的拒绝（body too long）仍照旧退 2 —— 409 复用不能放宽到所有错误响应。
    const bad = pullHarness({
      openPullsFail: true,
      closedPullsPages: ['{"status":200,"data":[]}'],
      postPull: {
        status: 0,
        stdout: JSON.stringify({
          status: 400,
          data: { errcode: 2_000_003, errmsg: "body length exceeded", errparam: { number: 9999 } },
        }),
        stderr: "",
        error: null,
      },
    });
    const badOut = createOrReusePull(bad.io);
    expect(badOut.number).toBeFalsy();
    expect(badOut.stop).not.toBeNull();
    expect(bad.heard.join("\n")).toContain("没有 PR 号");
  });

  it("栈式复用正文：diffstat 跟平台 base.ref，不是本地 upstream（ISSUE #3021）", () => {
    /* 复用那一跳拿的是平台上这条 PR 的 `base.ref`（父分支）。正文里的 diffstat 若按
     * 本地 upstream（`cnb/master`）算，就会把父分支整段算进「本 PR 改了哪些文件」。 */
    const { calls, heard, io } = pullHarness({
      echoBody: true,
      echoBodyBase: "refs/heads/feat/parent",
      openPullsPages: [
        '{"status":200,"data":[{"number":2649,"head":{"ref":"refs/heads/feat/big"},"base":{"ref":"refs/heads/master"}}]}',
      ],
      stat: " a.ts | 1 +\n 1 file changed, 1 insertion(+)",
    });
    const out = createOrReusePull({ ...io, prBody: "人工正文" });
    expect(out.number).toBe(2649);
    const diff = calls.find((c) => c.includes("diff --stat")) ?? "";
    expect(diff).toBe("git diff --stat cnb/feat/parent...HEAD");
    expect(diff).not.toContain("cnb/master");
    const fetchAt = calls.findIndex((c) => c === "git fetch cnb feat/parent");
    expect(fetchAt).toBeGreaterThan(-1);
    expect(fetchAt).toBeLessThan(calls.findIndex((c) => c.includes("diff --stat")));
    expect(heard.join("\n")).toContain("本地 upstream 是 cnb/master，不是目标分支");
    expect(calls.some((c) => c.includes("patch-pull"))).toBe(true);
  });

  it("平台 base.ref 解析不到 ⇒ 退回 upstream 并明念「没有跟随 base.ref」（ISSUE #3021）", () => {
    const { calls, heard, io } = pullHarness({
      echoBody: true,
      echoBodyBase: "refs/heads/feat/parent",
      openPullsPages: [
        '{"status":200,"data":[{"number":2649,"head":{"ref":"refs/heads/feat/big"},"base":{"ref":"refs/heads/master"}}]}',
      ],
      targetRefMissing: true,
    });
    const out = createOrReusePull({ ...io, prBody: "人工正文" });
    expect(out.number).toBe(2649);
    const diff = calls.find((c) => c.includes("diff --stat")) ?? "";
    expect(diff, "目标分支解析不到时应退回本地基线").toBe("git diff --stat cnb/master...HEAD");
    const all = heard.join("\n");
    expect(all).toContain("在本地解析不到");
    expect(all).toContain("这一格没有跟随 PR 的 base.ref");
    expect(calls.some((c) => c.includes("patch-pull"))).toBe(true);
  });

  it("fetch 没跑起来但引用可用 ⇒ 念「可能过期 / 建议重跑」，不阻断正文更新（ISSUE #3021）", () => {
    const { calls, heard, io } = pullHarness({
      echoBody: true,
      fetchFail: true,
      openPullsPages: [
        '{"status":200,"data":[{"number":2649,"head":{"ref":"refs/heads/feat/big"},"base":{"ref":"refs/heads/master"}}]}',
      ],
    });
    const out = createOrReusePull({ ...io, prBody: "人工正文" });
    expect(out.number).toBe(2649);
    const all = heard.join("\n");
    expect(all).toContain("这份引用可能过期");
    expect(all).toContain("别人 force-push / 本地久未 fetch");
    expect(all).toContain("标题与 diffstat 可能跨到别人的提交");
    expect(all).toContain("建议重跑");
    expect(
      calls.some((c) => c.includes("patch-pull")),
      "念风险不等于阻断写入",
    ).toBe(true);
  });
});

describe("ship 阶段 0：`.env` 缺键的读数与启动器同一份实现（ISSUE #2215）", () => {
  it("缺键时念 `pnpm env:init`，且不改退码", async () => {
    /* CI 的「受影响用例」格设了 `SKIP_ENV_VALIDATION=1`（`.cnb.yml`），而 `envInitHint()`
     * 按设计在该变量在场时整格静默 —— 不清掉它，这条验的就不是接线而是「跳过时不出声」。
     * 用例自己收起再还原，别让读数取决于跑在谁的机器上。 */
    const savedSkip = process.env["SKIP_ENV_VALIDATION"];
    delete process.env["SKIP_ENV_VALIDATION"];
    const rootDir = mkdtempSync(path.join(os.tmpdir(), "ship-preflight-env-"));
    fs.writeFileSync(path.join(rootDir, ".env"), "BETTER_AUTH_SECRET=abc\n", "utf8");
    fs.writeFileSync(
      path.join(rootDir, ".env.example"),
      'BETTER_AUTH_SECRET=""\nCOMFYAPP_DEV_HANDLE=""\n',
      "utf8",
    );
    const logs: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      const key = args.join(" ");
      if (cmd === "git" && key === "rev-parse --abbrev-ref HEAD") {
        return { status: 0, stdout: "feat/x\n", stderr: "", error: null };
      }
      if (cmd === "git" && key === "rev-parse HEAD") {
        return { status: 0, stdout: "abc1234\n", stderr: "", error: null };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    try {
      const res = await runPreflightStage({
        run,
        log: (l: string) => logs.push(l),
        relay: () => undefined,
        opt: parseArgs([]),
        root: rootDir,
        up: { remote: "origin", base: "master", source: "remote-head" },
        baseRef: null,
        baseBranch: "master",
        slug: "moon-read/comfy-app-t3",
        cnbOk: true,
        handle: null,
        readInstances: () => Promise.resolve({ running: false }),
        platform: "linux",
      });
      const text = logs.join("\n");
      expect(text).toContain("环境配置提醒");
      expect(text).toContain("COMFYAPP_DEV_HANDLE");
      expect(text).toContain("pnpm env:init");
      // 读数不改结论：baseRef 取不到仍按原判据落 5（读数缺失，#3083 码表化前是 2）。
      expect(res.action).toBe("finish");
      expect(res.codes).toContain(CODE.READOUT_MISSING);
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
      if (savedSkip === undefined) {
        delete process.env["SKIP_ENV_VALIDATION"];
      } else {
        process.env["SKIP_ENV_VALIDATION"] = savedSkip;
      }
    }
  });
});

/**
 * 依赖新鲜度那一格（ISSUE #2390）：判据的三件不同的事共用一个非零码，
 * 只看退出码就必然把「还没装」念成「红了」—— 而那正是硬规则 26 明令禁止的误读。
 */
/**
 * 依赖新鲜度那一格（ISSUE #2390）：判据的三件不同的事共用一个非零码，
 * 只看退出码就必然把「还没装」念成「红了」—— 而那正是硬规则 26 明令禁止的误读。
 */
describe("readFreshnessState：判据原值里三件不同的事必须分开读", () => {
  /** 这一条用例这次**真跑了**吗。见文件头「`-t` 筛出来的绿」那一节。 */
  function ranThisCase(): boolean {
    return TestRunner.getCurrentTest()?.result?.state !== "skip";
  }

  const json = (o: unknown): FakeResult => ({
    /* code 按字段读（B5 清账）：缺席 / 空值都当 0。 */
    status: Number(isRecord(o) && o["code"] !== undefined && o["code"] !== null ? o["code"] : 0),
    stdout: JSON.stringify(o),
    stderr: "",
    error: null,
  });

  it("干净 ⇒ clean", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(
      readFreshnessState(
        json({
          code: 0,
          remoteChecked: true,
          remoteDrifts: [],
          installDrift: null,
          envBroken: false,
        }),
      ),
    ).toBe("clean");
  });

  it("远端漂移 ⇒ drift（唯一该念成「红了」的那一档）", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(
      readFreshnessState(
        json({
          code: 1,
          remoteChecked: true,
          remoteDrifts: [{ file: "pnpm-lock.yaml", kind: "modified" }],
          installDrift: null,
          envBroken: false,
        }),
      ),
    ).toBe("drift");
  });

  it("依赖没装 ⇒ no-install（不是漂移，更不是「跑不了门禁」）", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(
      readFreshnessState(
        json({
          code: 1,
          remoteChecked: true,
          remoteDrifts: [],
          installDrift: { state: "no-install", unresolved: [] },
          envBroken: false,
        }),
      ),
    ).toBe("no-install");
  });

  it("没装 + 远端也改过依赖 ⇒ drift：先 pull 再装才是完整动作", () => {
    if (!ranThisCase()) {
      return;
    }
    // 只说「没装」会让人在旧基线上装一套旧依赖，出口漏掉前半步。
    expect(
      readFreshnessState(
        json({
          code: 1,
          remoteChecked: true,
          remoteDrifts: [{ file: "package.json", kind: "modified" }],
          installDrift: { state: "no-install", unresolved: [] },
          envBroken: false,
        }),
      ),
    ).toBe("drift");
  });

  it("envBroken 压过其余（环境不可信时红与绿都不构成结论）", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(
      readFreshnessState(
        json({
          code: 2,
          remoteChecked: false,
          remoteDrifts: [],
          installDrift: { state: "no-install", unresolved: [] },
          envBroken: true,
        }),
      ),
    ).toBe("env");
  });

  it("负控制：起不来 / 形状对不上 ⇒ unknown，既不念「红了」也不念「没问题」", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(readFreshnessState({ status: 1, stdout: "", stderr: "", error: null })).toBe("unknown");
    expect(
      readFreshnessState({
        status: 1,
        stdout: "not json",
        stderr: "",
        error: "ENOENT",
      }),
    ).toBe("unknown");
    // 有 JSON 但没有判据自己的 `code`：读出来的不是那份判据的结论。
    expect(readFreshnessState(json({ remoteDrifts: [], installDrift: null }))).toBe("unknown");
  });
});

/**
 * drift 的分形态下一动作（ISSUE #3201）：固定话术「先 git pull + pnpm install」在
 * 「切换分支 / 换基线」的现场两处不准（git pull 无关、漏 deps:guard 前置与指南出处）。
 * 判据原值不变，只钉**转述**的内容。
 */
describe("freshnessDriftAdvice：drift 按判据原值分形态给下一动作（ISSUE #3201）", () => {
  const json = (o: unknown): FakeResult => ({
    /* code 按字段读（B5 清账）：缺席 / 空值都当 0。 */
    status: Number(isRecord(o) && o["code"] !== undefined && o["code"] !== null ? o["code"] : 0),
    stdout: JSON.stringify(o),
    stderr: "",
    error: null,
  });
  const joined = (r: { lines: Array<string> }): string => r.lines.join("\n");

  it("② 干净 / ③ 漂移（切换分支现场）：出口是 deps:sync 与指南，不提 git pull", () => {
    const r = freshnessDriftAdvice(
      json({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [],
        installDrift: { state: "drift", unresolved: [] },
        envBroken: false,
      }),
    );
    expect(r.shape).toBe("install");
    const text = joined(r);
    expect(text).toContain("pnpm install");
    expect(text).toContain("pnpm deps:guard");
    /* ISSUE #4109：两句话术合成一条 deps:sync，连带清掉陈旧 .next/types。 */
    expect(text).toContain("pnpm deps:sync");
    expect(text).toContain("docs/guides/sync-after-pull.md");
    expect(text).not.toContain("git pull");
  });

  it("② 基线漂移：保留 git pull 话术（且也带 deps:guard 前置）", () => {
    const r = freshnessDriftAdvice(
      json({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [{ file: "pnpm-lock.yaml", kind: "content" }],
        installDrift: null,
        envBroken: false,
      }),
    );
    expect(r.shape).toBe("remote");
    const text = joined(r);
    expect(text).toContain("git pull");
    expect(text).toContain("pnpm deps:guard");
  });

  it("②③ 同时：两个动作都给，先 pull 再装", () => {
    const r = freshnessDriftAdvice(
      json({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [{ file: "pnpm-lock.yaml", kind: "content" }],
        installDrift: { state: "drift", unresolved: [] },
        envBroken: false,
      }),
    );
    expect(r.shape).toBe("both");
    const text = joined(r);
    expect(text.indexOf("git pull")).toBeGreaterThan(-1);
    expect(text.indexOf("git pull")).toBeLessThan(text.indexOf("pnpm install"));
  });

  it("读数分层不完整：保守给通用出口（两样都点），不编归因", () => {
    const r = freshnessDriftAdvice({ status: 1, stdout: "not json", stderr: "", error: null });
    expect(r.shape).toBe("generic");
    const text = joined(r);
    expect(text).toContain("pnpm install");
    expect(text).toContain("pnpm deps:guard");
  });

  it("no-install 的安装漂移不算 ③：remoteDrifts 为空时它已被 readFreshnessState 归 no-install", () => {
    const r = freshnessDriftAdvice(
      json({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [],
        installDrift: { state: "no-install", unresolved: [] },
        envBroken: false,
      }),
    );
    expect(r.shape).toBe("generic");
  });
});

describe("ship 阶段 0 的依赖新鲜度那一格：读数分档，不再只看退出码（ISSUE #2390）", () => {
  /** 这一条用例这次**真跑了**吗。见文件头「`-t` 筛出来的绿」那一节。 */
  function ranThisCase(): boolean {
    return TestRunner.getCurrentTest()?.result?.state !== "skip";
  }

  /** 阶段 0 需要的几跳：分支 / sha / 一份碎片；依赖判据那一跳由用例给。 */
  function preflightIo(fresh: FakeResult) {
    const logs: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      const key = args.join(" ");
      if (cmd === "node" && key.includes("check-deps-freshness")) {
        return fresh;
      }
      if (cmd === "git" && key === "rev-parse --abbrev-ref HEAD") {
        return { status: 0, stdout: "feat/x\n", stderr: "", error: null };
      }
      if (cmd === "git" && key === "rev-parse HEAD") {
        return { status: 0, stdout: "abc1234\n", stderr: "", error: null };
      }
      if (cmd === "git" && key.includes("status --porcelain -- changelog.d")) {
        return {
          status: 0,
          stdout: "?? changelog.d/2390-x.md\n",
          stderr: "",
          error: null,
        };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    return { run, logs };
  }

  async function stage(fresh: FakeResult) {
    const { run, logs } = preflightIo(fresh);
    const res = await runPreflightStage({
      run,
      log: (l: string) => logs.push(l),
      relay: () => undefined,
      opt: parseArgs([]),
      root: os.tmpdir(),
      up: { remote: "origin", base: "master", source: "remote-head" },
      baseRef: "origin/master",
      baseBranch: "master",
      slug: "moon-read/comfy-app-t3",
      cnbOk: true,
      handle: null,
      readInstances: () => Promise.resolve({ running: false }),
      platform: "linux",
    });
    return { res, text: logs.join("\n") };
  }

  it("依赖没装 ⇒ 落 7 并念「还没装」，而不是「红」，且后面的阶段照跑", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text } = await stage({
      status: 1,
      stdout: JSON.stringify({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [],
        installDrift: { state: "no-install", unresolved: [] },
        envBroken: false,
      }),
      stderr: "",
      error: null,
    });
    // 这是本条的立案现场：过去这一格 action=finish + CODE.RED，整条链一步都走不了。
    // #3083 码表化把它从 2 细分到 7 PREFLIGHT（本地前置「还没装」，出口是 pnpm install）。
    expect(res.action).toBe("continue");
    expect(res.codes).toContain(CODE.PREFLIGHT);
    expect(res.codes).not.toContain(CODE.RED);
    expect(text).toContain("依赖还没装");
    expect(text).toContain("pnpm install");
    expect(text).toContain("硬规则 26");
    // 那句最该被撤掉的话一个字都不许留（它教的正是硬规则 26 禁止的事）。
    expect(text).not.toContain("依赖新鲜度红了");
  });

  it("真漂移 ⇒ 保持 1 且停在阶段 0（该拦的仍然拦）", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text } = await stage({
      status: 1,
      stdout: JSON.stringify({
        code: 1,
        remoteChecked: true,
        remoteDrifts: [{ file: "pnpm-lock.yaml", kind: "modified" }],
        installDrift: null,
        envBroken: false,
      }),
      stderr: "",
      error: null,
    });
    expect(res.action).toBe("finish");
    expect(res.codes).toContain(CODE.RED);
    expect(text).toContain("依赖新鲜度红了");
  });

  it("envBroken ⇒ 5，出口指向 git 读数而不是 `pnpm install`", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text } = await stage({
      status: 2,
      stdout: JSON.stringify({
        code: 2,
        remoteChecked: false,
        remoteDrifts: [],
        installDrift: null,
        envBroken: true,
      }),
      stderr: "",
      error: null,
    });
    expect(res.action).toBe("continue");
    expect(res.codes).toContain(CODE.READOUT_MISSING);
    expect(res.codes).not.toContain(CODE.RED);
    expect(text).toContain("git 状态");
    expect(text).not.toContain("依赖新鲜度红了");
  });

  it("判据起不来（读数是空的）⇒ 5，既不念「红了」也不念「没问题」", async () => {
    if (!ranThisCase()) {
      return;
    }
    const { res, text } = await stage({
      status: -1,
      stdout: "",
      stderr: "",
      error: "ENOENT",
    });
    expect(res.action).toBe("continue");
    expect(res.codes).toContain(CODE.READOUT_MISSING);
    expect(text).toContain("没有给出可读的结论");
    expect(text).not.toContain("依赖新鲜度红了");
  });
});

describe("main() 的单子动作：独立于主流程，在 master 上、没碎片时也能跑", () => {
  /** 只答单子动作需要的那几跳 —— 别的一律空响应（走了就是用例失败）。 */
  function issueMainIo(rows: Array<{ number: number; priority: string; title: string }>) {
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
        return ok("cnb\n");
      }
      if (cmd === "git" && key.includes("symbolic-ref")) {
        return ok("refs/remotes/cnb/master");
      }
      if (cmd === "git" && key.includes("--abbrev-ref")) {
        return ok("master");
      }
      if (cmd === "git" && key.includes("rev-parse --verify --quiet")) {
        return ok("d02ec9");
      }
      if (cmd === "git" && key.includes("get-url")) {
        return ok("https://cnb.cool/moon-read/comfy-app-t3\n");
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "list-issues") {
        return ok(JSON.stringify({ status: 200, data: rows }));
      }
      return ok("");
    };
    return { run, calls, log };
  }

  it("--claims：不跑 preflight（master 上、没有碎片也照样列得出来）", async () => {
    const f = issueMainIo([{ number: 2187, priority: "P1", title: "领一张单试试" }]);
    const code = await main({
      args: ["--claims"],
      env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
      run: f.run,
      log: (l) => f.log.push(l),
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.calls.some((c) => c.includes("list-issues"))).toBe(true);
    expect(f.calls.some((c) => c.includes("--state open"))).toBe(true);
    // 主流程那几跳一次都没伸手：单子动作排在阶段 0 之前。
    expect(f.calls.some((c) => c.includes("status --porcelain"))).toBe(false);
    expect(f.calls.some((c) => c.includes("check-deps-freshness"))).toBe(false);
    expect(f.log.join("\n")).toContain("#2187 · P1 · 领一张单试试");
  });

  it("--claim 与 --merge 同跑 ⇒ 2，且一张单子都不碰", async () => {
    const f = issueMainIo([]);
    const code = await main({
      args: ["--claim", "2187", "--merge"],
      env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
      run: f.run,
      log: (l) => f.log.push(l),
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.calls.some((c) => c.includes("issues"))).toBe(false);
    expect(f.log.join("\n")).toContain("不与");
  });
});

/**
 * `--dry-run` 与「只补关」那一路（ISSUE #2766）：一次 `--dry-run` 真的关掉了两张单（置 closed/completed、发
 * 「开发结束」评论、撤处理人标签）。根因不是机制不管关单，而是装配层那一次调用少传 `dryRun: opt.dryRun`
 * （同文件 `--diagnose` / `--stage-log` / `--claim` 都带了）。故用例打在 `main()` 上：一对 —— 写面零发送 + 对照实发一次。
 */
describe("#2766 --dry-run 底下「只补关」：读面照跑，写面一条不发", () => {
  /** 只答这一族要的那几跳；`calls` 记下每一次伸手（含 git，写动作要从里面筛）。 */
  function closeMainIo() {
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
        return ok("cnb\n");
      }
      if (cmd === "git" && key.includes("symbolic-ref")) {
        return ok("refs/remotes/cnb/master");
      }
      if (cmd === "git" && key.includes("--abbrev-ref")) {
        return ok("master");
      }
      if (cmd === "git" && key.includes("rev-parse --verify --quiet")) {
        return ok("d02ec9");
      }
      if (cmd === "git" && key.includes("get-url")) {
        return ok("https://cnb.cool/moon-read/comfy-app-t3\n");
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        return ok(
          JSON.stringify({
            status: 200,
            data: { number: 2069, is_merged: true, title: "fix(a): 那一格 (#2070)" },
          }),
        );
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "update-issue") {
        return ok(JSON.stringify({ status: 200, data: { number: 2070, state: "closed" } }));
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "get-issue") {
        return ok(
          JSON.stringify({
            status: 200,
            data: {
              number: 2070,
              state: "closed",
              state_reason: "completed",
              closed_at: "2026-10-30T08:19:09Z",
              /* 处理人标签**不在场**：这一族自己会念「不代发『开发结束』、不动标签」，
               * 对照组因此只余「关单」这一件写动作要盯。 */
              labels: [],
            },
          }),
        );
      }
      return ok("");
    };
    /** 写面那四条命令（读面是 get-issue / get-pull / list-*）。 */
    const WRITE = ["update-issue", "post-issue-comment", "post-issue-labels", "delete-issue-label"];
    const writes = (list: Array<string>) => list.filter((c) => WRITE.some((w) => c.includes(w)));
    return { run, calls, log, writes };
  }

  const ARGS = ["--close-issue", "2070", "--as-merged", "2069"];

  it("带 --dry-run ⇒ 凭据照样回读，四件写动作一件不发，退 0（它跑起来了，结论是「可以关而这次没写」）", async () => {
    const f = closeMainIo();
    const code = await main({
      args: [...ARGS, "--dry-run"],
      env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
      run: f.run,
      log: (l) => f.log.push(l),
    });
    expect(code).toBe(CODE.GREEN);
    expect(f.writes(f.calls)).toEqual([]);
    // 读面照跑：落地证明仍取自平台回读，不是被 dry-run 跳过。
    expect(f.calls.some((c) => c.includes("get-pull"))).toBe(true);
    const all = f.log.join("\n");
    expect(all).toContain("is_merged=true");
    expect(all).toContain("#2070 将置 state=closed / state_reason=completed");
    expect(all).toContain("一条写命令都没发");
  });

  it("同一组旗标不带 --dry-run ⇒ 确实发了一次 update-issue（对照：缺了它，上一条能被「整条没跑」冒充绿）", async () => {
    const f = closeMainIo();
    const code = await main({
      args: ARGS,
      env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
      run: f.run,
      log: (l) => f.log.push(l),
    });
    expect(code).toBe(CODE.GREEN);
    const updates = f.calls.filter((c) => c.includes("update-issue"));
    expect(updates).toHaveLength(1);
    expect(updates[0]).toContain("--state closed --state-reason completed");
    expect(f.log.join("\n")).not.toContain("一条写命令都没发");
  });
});

/**
 * `--diagnose`（ISSUE #2217）：CI 红了之后只读取回失败格与日志摘要。① 真红 ⇒ 1 且屏幕出现失败行（不是只给
 * 链接）；② 绿 ⇒ 0 且一次也不按格取日志；③ 不给构建号时按 HEAD 的 sha 归属，归属不到 ⇒ 2（没结论），不拿最新一条顶。
 */
describe("--diagnose：只读取回失败格与日志摘要", () => {
  const FAILED = {
    status: 200,
    data: {
      status: "error",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "error",
          stages: [
            { status: "success", name: "Prepare", id: "prepare" },
            { status: "success", name: "安装依赖", id: "stage-0" },
            { status: "error", name: "受影响用例", id: "stage-1" },
            { status: "skipped", name: "生产构建", id: "stage-2" },
          ],
        },
      },
    },
  };
  const GREEN = {
    status: 200,
    data: {
      status: "success",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "success",
          stages: [
            { status: "success", name: "安装依赖", id: "stage-0" },
            { status: "success", name: "受影响用例", id: "stage-1" },
          ],
        },
      },
    },
  };
  const STAGE_DETAIL = {
    status: 200,
    data: {
      status: "error",
      duration: 93,
      error: "",
      content: ["RUN v5.0.3", " × 缺键时念 pnpm env:init 5ms", " Test Files  1 failed (1)"],
    },
  };

  function diagnoseIo(opts: {
    build?: unknown;
    builds?: Array<unknown>;
    headSha?: string;
    /** 开放 PR 清单（`pulls list-pulls --state open` 的响应，ISSUE #3083 冲突分型用）。 */
    openPulls?: unknown;
    /** `pulls get-pull` 的响应（ISSUE #3083 冲突分型用）；不给则回读没跑起来。 */
    pull?: unknown;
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
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "list-pulls") {
        return ok(JSON.stringify(opts.openPulls ?? { status: 200, data: [] }));
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        return ok(opts.pull ? JSON.stringify(opts.pull) : "");
      }
      return ok("");
    };
    return { run, calls, log };
  }

  const runMain = (f: ReturnType<typeof diagnoseIo>, args: Array<string>) =>
    main({
      args,
      run: f.run,
      log: (l: string) => f.log.push(l),
    });

  it("真红 ⇒ 1：点名红格、给出带行号的失败行与完整日志链接，且不写平台", async () => {
    const f = diagnoseIo({ build: FAILED, stage: STAGE_DETAIL });
    const code = await runMain(f, ["--diagnose", "cnb-723-1k5h25hkt"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.RED);
    expect(text).toContain("真失败");
    expect(text).toContain("失败格：受影响用例");
    expect(text).toContain("L2  × 缺键时念 pnpm env:init");
    expect(text).toContain("Test Files  1 failed");
    expect(text).toContain("base-check.mjs");
    // 只读：一条写动作都没发（建 / 评论 / 合并 / 关单）。
    for (const write of ["post-", "merge-pull", "update-issue", "delete-", "create-issue"]) {
      expect(
        f.calls.some((c) => c.includes(write)),
        `发了写动作：${write}`,
      ).toBe(false);
    }
  });

  it("绿 ⇒ 0，且一次也不按格取日志（那是红才需要的读）", async () => {
    const f = diagnoseIo({ build: GREEN });
    const code = await runMain(f, ["--diagnose", "cnb-green"]);
    expect(code).toBe(CODE.GREEN);
    expect(f.log.join("\n")).toContain("绿");
    expect(f.calls.some((c) => c.includes("get-build-stage"))).toBe(false);
  });

  it("不给构建号 ⇒ 按 HEAD 的 sha 在 pull_request 构建里归属", async () => {
    const f = diagnoseIo({
      build: FAILED,
      stage: STAGE_DETAIL,
      builds: [
        {
          sn: "cnb-old",
          sha: "0000000",
          event: "pull_request",
          createTime: "2026-10-22T00:00:00Z",
        },
        {
          sn: "cnb-mine",
          sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
          event: "pull_request",
          createTime: "2026-10-23T01:00:00Z",
        },
      ],
    });
    const code = await runMain(f, ["--diagnose"]);
    expect(code).toBe(CODE.RED);
    expect(f.log.join("\n")).toContain("归属到构建 cnb-mine");
    expect(f.calls.some((c) => c.includes("--sn cnb-mine"))).toBe(true);
  });

  it("归属不到 ⇒ 5（读数缺失，没有结论），不拿「最新那条」顶上", async () => {
    /* #3083 码表化：归不到 build 且 PR 侧也取不到读数 ⇒ 5 READOUT_MISSING（此前是 2）。 */
    const f = diagnoseIo({ build: FAILED, builds: [] });
    const code = await runMain(f, ["--diagnose"]);
    expect(code).toBe(CODE.READOUT_MISSING);
    expect(f.log.join("\n")).toContain("没找到 pull_request 构建");
    expect(f.calls.some((c) => c.includes("get-build-status"))).toBe(false);
  });

  it("ISSUE #3083：归不到 build 且当前分支的开放 PR 冲突 ⇒ 报冲突与出口（真因不是「排队」）", async () => {
    /* 活证据 PR #3075 的形状：归属不到 build 的真因是 PR 冲突、平台永不派生。 */
    const f = diagnoseIo({
      builds: [],
      openPulls: {
        status: 200,
        data: [{ number: 3075, head: { ref: "refs/heads/feat/x" } }],
      },
      pull: {
        status: 200,
        data: {
          number: 3075,
          mergeable_state: "conflict",
          blocked_on: "code_conflict",
          is_merged: false,
          state: "open",
        },
      },
    });
    const code = await runMain(f, ["--diagnose"]);
    expect(code).toBe(CODE.CONFLICT);
    const text = f.log.join("\n");
    expect(text).toContain("PR #3075 与 base 冲突");
    expect(text).toContain("不是「还在排队」");
    expect(text).toContain("git push");
    expect(text).toContain("pnpm ship");
    /* 诊断仍是只读：分型只多看两眼（list-pulls / get-pull），一条写动作都不发。 */
    for (const write of ["post-", "merge-pull", "update-issue", "delete-", "create-issue"]) {
      expect(
        f.calls.some((c) => c.includes(write)),
        `发了写动作：${write}`,
      ).toBe(false);
    }
  });

  it("ISSUE #3083：归不到 build 但开放 PR 可合并 ⇒ 明说「是另一回事」，不栽给冲突", async () => {
    const f = diagnoseIo({
      builds: [],
      openPulls: {
        status: 200,
        data: [{ number: 3075, head: { ref: "refs/heads/feat/x" } }],
      },
      pull: {
        status: 200,
        data: {
          number: 3075,
          mergeable_state: "mergeable",
          blocked_on: "",
          is_merged: false,
          state: "open",
        },
      },
    });
    const code = await runMain(f, ["--diagnose"]);
    expect(code).toBe(CODE.CI_PENDING);
    const text = f.log.join("\n");
    expect(text).toContain("可合并（不是冲突）");
    expect(text).not.toContain("与 base 冲突");
  });

  it("ISSUE #3083：归不到 build 且没有开放 PR（或回读没跑起来）⇒ 照实念「未知」，不猜", async () => {
    /* 缺键 / 无 PR 夹具：开放清单为空 ⇒ 分型取不到读数，只许念「未知」。 */
    const f = diagnoseIo({ builds: [] });
    const code = await runMain(f, ["--diagnose"]);
    expect(code).toBe(CODE.READOUT_MISSING);
    const text = f.log.join("\n");
    expect(text).toContain("只能报未知");
    expect(text).not.toContain("与 base 冲突");
    expect(text).not.toContain("可合并（不是冲突）");
  });

  it("与 --merge 同跑 ⇒ 2，且一条 build 命令都不发（一次只做一件）", async () => {
    const f = diagnoseIo({});
    const code = await runMain(f, ["--diagnose", "--merge"]);
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.log.join("\n")).toContain("不与");
    expect(f.calls.some((c) => c.includes("get-build"))).toBe(false);
  });

  it("--dry-run 只打印计划，不读平台", async () => {
    const f = diagnoseIo({});
    const code = await runMain(f, ["--diagnose", "--dry-run"]);
    expect(code).toBe(CODE.GREEN);
    expect(f.log.join("\n")).toContain("--dry-run 计划");
    expect(f.calls.some((c) => c.includes("get-build"))).toBe(false);
  });
});

/**
 * `--new-issue`（ISSUE #2217）：建单 → 补 `提单人:` → 独立回读。负控制重点在「回执不算结论」：回执给了号但
 * 回读里标签不在 ⇒ 2；标题对不上 ⇒ 1（公开状态不是请求的那件事）。
 */
describe("--new-issue：一步建单并回读", () => {
  function newIssueIo(opts: {
    created?: unknown;
    /** 按次序弹出的「补标签」应答（post / put 共用一条队；弹完后的默认应答 `{}`）。 */
    labelReplies?: Array<unknown>;
    labelsOk?: boolean;
    readback?: unknown;
  }) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const labelQueue = [...(opts.labelReplies ?? [])];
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
        return ok("master");
      }
      if (cmd === "git" && key.includes("rev-parse --verify --quiet")) {
        return ok("d02ec9");
      }
      if (cmd === "git" && key.includes("get-url")) {
        return ok("https://cnb.cool/moon-read/comfy-app-t3\n");
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "create-issue") {
        return ok(JSON.stringify(opts.created ?? { data: { number: 2222 } }));
      }
      if (
        cmd === "cnb" &&
        args[0] === "issues" &&
        (args[1] === "post-issue-labels" || args[1] === "put-issue-labels")
      ) {
        const reply = labelQueue.shift();
        return ok(JSON.stringify(reply ?? {}));
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "get-issue") {
        return ok(
          JSON.stringify(
            opts.readback ?? {
              data: {
                number: 2222,
                state: "open",
                title: "fix(ship): 一步建单",
                priority: "P1",
                labels: [{ name: "提单人:yuedu-win" }],
              },
            },
          ),
        );
      }
      return ok("");
    };
    return { run, calls, log };
  }

  function withBody(text: string) {
    const dir = mkdtempSync(path.join(os.tmpdir(), "ship-new-issue-"));
    const file = path.join(dir, "body.md");
    fs.writeFileSync(file, text, "utf8");
    return { dir, file };
  }

  it("正文开头补一行粗体署名，正文本身一字不改（旧的末尾署名不再追加）", () => {
    const tmp = withBody("## 症状\n\nCI 红了\n");
    try {
      const got = readIssueBody(tmp.dir, tmp.file, "yuedu-win");
      expect(got.ok).toBe(true);
      expect(got.text.startsWith("**[评论人：yuedu-win]**\n\n## 症状")).toBe(true);
      expect(got.text).toContain("CI 红了");
      expect(got.text).not.toContain("提单人:");
      expect(readIssueBody(tmp.dir, tmp.file, null).text.startsWith("**[评论人：未配]**")).toBe(
        true,
      );
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("正文文件里自己已写署名行 ⇒ 不再前插第二遍（#2258 那两行的现场）", () => {
    const tmp = withBody("**[评论人：b-win]**\n\n## 症状\n\n正文\n");
    try {
      const got = readIssueBody(tmp.dir, tmp.file, "yuedu-win");
      expect(got.ok).toBe(true);
      expect(got.text.match(/\*\*\[评论人：/g) ?? []).toHaveLength(1);
      expect(got.text).toBe("**[评论人：b-win]**\n\n## 症状\n\n正文\n");
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  const runMain = (
    f: ReturnType<typeof newIssueIo>,
    args: Array<string>,
    tmp: { dir: string },
    env: Record<string, string | undefined> = {
      COMFYAPP_DEV_HANDLE: "yuedu-win",
    },
    /* 「未配留痕」那一格要把 root 指到临时目录：本仓根上有 `.env`，短路回落到它
     * 就等于在开发机上永远测不到「没配」那一形。 */
    root?: string,
  ) =>
    main({
      args,
      run: f.run,
      env,
      log: (l: string) => f.log.push(l),
      resolveGitDir: () => tmp.dir,
      ...(root !== undefined && root !== "" ? { root } : {}),
    });

  it("建单 → 打 提单人: → get-issue 回读，三件原值念出来", async () => {
    const tmp = withBody("## 症状\n\nCI 红了\n");
    const f = newIssueIo({});
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file, "--priority", "P1"],
        tmp,
      );
      const text = f.log.join("\n");
      expect(code).toBe(CODE.GREEN);
      expect(f.calls.some((c) => c.includes("create-issue"))).toBe(true);
      expect(f.calls.some((c) => c.includes("post-issue-labels"))).toBe(true);
      expect(f.calls.some((c) => c.includes("get-issue"))).toBe(true);
      expect(text).toContain("✓ #2222 已回读");
      expect(text).toContain("labels=[提单人:yuedu-win]");
      expect(text).toContain("pnpm ship --claim 2222");
      // 不跑主流程任何一段（建单独立于提交 / 合并）。
      expect(f.calls.some((c) => c.includes("status --porcelain"))).toBe(false);
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("postAuthorLabel 状态机：非 404 不重试；404→重试一次；再 404→降级 put（#4018）", () => {
    const notFound = { status: 404, errcode: 404, errmsg: "not found" };
    const log: Array<string> = [];
    const mk = (replies: Array<unknown>) => {
      const calls: Array<string> = [];
      const run = (_cmd: string, args: Array<string>): FakeResult => {
        calls.push(String(args[1] ?? ""));
        return {
          status: 0,
          stdout: JSON.stringify(replies.shift() ?? {}),
          stderr: "",
          error: null,
        };
      };
      return { run, calls };
    };
    const base = {
      slug: "o/r",
      number: 7,
      label: "提单人:t",
      delayMs: 0,
      log: (s: string) => log.push(s),
    };

    /* 首发就不是 404 ⇒ 一次调用，不重试也不降级。 */
    const clean = mk([{}]);
    postAuthorLabel({ ...base, run: clean.run });
    expect(clean.calls).toEqual(["post-issue-labels"]);

    /* 404 ⇒ 原端点重试一次，仍不含 put。 */
    const retry = mk([notFound, {}]);
    postAuthorLabel({ ...base, run: retry.run });
    expect(retry.calls).toEqual(["post-issue-labels", "post-issue-labels"]);

    /* 404 → 404 ⇒ 降级 put-issue-labels（#4003 的手工出口）。 */
    const fallback = mk([notFound, notFound, {}]);
    postAuthorLabel({ ...base, run: fallback.run });
    expect(fallback.calls).toEqual(["post-issue-labels", "post-issue-labels", "put-issue-labels"]);

    /* 全程 404 ⇒ 试满三条命令即止，成没成交给回读（这里只念过程）。 */
    log.length = 0;
    const giveUp = mk([notFound, notFound, notFound]);
    postAuthorLabel({ ...base, run: giveUp.run });
    expect(giveUp.calls).toEqual(["post-issue-labels", "post-issue-labels", "put-issue-labels"]);
    expect(log.join("\n")).toContain("404");

    /* cnb 不在（cnbJson ⇒ null）不是 404 ⇒ 不触发重试，按「没跑起来」交回读判。 */
    const enoent = { calls: [] as Array<string> };
    postAuthorLabel({
      ...base,
      run: (_cmd: string, args: Array<string>) => {
        enoent.calls.push(String(args[1] ?? ""));
        return { status: null, stdout: "", stderr: "", error: "ENOENT" };
      },
    });
    expect(enoent.calls).toEqual(["post-issue-labels"]);
  });

  it("建单后补标签偶发 404 ⇒ 重试一次后落地，整单仍绿（#4018）", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({
      labelReplies: [{ status: 404, errcode: 404, errmsg: "not found" }],
    });
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file],
        tmp,
      );
      const text = f.log.join("\n");
      expect(code).toBe(CODE.GREEN);
      expect(f.calls.filter((c) => c.includes("post-issue-labels"))).toHaveLength(2);
      expect(f.calls.some((c) => c.includes("put-issue-labels"))).toBe(false);
      expect(text).toContain("404");
      expect(text).toContain("重试一次");
      expect(text).toContain("✓ #2222 已回读");
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("补标签重试仍 404 ⇒ 降级 put-issue-labels，回读在场照常绿（#4018）", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({
      labelReplies: [
        { status: 404, errcode: 404, errmsg: "not found" },
        { status: 404, errcode: 404, errmsg: "not found" },
      ],
    });
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file],
        tmp,
      );
      const text = f.log.join("\n");
      expect(code).toBe(CODE.GREEN);
      expect(f.calls.filter((c) => c.includes("post-issue-labels"))).toHaveLength(2);
      expect(f.calls.filter((c) => c.includes("put-issue-labels"))).toHaveLength(1);
      expect(text).toContain("降级改用 put-issue-labels");
      expect(text).toContain("labels=[提单人:yuedu-win]");
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("负控制：回读里没有 提单人: 标签 ⇒ 2（回执不算结论）", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({
      readback: {
        data: {
          number: 2222,
          state: "open",
          title: "fix(ship): 一步建单",
          priority: "P1",
          labels: [],
        },
      },
    });
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file],
        tmp,
      );
      expect(code).toBe(CODE.NOT_RUN);
      expect(f.log.join("\n")).toContain("回读里没有 提单人:yuedu-win");
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("回读标题与请求不一致 ⇒ 1（公开状态不是这一件事）", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({
      readback: {
        data: {
          number: 2222,
          state: "open",
          title: "别的标题",
          priority: "P1",
          labels: [{ name: "提单人:yuedu-win" }],
        },
      },
    });
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file],
        tmp,
      );
      expect(code).toBe(CODE.RED);
      expect(f.log.join("\n")).toContain("不一致");
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("缺正文文件 / 词表外的优先级 ⇒ 2，且一条 create-issue 都不发", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const missing = newIssueIo({});
    try {
      const noBody = await runMain(missing, ["--new-issue", "fix(ship): 一步建单"], tmp);
      expect(noBody).toBe(CODE.NOT_RUN);
      expect(missing.calls.some((c) => c.includes("create-issue"))).toBe(false);

      const badPriority = newIssueIo({});
      const code = await runMain(
        badPriority,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file, "--priority", "P9"],
        tmp,
      );
      expect(code).toBe(CODE.NOT_RUN);
      expect(badPriority.calls.some((c) => c.includes("create-issue"))).toBe(false);
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("短名是取的 ⇒ 单子照样建、不因「回读没有标签」退 2（ISSUE #2355）", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({
      readback: {
        data: {
          number: 2222,
          state: "open",
          title: "fix(ship): 一步建单",
          priority: "P2",
          labels: [],
        },
      },
    });
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file],
        tmp,
        {},
        tmp.dir,
      );
      expect(code).toBe(CODE.GREEN);
      /* 取值链给的短名（`git config user.name` / 兜底 `cnb`）建单时**会**按标签
       * （名字非空就按，ISSUE #2387）：回读里没有它时念一条 ⚠ 读数并给出
       * `--claim` 补上的出口，但**不**退 2 —— 把它读成「你填了却没落上」是
       * ISSUE #2355 拦的那个误判，旧实现那句「是取的 ⇒ 不带标签」与回读互相推翻。 */
      const text = f.log.join("\n");
      expect(text).toContain("没在回读里");
      expect(text).toContain("--claim 2222");
      expect(text).not.toContain("这次建单不带");
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });

  it("--dry-run 只说要建什么，一条都不写", async () => {
    const tmp = withBody("## 症状\n\n…\n");
    const f = newIssueIo({});
    try {
      const code = await runMain(
        f,
        ["--new-issue", "fix(ship): 一步建单", "--issue-body-file", tmp.file, "--dry-run"],
        tmp,
      );
      expect(code).toBe(CODE.GREEN);
      expect(f.log.join("\n")).toContain("--dry-run");
      expect(f.calls.some((c) => c.includes("create-issue"))).toBe(false);
    } finally {
      rmSync(tmp.dir, { recursive: true, force: true });
    }
  });
});

describe("parseArgs：--diagnose / --new-issue 两格的形状", () => {
  it("--diagnose 的构建号可选，给了就收下", () => {
    const auto = parseArgs(["--diagnose"]);
    expect(auto.diagnose).toBe(true);
    expect(auto.diagnoseSn).toBeNull();
    expect(parseArgs(["--diagnose", "cnb-x"]).diagnoseSn).toBe("cnb-x");
    expect(parseArgs(["--diagnose=cnb-y"]).diagnoseSn).toBe("cnb-y");
  });

  it("--new-issue 缺标题 ⇒ 记进 newIssueBad；正文与优先级各自成格", () => {
    const missing = parseArgs(["--new-issue"]);
    expect(missing.newIssue).toBeNull();
    expect(missing.newIssueBad).toEqual(["(缺标题)"]);
    const full = parseArgs([
      "--new-issue",
      "fix(ship): x",
      "--issue-body-file",
      "body.md",
      "--priority",
      "P1",
    ]);
    expect(full.newIssue).toBe("fix(ship): x");
    expect(full.issueBodyFile).toBe("body.md");
    expect(full.priority).toBe("P1");
    expect(full.newIssueBad).toEqual([]);
    expect(parseArgs(["--new-issue=fix: x"]).newIssue).toBe("fix: x");
    expect(parseArgs(["--priority=P0"]).priority).toBe("P0");
  });
});

describe("main()：用注入的假执行者钉住「哪些命令真的会被跑」", () => {
  /**
   * 注入执行者的返回形状与 `ship-exec.mjs` 的 `ExecResult` 同形：「同形」由类型强制 —— `main({ run })` 的入参
   * 就是那个 typedef，少一个字段（尤其 `stderr`）会在 `fake()` 调用点报 TS 错。这里用 TS 语法而非 JSDoc `@type`：
   * `.ts` 里 JSDoc 注解被静默忽略（实测报 `Property 'branch' does not exist on type '{}'`）。
   */
  type MainFakeResult = {
    error: string | null;
    status: number;
    stderr: string;
    stdout: string;
    /** 二进制档（`encoding: "buffer"`）的原字节 —— `git archive` 的 tar 流走这一路。 */
    stdoutBytes?: Buffer;
  };

  /** 现场形状。 */
  type FakeEnv = {
    /** 那条上游引用在不在本地（验不验得过）。false = `rev-parse --verify` 退非 0。 */
    baseExists?: boolean;
    branch?: string;
    /** 这条分支相对上游基线**已提交**的碎片（第二次跑那一向）。 */
    branchFrags?: Array<string>;
    /** 这条分支相对主干**自己带进来的**提交 subject（`log --no-merges --reverse`）。 */
    branchSubjects?: Array<string>;
    /** 答齐全链（轮询 / 合并 / 清理）那几跳 —— 默认关，见 `fake()` 里那段注释。 */
    chain?: boolean;
    cnbMissing?: boolean;
    commitStatus?: number;
    /** 假 `git commit` 往 **stderr** 写的话（钩子的输出面）。 */
    commitStderr?: string;
    /** 本次要暂存的文件（触发真提交那一支）。 */
    dirty?: Array<string>;
    frags?: Array<string>;
    /** 当前顶端那一笔的 subject（`log -1 --pretty=%s`）—— 默认给一个合并节点形状。 */
    headSubject?: string;
    /**
     * 合并态复算那一格（ISSUE #5560）怎么答。默认 `"clean"`：`merge-tree` 给一棵树、
     * 快照装配得出来、两条登记过的判据在那棵树上退 0 —— 也就是「假定它是绿的」。
     * `"no-git"` 演「这台机器的 git 没有 `--write-tree`」那一形（退 129 ⇒ 念「不可测」）。
     */
    mergeState?: "clean" | "no-git";
    /** 直接覆盖 `git status --porcelain` 的返回（喂非默认形状，见 #2073 那格）。 */
    porcelain?: string;
    /** `show-ref --verify` 查得到那个 ref（--branch 那一跳的「名字已被占用」形态）。 */
    refExists?: boolean;
    /** 远端默认分支的符号引用（`git symbolic-ref refs/remotes/<远端>/HEAD`）。
     *  `null` = 这台克隆没有它（那样就只能推 `<远端>/master`，且要读得出是推的）。 */
    remoteHead?: string | null;
    /** HEAD 的上游（`git rev-parse --abbrev-ref --symbolic-full-name @{u}`）。 */
    upstream?: string | null;
  };

  /** 一份合法的空 tar（只需造一次：`tar -c -T /dev/null` 常量输出）。 */
  let emptyTarCache: Buffer | null = null;
  const EMPTY_TAR = (): Buffer => {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    emptyTarCache ??= spawnSync("tar", ["-c", "-T", "/dev/null"]).stdout ?? Buffer.alloc(0);
    return emptyTarCache;
  };

  /**
   * 造一个 git / cnb / node 的替身，并**记录每一次调用**。
   * 记录才是这一组的核心：断言的不是返回值，而是「它有没有伸手去改世界」。
   */
  function fake(env: FakeEnv = {}) {
    const calls: Array<string> = [];
    const branch = env.branch ?? "feat/x";
    const frags = env.frags ?? ["changelog.d/0-x.md"];
    const dirty = env.dirty ?? [];
    const ok = (stdout: string, stderr = ""): MainFakeResult => ({
      status: 0,
      stdout,
      stderr,
      error: null,
    });
    const run = (cmd: string, args: Array<string>): MainFakeResult => {
      calls.push([cmd, ...args].join(" "));
      const key = args.join(" ");
      if (cmd === "cnb" && args[0] === "--version") {
        return env.cnbMissing === true
          ? { status: -1, stdout: "", stderr: "", error: "ENOENT" }
          : ok("1.15.25");
      }
      /* ⚠️ 必须排在下面那条通用 `--abbrev-ref` **之前**：HEAD 那一查与上游那一查
       * 共用同一个前缀，顺序反了上游查询会拿到分支名，于是「远端解析」这一格
       * 判的是夹具自己的形状。 */
      if (cmd === "git" && key.includes("@{u}")) {
        return ok(env.upstream === null ? "" : (env.upstream ?? "cnb/master"));
      }
      /* 主干那一条有本地可读的权威事实：远端的 `HEAD` 符号引用。
       * 夹具默认给出（与真实克隆一致），`remoteHead: null` 那一格专门演「没有它」。 */
      if (cmd === "git" && key.includes("symbolic-ref")) {
        return env.remoteHead === null
          ? { status: 1, stdout: "", stderr: "", error: null }
          : ok(env.remoteHead ?? "refs/remotes/cnb/master");
      }
      if (cmd === "git" && key.includes("--abbrev-ref")) {
        return ok(branch);
      }
      if (cmd === "git" && key === "remote") {
        return ok("cnb\n");
      }
      if (cmd === "git" && key.includes("rev-parse --verify --quiet")) {
        return env.baseExists === false
          ? { status: 1, stdout: "", stderr: "", error: null }
          : ok("d02ec96364d5f3713b77c91b0d3fe789878f1747");
      }
      /* `show-ref --verify --quiet <ref>`：git 的语义是**查不到退 1**。默认答「查不到」，
       * 因为这一格在 --branch 那一跳判的是「这个名字有没有被占用」—— 拿通用兜底的
       * 退 0 当默认值，等于让夹具自己担保「名字都撞车了」，于是建分支那一格永远走不到。 */
      if (cmd === "git" && key.startsWith("show-ref --verify --quiet")) {
        return env.refExists === true
          ? ok("9b1bade9cafe9b5a4d76e0c0d0bfb1d1a3a4f9b2")
          : { status: 1, stdout: "", stderr: "", error: null };
      }
      if (cmd === "git" && key.includes("rev-parse HEAD")) {
        return ok("d02ec96364d5f3713b77c91b0d3fe789878f1747");
      }
      // ⚠️ 顺序要紧：碎片那一查也是 `status --porcelain`，只是多一个 `-- changelog.d`。
      if (cmd === "git" && key.includes("status --porcelain -- changelog.d")) {
        return ok(frags.map((f) => `?? ${f}`).join("\n"));
      }
      if (cmd === "git" && key.includes("status --porcelain")) {
        return ok(env.porcelain ?? dirty.map((f) => `M  ${f}`).join("\n"));
      }
      /* 分支相对上游**已提交**的碎片（同一条分支上第二次跑就靠这一格不为空）。
       * 这里**不**按某个写死的基线名命中 —— 命中基线名等于替被测代码担保「它选的
       * 那条引用是对的」。改为照 git 的语义答：拿 HEAD 自己这条分支的远端副本当基线
       * 就是自己比自己 ⇒ 结果必空，这正是那条缺陷的现场。 */
      if (cmd === "git" && key.includes("diff --name-only") && key.includes("...HEAD")) {
        const base = key.replace("diff --name-only ", "").split("...")[0] ?? "";
        if (base === `cnb/${branch}`) {
          return ok("");
        }
        return ok((env.branchFrags ?? []).join("\n"));
      }
      /* 标题的取数面（`deriveTitle` 那一格）：`--no-merges --reverse` 给的是这条分支
       * **自己带进来的**那些提交，`log -1` 给的是当前顶端那一笔。默认把后者设成一个
       * 合并节点、前者设成主体那一笔 —— 缺陷正是拿后者当标题（#2057 在主干上留下的
       * 那行 `Merge branch 'master' into …` 就是这么来的）。 */
      if (cmd === "git" && key.includes("log --no-merges")) {
        return ok((env.branchSubjects ?? ["fix(x): 主体的那一笔"]).join("\n"));
      }
      if (cmd === "git" && key.includes("log -1 --pretty=%s")) {
        return ok(env.headSubject ?? "Merge branch 'master' into fix/x");
      }
      if (cmd === "git" && key.startsWith("commit")) {
        return {
          status: env.commitStatus ?? 0,
          stdout: "",
          stderr: env.commitStderr ?? "",
          error: null,
        };
      }
      if (cmd === "git" && key.includes("get-url")) {
        return ok("https://cnb.cool/moon-read/comfy-app-t3\n");
      }
      /* 依赖新鲜度那一格读的是**判据自己的 `--json` 原值**（ISSUE #2390），
       * 所以夹具要答那份形状：只回一句 "OK" 会被读成「读数不完整」（`unknown` ⇒ 落 2）。 */
      if (cmd === "node" && key.includes("check-deps-freshness")) {
        return ok(FRESH_OK);
      }
      /* 合并态复算那一格（ISSUE #5560）：夹具**树造不出来**（老 git 的形态）⇒ 它落
       * 「没跑起来」家族，既不念成红也不念成绿。这一段要显式给 —— 缺了它 `merge-tree`
       * 会落到后面某条通用分支上拿到 0，ship 接着去 `git archive` 一棵不存在的树，
       * 而这一格和那些用例要钉的东西无关。 */
      /* 合并态复算那一格（ISSUE #5560）：默认**绿**（树造得出来、装配得起来、判据退 0）。
       * 「没跑起来」那一条只由点名 `mergeState: "no-git"` 的用例演 —— 让它成为默认会让
       * 每一条碰阶段 0 的用例都压一个 `NOT_RUN`，那与它们要钉的东西无关。 */
      if (cmd === "git" && key.startsWith("merge-tree")) {
        return env.mergeState === "no-git"
          ? { status: 129, stdout: "", stderr: "unknown option `write-tree'", error: null }
          : ok(`${"c".repeat(40)}\n`);
      }
      if (cmd === "git" && key.startsWith("archive")) {
        /* 合法的空归档（`tar -c -T /dev/null` 的字节）—— 二进制档要真字节，空串会被
         * `tar -x` 判成「这不是归档」（exit 2）。 */
        return { ...ok(""), stdoutBytes: EMPTY_TAR() };
      }
      if (cmd === "git" && key.startsWith("cat-file blob")) {
        return ok("{}");
      }
      /* 快照上那两条判据：`--root <快照>` 是它们的唯一输入面。 */
      if (cmd === "node" && key.includes("--root")) {
        return ok("");
      }
      /* ── 整链形状（`chain: true` 才答）───────────────────────────
       * 默认不答，是为了不惊动已有那些用例：它们中好几条判的正是「建 PR 那一跳的
       * 各种失败出口」，一旦 list-pulls 有了可解析的响应就会改走「复用」那条支路。 */
      if (env.chain !== true) {
        return ok("");
      }
      if (cmd === "git" && key.startsWith("rev-parse --short")) {
        return ok("edda13b6");
      }
      if (cmd === "git" && key.startsWith("cat-file -e")) {
        return ok("");
      }
      if (cmd === "git" && key.startsWith("push cnb --delete")) {
        return ok("");
      }
      if (cmd === "git" && key.startsWith("ls-remote --heads")) {
        return ok("");
      }
      if (cmd === "git" && key.startsWith("branch -D")) {
        return ok("");
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-logs") {
        return ok(
          JSON.stringify({
            status: 200,
            data: {
              data: [
                {
                  sn: "cnb-267-1k5h0qvib",
                  sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
                  event: "pull_request",
                  createTime: "2026-10-22T05:20:07.000Z",
                },
              ],
            },
          }),
        );
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-status") {
        return ok(JSON.stringify({ status: 200, data: { status: "success" } }));
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "list-pulls") {
        return ok(
          JSON.stringify({
            status: 200,
            data: [
              {
                number: 777,
                head: { ref: `refs/heads/${branch}` },
                base: { ref: "refs/heads/master" },
              },
            ],
          }),
        );
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        return ok(
          JSON.stringify({
            status: 200,
            data: {
              number: 777,
              is_merged: true,
              mergeable_state: "mergeable",
            },
          }),
        );
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "merge-pull") {
        return ok(
          JSON.stringify({
            status: 200,
            data: {
              merged: true,
              sha: "906bce4c1a0b3f0d6a1c2b3e4f50617283a4b5c6",
            },
          }),
        );
      }
      return ok("");
    };
    return { run, calls };
  }

  /** 会改动世界的命令形状 —— dry-run 一条都不许碰。 */
  const WRITE_SHAPES = [
    "git add",
    "git commit",
    "git push",
    "git checkout",
    "git fetch",
    /* 建分支与删分支都在这一族里：`git checkout -b` 动 HEAD、`git branch -D` 动 ref。
     * 前者被上面那条 `git checkout` 前缀覆盖，后者没有 —— 漏一条就等于给 dry-run
     * 留了一个「可以悄悄动 ref」的口子。 */
    "git branch -D",
    "cnb pulls post-pull",
    "cnb pulls merge-pull",
    /* 关一张单子是把状态写到别人也看得见、且不会自动回退的地方 —— 与合并同一档。 */
    "cnb issues update-issue",
    /* `--gh-logs pr:<号>` 的按需搬运会代发一条 GA `workflow_dispatch`（平台侧写动作），
     * dry-run 也不许发。 */
    "cnb build start-build",
    /* 杀进程是这一族里最不可逆的一格：dev server 里可能正跑着人没存的东西。 */
    "node scripts/reap-process.mjs",
  ];

  /** 把 `main` 的输出吞掉：这一组判的是**调用面**，不是它说了什么。
   *  `probeCnb` 也一并注入 —— 否则每条用例都会去探一遍真机的 PATH，
   *  结论就随「这台机器装没装 cnb」漂了。 */
  const quiet = {
    root: process.cwd(),
    log: () => undefined,
    probeCnb: () => true,
  };

  it("dry-run 不执行任何写动作（这才是它敢让人随手跑的理由）", async () => {
    const { run, calls } = fake();
    const code = await main({ ...quiet, run, args: ["--dry-run"] });
    expect(code).toBe(CODE.GREEN);
    for (const w of WRITE_SHAPES) {
      expect(
        calls.filter((c) => c.startsWith(w)),
        `dry-run 竟然执行了：${w}`,
      ).toHaveLength(0);
    }
    // 它仍然要读 —— 不读就没法给出计划。
    expect(calls.some((c) => c.includes("--abbrev-ref"))).toBe(true);
  });

  it("负控制：dry-run 不保证恒退 0 —— 在 master 上照样报阻塞", async () => {
    // 「恒退 0」这句已从声明里撤掉，因为一个会藏掉阻塞事实的预览比不预览更糟。
    // 这条用例钉的是撤完之后行为不再被文档反向拉扯。
    const { run } = fake({ branch: "master" });
    /* #3083 码表化：在 master 上属「本地前置不成立」⇒ 7 PREFLIGHT（此前念红 1）。 */
    expect(await main({ ...quiet, run, args: ["--dry-run"] })).toBe(CODE.PREFLIGHT);
  });

  it("--dry-run + --branch：念出「不建分支」并把那一跳印进计划，一条 ref 都不动", async () => {
    const heard: Array<string> = [];
    const { run, calls } = fake({ branch: "master" });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run", "--branch", "feat/new"],
    });
    const all = heard.join("\n");
    expect(code).toBe(CODE.GREEN);
    expect(all).toContain("不建分支");
    expect(all).toContain("$ git checkout -b feat/new");
    // 预览不许动 ref —— `git checkout` 与 `git branch -D` 都在 WRITE_SHAPES 里。
    for (const w of WRITE_SHAPES) {
      expect(
        calls.filter((c) => c.startsWith(w)),
        `dry-run 竟然执行了：${w}`,
      ).toHaveLength(0);
    }
  });

  it("真跑 + --branch：建分支那一跳真的执行，后面 push 用的就是新名字", async () => {
    const heard: Array<string> = [];
    const { run, calls } = fake({ branch: "master" });
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--no-wait", "--branch", "feat/new"],
    });
    expect(calls).toContain("git checkout -b feat/new");
    expect(calls).toContain("git push -u cnb feat/new");
    expect(heard.join("\n")).toContain("已建并切到分支 feat/new");
    // 那句「不动本地 master 上可能存在的误提交」是这条链的边界，不是客套。
    expect(heard.join("\n")).toContain("reset --hard");
  });

  it("名字已被占用 ⇒ 退 2 且不 checkout（「建分支」不等于「覆盖别人的分支」）", async () => {
    const heard: Array<string> = [];
    const { run, calls } = fake({ branch: "master", refExists: true });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--no-wait", "--branch", "feat/new"],
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(heard.join("\n")).toContain("已经存在");
    expect(calls.filter((c) => c.startsWith("git checkout"))).toEqual([]);
  });

  it("--only=clean-branch 不能单跑：它要的是合并那一段的验真结果", async () => {
    const heard: Array<string> = [];
    const { run, calls } = fake();
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--only=clean-branch", "--clean-branch"],
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(heard.join("\n")).toContain("不能单独跑");
    expect(calls.filter((c) => c.startsWith("git branch -D"))).toEqual([]);
  });

  it("整链跑通：合并验真之后才清理，且那句边界声明按这一轮实际做了什么来说", async () => {
    /* 此前没有任何一条用例跑通 `preflight → 轮询 → 合并 → 清理`，而合并段说的话与清理段做的事确实矛盾过
     * （ISSUE #2145）。⚠️ 走整链又断退出码的格子必须自带合并前证明：`push` 段读不到 `comfy-premerge-proof.json`
     * 就压 `NOT_RUN`（开发机有、CI 节点没有 ⇒ 本地绿节点红，同形先例见本文件 `proofRoot` 那段）。 */
    const { tmpRoot, gitDir } = proofRoot("chain-clean");
    try {
      const heard: Array<string> = [];
      const fakeRun = fake({ chain: true });
      /* 合并态复算那一跳要一条**真 tar 流**（`runGateStep` 的二进制档直接把它喂给
       * `tar -x`），而假执行者给不出字节 —— 这一跳换成真 `git archive` 一段空归档，
       * 其余仍走假执行者（这一格钉的是整链的顺序，不是复算本身）。 */
      const emptyTar = spawnSync("tar", ["-c", "-T", "/dev/null"], { cwd: tmpRoot });
      const run = (cmd: string, args: Array<string>) =>
        cmd === "git" && args.join(" ").startsWith("archive")
          ? {
              status: 0,
              stdout: "",
              stderr: "",
              error: null,
              // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
              stdoutBytes: emptyTar.stdout ?? Buffer.alloc(0),
            }
          : fakeRun.run(cmd, args);
      const { calls } = fakeRun;
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--merge", "--clean-branch"],
      });
      const all = heard.join("\n");
      expect(all).toContain("已有开放 PR #777 ⇒ 复用");
      expect(all).toContain("is_merged=true");
      // 没切分支时两道漂移复核都沉默（不误报）—— 这条链本来就是绿的，多一个字都是噪音。
      expect(all).not.toContain("跑期内分支被切换");
      expect(all).not.toContain("没删");
      expect(all).toContain("交给下一段（--clean-branch）收");
      expect(code).toBe(CODE.GREEN);
      /* 顺序也是判点：清理必须在**验真**之后，否则删的就是这些提交唯一的对象。 */
      const at = (needle: string) => calls.findIndex((c) => c.startsWith(needle));
      expect(at("cnb pulls merge-pull")).toBeGreaterThanOrEqual(0);
      expect(at("git push cnb --delete feat/x")).toBeGreaterThan(at("cnb pulls merge-pull"));
      expect(calls.slice(at("git push cnb --delete feat/x") - 1)).toEqual([
        "git rev-parse --short feat/x",
        "git push cnb --delete feat/x",
        "git ls-remote --heads cnb feat/x",
        "git branch -D feat/x",
        "git show-ref --verify --quiet refs/heads/feat/x",
      ]);
      // 恢复线要真的带着那笔 sha，不然「可以恢复」是一句空话。
      expect(all).toContain("git branch feat/x edda13b6");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("ISSUE #2812：跑期内切了分支 ⇒ 停在建 PR 之前，退 6 而不拿漂移的 sha 去推 PR/轮询", async () => {
    /* 现场形状：`pnpm ship` 跑期内（比如等 hook 时）有人切了分支。晚读的
     * `rev-parse HEAD` 会钉到**新分支**的 sha 上，于是抬头说的分支与轮询盯的 sha
     * 分家 —— 拿别人分支的构建给自己的 PR 作证。这里让 `--abbrev-ref` 第一读
     * （preflight 钉住的那个）是 feat/x，第二读变成 feat/switched。 */
    const { tmpRoot, gitDir } = proofRoot("switched");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      /* 「跑期内切的」就按跑期内来演：push 那一跳**之后**再读分支名才变成别的 ——
       * 装配层与 preflight（都在 push 之前）读到的仍是 feat/x。按调用次数翻牌会把
       * 「这一族又多读了一次 HEAD」这种无关变化也演成漂移。 */
      let pushed = false;
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        if (cmd === "git" && key === "rev-parse --abbrev-ref HEAD" && pushed) {
          return { status: 0, stdout: "feat/switched\n", stderr: "", error: null };
        }
        const r = base.run(cmd, args);
        if (cmd === "git" && key.startsWith("push")) {
          pushed = true;
        }
        return r;
      };
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--merge"],
      });
      expect(code).toBe(CODE.GUARD_REFUSED);
      const all = heard.join("\n");
      expect(all).toContain("跑期内分支被切换");
      expect(all).toContain("feat/switched");
      /* 停在建 PR / 轮询之前：漂移的 sha 一个字都不许被拿去问平台。 */
      expect(base.calls.some((c) => c.includes("post-pull"))).toBe(false);
      expect(base.calls.some((c) => c.includes("merge-pull"))).toBe(false);
      expect(base.calls.some((c) => c.includes("get-build-logs"))).toBe(false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("合并前第二道漂移复核：轮询期间才切的分支第一道拦不到 ⇒ 不合并，退 6", async () => {
    /* 第一道复核在进平台段**前**，而轮询最长 45 分钟 —— 这期间切的分支只有
     * 合并动作前那一道拦得住。这里让切换发生在第一眼 get-build-status 之后，
     * 断言：① 第二道念出来并拦住 merge-pull；② 第一道**不误报**（它该沉默）。 */
    const { tmpRoot, gitDir } = proofRoot("switched-late");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      let polled = false;
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        if (cmd === "git" && key === "rev-parse --abbrev-ref HEAD" && polled) {
          return { status: 0, stdout: "feat/switched\n", stderr: "", error: null };
        }
        const r = base.run(cmd, args);
        if (cmd === "cnb" && key.includes("get-build-status")) {
          polled = true;
        }
        return r;
      };
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--merge"],
      });
      expect(code).toBe(CODE.GUARD_REFUSED);
      const all = heard.join("\n");
      expect(all).toContain("合并前复核：跑期内分支被切换");
      // 第一道不误报：切换发生在它之后，它一个字都不该念。
      expect(all).not.toContain("[ship] 跑期内分支被切换（feat/x → feat/switched）⇒ 停");
      // 拦住的是合并那一跳，不是轮询：CI 读数照旧走完。
      expect(base.calls.some((c) => c.includes("merge-pull"))).toBe(false);
      expect(base.calls.some((c) => c.includes("get-build-status"))).toBe(true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("平台标题回读没跑起来 ⇒ 明念「读数缺失」并退回 branch-first，不静默（ISSUE #2806 配套）", async () => {
    /* get-pull 在这条链上被读六眼：复用路径的基线读（#3629 起自动事实段刷新也要读
     * 目标分支）、复用路径的现正文读（同上）、建 PR 后的冲突回读（ISSUE #3083）、
     * verdict（阶段 5）、合并前的标题回读、合并后验真。只让**标题那一眼**（第 5 眼）
     * 取不到 —— 其余照常，否则验真那格会把退码搅浑。 */
    const { tmpRoot, gitDir } = proofRoot("title-read-fail");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      let getPulls = 0;
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        if (cmd === "cnb" && key.includes("get-pull")) {
          getPulls += 1;
          if (getPulls === 5) {
            return { status: 0, stdout: "不是 JSON", stderr: "", error: null };
          }
        }
        return base.run(cmd, args);
      };
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--merge"],
      });
      const all = heard.join("\n");
      expect(all).toContain("平台标题回读没跑起来");
      expect(all).toContain("读数缺失");
      expect(all).toContain("标题取自 branch-first");
      const merge = base.calls.find((c) => c.includes("merge-pull")) ?? "";
      expect(merge, "回读失败时退回 branch-first 那一行").toContain(
        "--commit-title fix(x): 主体的那一笔",
      );
      // 主干那一行不许带 tracker 编号（规范 §13.13）：尾数与 issue 号共用编号空间。
      expect(merge).not.toContain("(#");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("负控制：同一轮没给 --clean-branch ⇒ 那句「没删」照旧要念（边界声明不许被删掉）", async () => {
    const heard: Array<string> = [];
    const { run, calls } = fake({ chain: true });
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--merge"],
    });
    const all = heard.join("\n");
    expect(all).toContain("远端分支**没删**（这一跳没要 --clean-branch）");
    expect(all).not.toContain("交给下一段");
    expect(calls.filter((c) => c.startsWith("git branch -D"))).toEqual([]);
  });

  it("没有 changelog.d 碎片 ⇒ 退 7（单 PR 单变更那条不成立；#3083 码表化前念红 1）", async () => {
    const { run } = fake({ frags: [] });
    expect(await main({ ...quiet, run, args: ["--dry-run"] })).toBe(CODE.PREFLIGHT);
  });

  it("preflight 的暂存/未暂存读数按列判，不把未暂存改动算成已暂存（#2073）", async () => {
    /* 根因：`status --porcelain` 的 `XY <路径>` 两列，先 trim 就把行首空格吃掉，
     * 未暂存的 ` M file` 塌成 `M file` 被数成已暂存 —— 读数谎报，且「还有未暂存的
     * 改动」那句提醒永不触发。这里喂一组真实形状，断言分类按列、且提醒会触发。 */
    const heard: Array<string> = [];
    const { run } = fake({
      frags: [],
      porcelain: [
        " M README.md", // 改了没 add ⇒ 未暂存（已修改）
        "MM src/a.ts", // 又 add 又改 ⇒ 两边都算
        "A  src/b.ts", // 已暂存新增
        "?? untracked.log", // 未跟踪
      ].join("\n"),
    });
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const line = heard.find((s) => s.includes("暂存")) ?? "";
    // 暂存 = `A` + `MM` = 2；未暂存（已修改）= ` M` + `MM` = 2；未跟踪 = `??` = 1。
    expect(line, `读数谎报：${line}`).toContain("暂存 2 项");
    expect(line).toContain("未暂存 2 项");
    expect(line).toContain("未跟踪 1 项");
    expect(heard.join("\n"), "未暂存改动存在却没提醒").toContain("还有未暂存的改动");
  });

  it("#5255：--no-commit 逐条点名 HEAD 之外的改动，明示平台看不到（读数不拦）", async () => {
    const heard: Array<string> = [];
    const { run } = fake({
      porcelain: [
        " M tests/derived-compute-memo.test.ts", // 解冲突后的工作区修正
        "?? .scratch/note.txt", // 未跟踪
      ].join("\n"),
    });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--no-commit", "--dry-run"],
    });
    const text = heard.join("\n");
    expect(text).toContain("--no-commit：以下改动不在 HEAD 里、平台不会看到");
    expect(text).toContain("· tests/derived-compute-memo.test.ts");
    expect(text).toContain("· .scratch/note.txt");
    // 读数：dry-run 的退码不被这一行改变（原路照走）。
    expect(code).toBe(CODE.GREEN);
  });

  it("#5255：没有 HEAD 之外的改动时 --no-commit 不刷那组读数", async () => {
    const heard: Array<string> = [];
    const { run } = fake();
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--no-commit", "--dry-run"],
    });
    const text = heard.join("\n");
    expect(text).not.toContain("不在 HEAD 里、平台不会看到");
  });

  it("阶段 0 念出「单子」那一行，而它是读数：退码不因它改变", async () => {
    /* 默认夹具那份 `changelog.d/0-x.md` 不在盘上 ⇒ 只念「无号碎片 1 份」，
     * **不**指控没立案（首行读不到就不判）。这一条钉的两件事：读数在场、闸不在场。 */
    const heard: Array<string> = [];
    const { run } = fake();
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    expect(code).toBe(CODE.GREEN);
    expect(heard.join("\n")).toContain("单子：（无） · 无号碎片 1 份");
    expect(heard.join("\n")).not.toContain("先立案");
  });

  it("盘上真有「## Fixed + 0-」那份碎片时点名先立案 —— 仍然退 0（这条不是闸）", async () => {
    const root = fragRoot({ "0-lazy-chunk.md": "## Fixed\n\n- 条目\n" });
    const heard: Array<string> = [];
    try {
      const { run } = fake({ frags: ["changelog.d/0-lazy-chunk.md"] });
      const code = await main({
        root,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        args: ["--dry-run"],
      });
      const all = heard.join("\n");
      expect(all).toContain("0-lazy-chunk.md");
      expect(all).toContain("先立案");
      expect(code, "把这条做成闸，人就会去凑一张别人开着的单子（§13.10.8）").toBe(CODE.GREEN);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("基线引用不存在 ⇒ 退 5 并说「没有事实源」，**不许**退成「没有碎片」的红", async () => {
    /* 这一格钉的是「取不到」与「取到且为空」必须长得不一样 —— 而这一版就是在这里
     * 把两件事混成一件的：远端名写死 `origin`，`origin/master...HEAD` 那条 git 直接失败、
     * stdout 为空，于是 preflight 报「没有 changelog.d 碎片」（一条正当的假结论），
     * 而真原因是「这条比对没有事实源」。 */
    const heard: Array<string> = [];
    const { run } = fake({ frags: [], branchFrags: [], baseExists: false });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const all = heard.join("\n");
    expect(code).toBe(CODE.READOUT_MISSING);
    expect(all).toContain("没有事实源");
    expect(all).not.toContain("单 PR 单变更那条不成立");
  });

  it("cnb 不在 ⇒ 平台那几段没有执行者 ⇒ 退 2，不是退 0", async () => {
    const { run, calls } = fake();
    expect(await main({ ...quiet, run, probeCnb: () => false, args: [] })).toBe(CODE.NOT_RUN);
    // 本地动作照跑，但一个 cnb 平台调用都没发出去。
    expect(calls.some((c) => c.startsWith("cnb pulls"))).toBe(false);
    expect(calls.some((c) => c.startsWith("git push"))).toBe(true);
  });

  it("未知旗标 ⇒ 退 2 并停，不把它读成「没要那个动作」", async () => {
    const { run, calls } = fake();
    expect(await main({ ...quiet, run, args: ["--merg"] })).toBe(CODE.NOT_RUN);
    expect(calls).toHaveLength(0);
  });

  it("--only=poll / verdict / merge 拒绝单独跑（否则是一段没跑却退 0 的假绿灯）", async () => {
    for (const phase of ["poll", "verdict", "merge"]) {
      const { run, calls } = fake();
      expect(
        await main({ ...quiet, run, args: [`--only=${phase}`] }),
        `--only=${phase} 不该被当成「跑过了且没问题」`,
      ).toBe(CODE.NOT_RUN);
      expect(calls).toHaveLength(0);
    }
    // 反向：能单独跑的早期阶段不许被这条守卫误伤。
    const { run } = fake();
    expect(await main({ ...quiet, run, args: ["--only=preflight", "--dry-run"] })).toBe(CODE.GREEN);
  });

  it("提交被钩子拦下时，stderr 上的理由必须被转述出来", async () => {
    /* 这一条是本轮最重的回归。钩子把全部原因写在 **stderr**，而第一版只接 stdout ——
     * 屏幕上就只剩一句「提交被门槛拦下」而一个理由都没有。
     * 一个职责是「如实转述执行者」的工具，把执行者的话弄丢了，比没有这个工具更糟。 */
    const heard: Array<string> = [];
    const { run } = fake({
      dirty: ["src/a.ts"],
      commitStatus: 1,
      commitStderr: "[pre-commit] ✗ 组 C 失败（退出码 1）：tests/x.test.ts 红",
    });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--message=x"],
    });
    const all = heard.join("\n");
    expect(code).toBe(CODE.RED);
    expect(all).toContain("组 C 失败");
    expect(all).toContain("tests/x.test.ts 红");
  });

  it("「单 PR 单变更」数的是本次带来的碎片，不是目录里躺着的全部", async () => {
    /* 第一版用 `git ls-files changelog.d` 数出了 118 份 —— 那条守卫于是恒真、
     * 等于没有，而它看起来像在判什么。现在只数本次工作树里新增/改动的。 */
    const heard: Array<string> = [];
    const { run } = fake({ frags: ["changelog.d/0-only-this.md"] });
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    expect(heard.join("\n")).toContain("碎片 1 份");
  });

  it("没有任何一段落下结论时不许退 0（--only=commit / push / pull-request 那一形）", async () => {
    /* 阶段 0 之外的每一段都嵌在 `want("preflight")` 里面，所以单跑这三段时
     * `codes` 是空数组，而 `combineShipCodes([])` 回 0 ⇒ 屏幕落出「全绿到终态」，
     * 实际一段都没跑。实测（拆分之前的同一入口）：
     * `node scripts/ship/ship.mjs --only=commit --dry-run` 只打印那一句结论、退 0。 */
    for (const phase of ["commit", "push", "pull-request"]) {
      const heard: Array<string> = [];
      const { run, calls } = fake();
      expect(
        await main({
          root: process.cwd(),
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          args: [`--only=${phase}`],
        }),
        `--only=${phase} 一段都没跑，不该被读成「跑过了且没问题」`,
      ).toBe(CODE.NOT_RUN);
      /* 而且真的没伸手改世界：这三段各自的写动作一条都不该出现。 */
      expect(
        calls.filter((c) =>
          ["git commit", "git push", "cnb pulls post-pull"].some((w) => c.startsWith(w)),
        ),
        `--only=${phase} 伸出了写动作`,
      ).toEqual([]);
      expect(heard.join("\n")).toContain("没有任何一段落下结论");
    }
    /* 反向：正常跑完阶段 0 的那几条不许被这条守卫误伤。 */
    const { run } = fake();
    expect(await main({ ...quiet, run, args: ["--only=preflight", "--dry-run"] })).toBe(CODE.GREEN);
  });

  it("同一条分支上第二次跑（碎片已提交、工作树干净）不许被那条守卫拒掉", async () => {
    /* 这是把上一条从「恒真」改成「只看工作树」之后**新引入**的失效：
     * 第一次跑提交了碎片 ⇒ 工作树干净 ⇒ 只看工作树就恒假 ⇒
     * `pnpm ship --merge` 在 preflight 被拒（实测：exit 1「没有 changelog.d 碎片」）。
     * 正确的面是「分支相对上游已提交的 ∪ 还没提交的」，所以这一格必须读到 1 份。 */
    const heard: Array<string> = [];
    const { run } = fake({
      frags: [],
      branchFrags: ["changelog.d/0-already-committed.md"],
    });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const all = heard.join("\n");
    expect(all).toContain("碎片 1 份");
    expect(all).not.toContain("没有 changelog.d/ 碎片");
    expect(code).toBe(CODE.GREEN);
  });

  it("工作区躺着下一件差事的在途碎片 ⇒ 单子照念，落地验真只认本分支的（#3714）", async () => {
    /* #3714 的第二形（#3717 的现场）：并行差事的未提交碎片混进「碎片面」，
     * 合并验真要求它也在合并提交里 ⇒ 本分支自己的碎片明明落地了，验真却给
     * false，关单与清分支被跳过。落地证据只认本分支带进来的；在途的那份照常
     * 进单子读数、不参与验真。 */
    const heard: Array<string> = [];
    const { run } = fake({
      frags: ["changelog.d/3714-in-flight.md"],
      branchFrags: ["changelog.d/3669-landed.md"],
    });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const all = heard.join("\n");
    expect(all).toContain(
      "在途碎片（工作区有、未随本分支落地 ⇒ 不参与合并验真）：changelog.d/3714-in-flight.md",
    );
    expect(all).toContain("碎片 2 份");
    expect(code).toBe(CODE.GREEN);
  });

  it("上游就是这条分支自己的远端副本时，基线要退回主干而不是拿自己比自己", async () => {
    /* 实测撞在 `pnpm ship --no-wait`：`git push -u origin feat/x` 之后 `@{u}` 是这条分支自己的远端副本，而
     * `resolveUpstream` 的「有上游就用上游」不区分它 ⇒ `git diff --name-only origin/feat/x...HEAD` 恒空（自己比
     * 自己）⇒ 碎片报 0 份 ⇒「单 PR 单变更不成立」，每次推送后重跑都被拒且理由正当。上一条只覆盖「上游是主干」。 */
    const heard: Array<string> = [];
    const { run } = fake({
      frags: [],
      branchFrags: ["changelog.d/0-already-committed.md"],
      upstream: "cnb/feat/x",
    });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const all = heard.join("\n");
    expect(all, `基线取成了分支自己的副本 ⇒ ${all.split("\n")[0]}`).toContain("基线 cnb/master");
    expect(all).toContain("碎片 1 份");
    expect(code).toBe(CODE.GREEN);
  });

  it("远端没有 HEAD 符号引用时，退回 <远端>/master 并读得出是推的", async () => {
    const heard: Array<string> = [];
    const { run } = fake({
      frags: [],
      branchFrags: ["changelog.d/0-already-committed.md"],
      upstream: "cnb/feat/x",
      remoteHead: null,
    });
    await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: ["--dry-run"],
    });
    const all = heard.join("\n");
    expect(all).toContain("基线 cnb/master");
    expect(all).toContain("碎片 1 份");
  });

  it("提交信息走 argv 直传 —— 一个临时文件都不建", async () => {
    /* 原先是「写 `.workbuddy/ship-commit-msg-<pid>.tmp` → `git commit -F` → finally 回收」。回收早已修好，但
     * 不建文件更强：少一处落点、少一处依赖工具目录、少一处「提交信息原文躺在盘上」（硬规则 12 把
     * `COMMIT_EDITMSG` 落进工作区点名为「提交完忘了删」的信号）。断言选「什么都没建」，而非「建了又删干净」。 */
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "ship-argv-msg-"));
    try {
      const { run, calls } = fake({
        dirty: ["src/a.ts"],
        commitStatus: 1,
        commitStderr: "[pre-commit] ✗ 组 C 失败",
      });
      const heard: Array<string> = [];
      const code = await main({
        root: tmpRoot,
        run,
        log: (l: string) => heard.push(l),
        probeCnb: () => true,
        args: ['--message=第一行\n\n正文带换行与 "引号" 和 `反引号`'],
      });
      console.log("HEARD", heard.join("\n"));
      expect(code).toBe(CODE.RED);
      const commitCall = calls.find((c) => c.startsWith("git commit"));
      expect(commitCall, "没调到 git commit").toBeTruthy();
      expect(commitCall).toContain("--message=");
      expect(commitCall, "-F 那一套已经撤了").not.toContain("-F");
      // 一个文件都不该建（含隐藏目录）。
      expect(readdirSync(tmpRoot), "工作区里被建了东西").toEqual([]);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("`--message` 被 `pnpm run` 压成一行时，停在提交之前并给出出口", async () => {
    /* 实测：`pnpm ship --message "一行<换行>二行"` 到 node 手里成了一条带字面量 `\n` 的单行 —— `pnpm run` 这层
     * 改写，`pnpm exec` 不改（同一 argv 两条路径对比过）。原样提交得一整行 subject，而 PR 标题取
     * `git log -1 --pretty=%s` ⇒ 平台拒。故断言重点是**伸手之前**就停：`git add` 与 `git commit` 一条都不该出现。 */
    const heard: Array<string> = [];
    const { run, calls } = fake({ dirty: ["src/a.ts"] });
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: [String.raw`--message=标题\n\n正文一段\n正文二段`],
    });
    const all = heard.join("\n");
    expect(code).toBe(CODE.RED);
    expect(calls.filter((c) => c.startsWith("git commit"))).toEqual([]);
    expect(calls.filter((c) => c.startsWith("git add"))).toEqual([]);
    expect(all).toContain("--message-file");
    expect(all).toContain("pnpm exec");
  });

  it("PR 正文落在 git 目录里，且用完一定被回收（含中途失败那条路径）", async () => {
    /* 提交信息已经不建文件了，PR 正文还得建（上千行会撞 Windows 32k argv 上限）。
     * 所以「finally 回收」这条保证仍要有对象 —— 不能因为少了一处就宣布不用测了。
     *
     * 选的路径仍是**会中途返回**的那条：post-pull 拿不到可解析响应 ⇒ 退 2。
     * 前置断言用「那个目录被建过」—— 否则「目录是空的」只是因为压根没写过。 */
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "ship-pr-body-"));
    const gitDir = path.join(tmpRoot, "gitdir", "comfy-ship-tmp");
    try {
      const { run } = fake();
      const code = await main({
        root: tmpRoot,
        run,
        log: () => undefined,
        probeCnb: () => true,
        resolveGitDir: () => path.join(tmpRoot, "gitdir"),
        args: [],
      });
      expect(code).toBe(CODE.NOT_RUN);
      expect(fs.existsSync(gitDir), "正文没写到 git 目录里").toBe(true);
      expect(readdirSync(gitDir), "临时文件没被回收").toEqual([]);
      // 工作区那一侧一个东西都不该有（落点全在 git 目录内）。
      expect(
        readdirSync(tmpRoot).filter((n) => n !== "gitdir"),
        "往工作区里写了东西",
      ).toEqual([]);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("整链：复用已有 PR + --pr-body-file ⇒ 整篇经 patch-pull 写入，回读一致才收 0", async () => {
    const { tmpRoot, gitDir } = proofRoot("prbody-reuse");
    try {
      const prFile = path.join(tmpRoot, "pr.md");
      fs.writeFileSync(prFile, "## 根因\n\n读数：这条 PR 的正文由 ship 注入。\n", "utf8");
      const base = fake({ chain: true });
      /** `fake()` 里的 `ok` 是闭包内的，这里补一份同形的应答。 */
      const answer = (stdout: string): MainFakeResult => ({
        status: 0,
        stdout,
        stderr: "",
        error: null,
      });
      let written = "";
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        if (cmd === "cnb" && key.includes("patch-pull")) {
          const at = args.indexOf("--body-file");
          /* 文件会在 `main` 的 finally 里被回收，所以在伸手那一瞬读 —— 这也正是
           * 「写出去的正文就是这一份」的唯一可观察点。 */
          written = fs.readFileSync(args[at + 1] ?? "", "utf8");
          return answer('{"status":200,"data":{}}');
        }
        if (cmd === "cnb" && key.includes("get-pull") && written !== "") {
          return answer(
            JSON.stringify({
              status: 200,
              data: {
                number: 777,
                is_merged: true,
                mergeable_state: "mergeable",
                base: { ref: "refs/heads/master" },
                body: written,
              },
            }),
          );
        }
        return base.run(cmd, args);
      };
      const heard: Array<string> = [];
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--pr-body-file", prFile, "--no-wait"],
      });
      expect(code).toBe(0);
      /* `written` 只在 `patch-pull` 那一支被赋值（wrapper 在 `base.run` 之前返回，
       * 所以 `base.calls` 里看不到这一跳）。非空 = 那一跳伸了手，且正文就是这一份。 */
      expect(written).toContain("## 根因");
      expect(written.indexOf("## 根因")).toBeLessThan(written.indexOf("## 本 PR 带的变更碎片"));
      expect(heard.join("\n")).toContain("正文已更新并回读一致");
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("整链：复用已有 PR 但没给 --pr-body-file ⇒ 一个字节都不写（不发 patch-pull）", async () => {
    const { tmpRoot, gitDir } = proofRoot("prbody-silent");
    try {
      const base = fake({ chain: true });
      const code = await main({
        root: tmpRoot,
        run: base.run,
        log: () => undefined,
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      expect(code).toBe(0);
      expect(base.calls.some((c) => c.includes("patch-pull"))).toBe(false);
      /* 判的是「建 PR」那一跳本身；`post-pull-labels` 也含这个前缀，不能拿 includes 判。 */
      expect(base.calls.some((c) => c.startsWith("cnb pulls post-pull "))).toBe(false);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  /** 让假执行者按命令**覆盖应答**，但记录照旧走 `fake()` 那一份。
   *  先 `base.run` 再覆盖 —— 反过来写会绕过记录，于是「断言它有没有伸出这条手」
   *  拿到的是空数组，看起来像「没伸手」，实际是我的量具没接上（这一格错过一次）。 */
  function overrideRun(base: ReturnType<typeof fake>, answers: Record<string, string>) {
    return (cmd: string, args: Array<string>): MainFakeResult => {
      const r = base.run(cmd, args);
      const key = args.join(" ");
      for (const [needle, stdout] of Object.entries(answers)) {
        if (cmd === "cnb" && key.includes(needle)) {
          return { status: 0, stdout, stderr: "", error: null };
        }
      }
      return r;
    };
  }

  /** 自带一份合并前证明的现场。
   *
   * `push` 那一段会读 `comfy-premerge-proof.json`，读不到就压上 `NOT_RUN` —— 开发机上它
   * 在（真推送过），CI 节点上没有，于是凡「断言走到 PR / 合并那一段的结论」的格子都会
   * **本地绿、节点红**（实测 #2064 第一条就这样）。凡要断退出码的走完整链的格子，都用这一份。 */
  function proofRoot(tag: string): { gitDir: string; tmpRoot: string } {
    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), `ship-${tag}-`));
    const gitDir = path.join(tmpRoot, "gitdir");
    fs.mkdirSync(gitDir, { recursive: true });
    fs.writeFileSync(
      path.join(gitDir, "comfy-premerge-proof.json"),
      JSON.stringify({
        headSha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
        upstreamSha: "1c649c36b2b51cc7fc96141f8e26da2f5e88d9c3",
        verifiedAt: "2026-01-01T00:00:00.000Z",
        baselineRed: [],
      }),
      "utf8",
    );
    return { tmpRoot, gitDir };
  }

  it("建 PR 用的标题：取分支第一笔非常规提交，顶端那个合并节点不算", async () => {
    /* 与上面那格同一件事的执行侧：`git log -1 --pretty=%s` 在「先合 master 再 ship」
     * 与「最后补一笔碎片」两种走法下都会顶掉主体那一笔，而 PR 标题与 squash 那一行
     * 都从它取。夹具默认把顶端设成 `Merge branch 'master' into fix/x`。 */
    const { tmpRoot, gitDir } = proofRoot("title");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls": '{"status":200,"data":[]}',
        "post-pull": '{"status":201,"data":{"number":2999}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      const post = base.calls.find((c) => c.includes("post-pull")) ?? "";
      expect(post, "没建 PR，或标题没进 argv").toContain("--title fix(x): 主体的那一笔");
      expect(post).not.toContain("--title Merge branch");
      expect(heard.join("\n")).toContain("标题取自 branch-first");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("栈式 PR：标题区间跟平台回读的 base.ref，不跟本地 upstream（ISSUE #3021）", async () => {
    /* 现场（PR #3017）：本地 upstream 是父分支的远端副本，那段区间里混着父分支上
     * **别人**的提交；平台侧这条 PR 的 `base.ref` 是父分支，真实 diff 只有自己那一笔。
     * 取数必须按平台的 `base.ref` —— 否则标题会是别人的提交，`--close-issue` 的推定
     * 也会指向另一张单子。 */
    const { tmpRoot, gitDir } = proofRoot("stacked-base");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        if (cmd === "git" && key.includes("log --no-merges")) {
          return key.includes("cnb/feat/parent..HEAD")
            ? { status: 0, stdout: "fix(x): 我这一笔", stderr: "", error: null }
            : { status: 0, stdout: "fix(parent): 别人的一笔 (#2955)", stderr: "", error: null };
        }
        if (cmd === "cnb" && key.includes("get-pull")) {
          return {
            status: 0,
            stdout: JSON.stringify({
              status: 200,
              data: {
                number: 777,
                title: "",
                base: { ref: "refs/heads/feat/parent" },
                is_merged: true,
                mergeable_state: "mergeable",
              },
            }),
            stderr: "",
            error: null,
          };
        }
        return base.run(cmd, args);
      };
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--merge"],
      });
      const all = heard.join("\n");
      const merge = base.calls.find((c) => c.includes("merge-pull")) ?? "";
      expect(merge, "标题取了别人的提交（区间跟的是本地 upstream）").toContain(
        "--commit-title fix(x): 我这一笔",
      );
      expect(merge).not.toContain("(#");
      expect(all).toContain("比对区间跟 PR 的目标分支：cnb/feat/parent");
      expect(all).toContain("本地 upstream 是 cnb/master，不是目标分支");
      expect(all).not.toContain("别人的一笔 (#2955)");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("非栈式：标题与 diffstat 仍按主干，且取数前先刷新目标分支（ISSUE #3021 不回归）", async () => {
    const { tmpRoot, gitDir } = proofRoot("diff-base-master");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls": '{"status":200,"data":[]}',
        "post-pull": '{"status":201,"data":{"number":2999}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      const post = base.calls.find((c) => c.includes("post-pull")) ?? "";
      expect(post).toContain("--title fix(x): 主体的那一笔");
      expect(post).toContain("--base master");
      const diff = base.calls.find((c) => c.includes("diff --stat")) ?? "";
      expect(diff).toBe("git diff --stat cnb/master...HEAD");
      /* 顺序也是判据：先刷新、再取数。过期的远端跟踪引用正是那条缺陷的真因。 */
      const fetchAt = base.calls.findIndex((c) => c === "git fetch cnb master");
      expect(fetchAt, "取数前没有刷新目标分支的远端跟踪引用").toBeGreaterThan(-1);
      expect(fetchAt).toBeLessThan(base.calls.findIndex((c) => c.includes("diff --stat")));
      expect(heard.join("\n")).toContain("比对区间跟 PR 的目标分支：cnb/master");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("栈式建 PR：标题与 diffstat 都按父分支区间，不出现 master 的数字（ISSUE #3021）", async () => {
    /* 与上一条同一条纪律，但这次是**建 PR**那一跳：本地 upstream 是 `cnb/feat/parent`，
     * 平台 `--base` 也是 `feat/parent`。diffstat 必须取 `cnb/feat/parent...HEAD` ——
     * 取成 master 区间，正文里的「改了哪些文件」就会算进父分支那一段。 */
    const { tmpRoot, gitDir } = proofRoot("stacked-diff-stat");
    try {
      const heard: Array<string> = [];
      const calls: Array<string> = [];
      const base = fake({ upstream: "cnb/feat/parent" });
      const run = (cmd: string, args: Array<string>): MainFakeResult => {
        const key = args.join(" ");
        calls.push([cmd, ...args].join(" "));
        if (cmd === "git" && key.includes("log --no-merges")) {
          return key.includes("cnb/feat/parent..HEAD")
            ? { status: 0, stdout: "feat(x): 我这一笔", stderr: "", error: null }
            : { status: 0, stdout: "fix(parent): 别人的一笔 (#2955)", stderr: "", error: null };
        }
        if (cmd === "cnb" && key.includes("post-pull")) {
          return {
            status: 201,
            stdout: '{"status":201,"data":{"number":2999}}',
            stderr: "",
            error: null,
          };
        }
        return base.run(cmd, args);
      };
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      const post = calls.find((c) => c.includes("post-pull")) ?? "";
      expect(post).toContain("--base feat/parent");
      expect(post).toContain("--title feat(x): 我这一笔");
      const diff = calls.find((c) => c.includes("diff --stat")) ?? "";
      expect(diff, "diffstat 取了 master 区间，栈式 PR 会算进父分支的提交").toBe(
        "git diff --stat cnb/feat/parent...HEAD",
      );
      expect(diff).not.toContain("cnb/master");
      const fetchAt = calls.findIndex((c) => c === "git fetch cnb feat/parent");
      expect(fetchAt, "取数前没有刷新父分支的远端跟踪引用").toBeGreaterThan(-1);
      expect(fetchAt).toBeLessThan(calls.findIndex((c) => c.includes("diff --stat")));
      expect(heard.join("\n")).toContain("比对区间跟 PR 的目标分支：cnb/feat/parent");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("两处都取不到标题 ⇒ 不伸手建 PR，退 2 而不是建出一条没有标题的", async () => {
    /* 自带证明这一份现场（见 `proofRoot`），否则这里的 `NOT_RUN` 可能只是「缺证明」
     * 压上来的，断言就成了空转。 */
    const { tmpRoot, gitDir } = proofRoot("no-title");
    try {
      const heard: Array<string> = [];
      const base = fake({ branchSubjects: [], headSubject: "" });
      const run = overrideRun(base, {
        "list-pulls": '{"status":200,"data":[]}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      expect(
        base.calls.some((c) => c.includes("post-pull")),
        '标题是空串也不该把 `--title ""` 发给平台',
      ).toBe(false);
      const all = heard.join("\n");
      expect(all).toContain("标题取自 none");
      expect(all).toContain("不建 PR");
      expect(code).toBe(CODE.NOT_RUN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("内容已随某条已合并 PR 落地 ⇒ 不再建 PR：退 6 并给「开新分支」的出口（ISSUE #2250）", async () => {
    /* 现场形状：squash 合并成功会把 PR 转 `closed`，于是「开放清单里没有」那格失效，
     * 同一条分支上再跑一次 ship 会建出一条**内容已在主干**的幽灵 PR —— 它能被再合一次
     * （主干落重复提交），还白烧一轮 CI。夹具的 HEAD 是 `d02ec96…`，这里就让它逐字命中。 */
    const { tmpRoot, gitDir } = proofRoot("landed");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "--state open": '{"status":200,"data":[]}',
        "--state closed":
          '{"status":200,"data":[{"number":2237,"state":"closed","is_merged":true,"head":{"ref":"refs/heads/feat/x","sha":"d02ec96364d5f3713b77c91b0d3fe789878f1747"}}]}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      expect(
        base.calls.some((c) => c.includes("post-pull")),
        "已落地却还伸手建 PR —— 那条就是幽灵 PR",
      ).toBe(false);
      const all = heard.join("\n");
      expect(all).toContain("已随 PR #2237 落地");
      expect(all).toContain("开新分支");
      expect(all).toContain("已在阶段 0 拦下");
      /* 守卫必须在 push 之前生效，别先把远端分支推活再退 6。 */
      expect(
        base.calls.some((c) => c.startsWith("git push")),
        "已落地还在 push —— 远端会被重新推活",
      ).toBe(false);
      expect(base.calls.some((c) => c.startsWith("git commit"))).toBe(false);
      /* #3083 码表化：已落地守卫从泛化的 2 细分到 6 GUARD_REFUSED。 */
      expect(code).toBe(CODE.GUARD_REFUSED);
      /* 它确实去问了 closed 那一档，而不是拿 open 那份读数凑过去。 */
      expect(base.calls.some((c) => c.includes("list-pulls") && c.includes("--state closed"))).toBe(
        true,
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("#5489：--no-commit 与 --allow-staged 同行仍退 2（唯一还矛盾的组合：没有可放行的对象）", async () => {
    /* #5489 之前 `--add` 也在这条红线上；现在它有了执行者（核对面），只剩
     * `--allow-staged` 恒矛盾 —— 它给的是「`--add` 点名的暂存面放行」，而这一跳
     * 不看暂存面。 */
    const { tmpRoot, gitDir } = proofRoot("no-commit-clash");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const code = await main({
        root: tmpRoot,
        run: base.run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-commit", "--add", "src/a.ts", "--allow-staged"],
      });
      expect(code).toBe(CODE.NOT_RUN);
      const all = heard.join("\n");
      expect(all).toContain("--no-commit 说的是");
      expect(all).toContain("--allow-staged");
      expect(all).toContain("没有可放行的对象");
      /* 矛盾在进任何阶段之前就点名：一条 git / cnb 命令都不该发。 */
      expect(base.calls).toEqual([]);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("反面：closed 里那条是「关了没合」⇒ 照常建 PR（落地判定不许把所有历史都当已落地）", async () => {
    /* `--state` 没有 `merged` 这一档，`closed` 混着两种 —— 只认 `is_merged` 这件事
     * 只有配上这一格才算钉住：把它写成「sha 出现在 closed 清单里就停」，
     * 被关掉的 PR 那条分支就永远发不出去，而这条红看起来像「幂等坏了」。 */
    const { tmpRoot, gitDir } = proofRoot("closed-unmerged");
    try {
      const base = fake();
      const run = overrideRun(base, {
        "--state open": '{"status":200,"data":[]}',
        "--state closed":
          '{"status":200,"data":[{"number":2240,"state":"closed","is_merged":false,"head":{"ref":"refs/heads/feat/x","sha":"d02ec96364d5f3713b77c91b0d3fe789878f1747"}}]}',
        "post-pull": '{"status":201,"data":{"number":3002}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: () => undefined,
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      expect(
        base.calls.find((c) => c.includes("post-pull")) ?? "",
        "关了没合的那条不算落地，PR 该建",
      ).toContain("--title");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("分支形守卫（#3642）：同名分支的已合并历史 PR 与当前 HEAD sha 对不上 ⇒ 也不建，退 6", async () => {
    /* #3642 现场：PR #3640 在代理工作期间被 squash 合并，分支上补了一笔再跑 ship ——
     * head.sha 已是新 sha、按 sha 认落地失明，开放清单又没有这条分支 ⇒ 旧形状直接
     * 建出重复 PR #3641。现在按 `head.ref` 认已合并的历史 PR，同样停（守卫退 6）。 */
    const { tmpRoot, gitDir } = proofRoot("landed-branch");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "--state open": '{"status":200,"data":[]}',
        "--state closed":
          '{"status":200,"data":[{"number":3640,"state":"closed","is_merged":true,"head":{"ref":"refs/heads/feat/x","sha":"c5ced5fd0000000000000000000000000000000a"}}]}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      expect(
        base.calls.some((c) => c.includes("post-pull")),
        "分支的历史 PR 已合并还建 ⇒ 就是那条重复 PR",
      ).toBe(false);
      const all = heard.join("\n");
      expect(all).toContain("已随 PR #3640 落地");
      expect(all).toContain("head.ref");
      expect(all).toContain("开新分支");
      expect(all).toContain("已在阶段 0 拦下");
      /* 现场：PR 合并后远端分支已清理，分支上补一笔重跑 ship；
       * 必须停在 push 之前，不再把远端那条分支重新推活。 */
      expect(
        base.calls.some((c) => c.startsWith("git push")),
        "已落地分支仍被 push 到远端 —— 孤儿分支就是这么回来的",
      ).toBe(false);
      expect(base.calls.some((c) => c.startsWith("git commit"))).toBe(false);
      expect(code).toBe(CODE.GUARD_REFUSED);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("分支形缺键：同名分支的 closed PR 缺 is_merged ⇒ 按弱证据不拦，照常建 PR", async () => {
    /* 刻意与 sha 形的「缺键退 5」不同档：按 ref 认本来就是较弱的证据（分支上可能有
     * 未落地的新提交），缺读数时拦下建 PR 等于让一次平台键抖动静默挡住正常工作。 */
    const { tmpRoot, gitDir } = proofRoot("landed-branch-unknown");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "--state open": '{"status":200,"data":[]}',
        "--state closed":
          '{"status":200,"data":[{"number":3640,"state":"closed","head":{"ref":"refs/heads/feat/x","sha":"c5ced5fd0000000000000000000000000000000a"}}]}',
        "post-pull": '{"status":201,"data":{"number":3004}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      expect(base.calls.find((c) => c.includes("post-pull")) ?? "").toContain("--title");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("落地判定读不到清单 ⇒ 念「未判定」并照建：缺读数不撤销结论", async () => {
    /* 与 `combineEvidence` 那条同一口径：「git/平台问不出来」既不算「已落地」，也不算
     * 「没落地」。把它写成「读不到就停」会多出一条新的假阻塞 —— 网络抖一下，
     * 一条正常的 PR 就发不出去，而屏幕上看不出任何区别。 */
    const { tmpRoot, gitDir } = proofRoot("landed-unknown");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "--state open": '{"status":200,"data":[]}',
        "--state closed": "不是 JSON",
        "post-pull": '{"status":201,"data":{"number":3003}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait"],
      });
      const all = heard.join("\n");
      expect(all).toContain("未判定");
      expect(all).not.toContain("已随 PR");
      expect(base.calls.some((c) => c.includes("post-pull"))).toBe(true);
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("显式 `--title` 压过推导，且来源读得出是 flag", async () => {
    const { tmpRoot, gitDir } = proofRoot("flag-title");
    try {
      const heard2: Array<string> = [];
      const base2 = fake();
      const run2 = overrideRun(base2, {
        "list-pulls": '{"status":200,"data":[]}',
        "post-pull": '{"status":201,"data":{"number":3001}}',
      });
      await main({
        root: tmpRoot,
        run: run2,
        log: (s: string) => heard2.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--no-wait", "--title=feat(z): 整条 PR 其实是这件事"],
      });
      expect(base2.calls.find((c) => c.includes("post-pull")) ?? "").toContain(
        "--title feat(z): 整条 PR 其实是这件事",
      );
      expect(heard2.join("\n")).toContain("标题取自 flag");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("ISSUE #2806：复用已在平台上改过标题的 PR ⇒ squash 那一行取平台现标题，不是 branch-first", async () => {
    /* 现场形状：PR 建出后评审在平台上把标题改成了真正的方向（branch-first 只描述
     * **第一笔**提交）。`--merge` 复用这条 PR 时，squash 标题若仍按 branch-first 推导，
     * 主干上就落一行「标题与内容不符」的历史。这里让 get-pull 带 `title` 回来，
     * 断言 merge-pull 的 `--commit-title` 用的是它。 */
    const { tmpRoot, gitDir } = proofRoot("platform-title");
    try {
      const heard: Array<string> = [];
      const base = fake({ chain: true });
      const run = overrideRun(base, {
        "get-pull":
          '{"status":200,"data":{"number":777,"title":"feat(ship): 评审在平台上改过的标题","is_merged":true,"mergeable_state":"mergeable"}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        args: ["--merge"],
      });
      const merge = base.calls.find((c) => c.includes("merge-pull")) ?? "";
      expect(merge, "squash 标题没用平台上那条现标题").toContain(
        "--commit-title feat(ship): 评审在平台上改过的标题",
      );
      expect(merge).not.toContain("(#");
      expect(heard.join("\n")).toContain("标题取自 platform");
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("响应能解析但没有 PR 号时，不许念出「已建」—— 那句成功必须有号撑着", async () => {
    /* 实测踩过的外形：`cnb pulls post-pull` 的响应**能解析**、`data` 里却没有号
     * （第一次撞到它是 #2057：提交信息被 `pnpm run` 压成一整行，发出去的标题就是那一坨），
     * 而上一版先打印 `✓ 已建 PR #null` 再回来看值 —— 平台上根本没有那个 PR，
     * 屏幕上写着成功。所以这一格把「念出口」排在「验到有号」之后，并把响应原文
     * 与 stderr 一起转述出来：这一族宁可说一句「没跑起来」，也不许替执行者总结。 */
    const heard: Array<string> = [];
    const base = fake();
    const run = (cmd: string, args: Array<string>): MainFakeResult => {
      if (cmd === "cnb" && args.join(" ").includes("post-pull")) {
        return {
          status: 0,
          stdout: '{"status":400,"data":{"message":"title invalid"}}',
          stderr: "cnb: bad request",
          error: null,
        };
      }
      return base.run(cmd, args);
    };
    const code = await main({
      root: process.cwd(),
      run,
      log: (s: string) => heard.push(s),
      probeCnb: () => true,
      args: [],
    });
    const all = heard.join("\n");
    expect(all, "没有号却念了「已建」").not.toContain("已建 PR");
    expect(all).toContain("没有 PR 号");
    // 执行者的原话必须能看见 —— 只说一句「没有结论」等于把线索吞了。
    expect(all).toContain("title invalid");
    expect(all).toContain("bad request");
    expect(code).toBe(CODE.NOT_RUN);
  });

  it("建 PR 后打 dev 标签，并**独立回读**才念成功（回执不算结论，ISSUE #2204）", async () => {
    const { tmpRoot, gitDir } = proofRoot("author-label");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls": '{"status":200,"data":[]}',
        "post-pull-labels": '{"status":200}',
        "list-pull-labels": '{"status":200,"data":[{"name":"处理人:yuedu-win"}]}',
        "post-pull": '{"status":201,"data":{"number":2999}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
        args: ["--no-wait"],
      });
      const all = heard.join("\n");
      expect(code).toBe(CODE.GREEN);
      expect(base.calls).toContain(
        "cnb pulls post-pull-labels --repo moon-read/comfy-app-t3 --number 2999 --labels 处理人:yuedu-win -v",
      );
      expect(base.calls).toContain(
        "cnb pulls list-pull-labels --repo moon-read/comfy-app-t3 --number 2999 -v",
      );
      // 顺序：先打、再独立回读。反过来写等于拿上一次的状态给自己作证。
      const applyAt = base.calls.findIndex((c) => c.includes("post-pull-labels"));
      const readAt = base.calls.findIndex((c) => c.includes("list-pull-labels"));
      expect(applyAt).toBeGreaterThanOrEqual(0);
      expect(readAt).toBeGreaterThan(applyAt);
      expect(all).toContain("✓ PR #2999 标签 处理人:yuedu-win 已回读");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("回执 200 但回读里没有那个标签 ⇒ 不念「已回读」，也不改退码", async () => {
    const { tmpRoot, gitDir } = proofRoot("author-label-missing");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls": '{"status":200,"data":[]}',
        "post-pull-labels": '{"status":200}',
        "list-pull-labels": '{"status":200,"data":[]}',
        "post-pull": '{"status":201,"data":{"number":3002}}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
        args: ["--no-wait"],
      });
      const all = heard.join("\n");
      expect(all).not.toContain("已回读");
      expect(all).toContain("没有落地证明");
      // 手工补的那条命令必须给全 —— 只说「没打上」等于把下一步吞了。
      expect(all).toContain(
        "cnb pulls post-pull-labels --repo moon-read/comfy-app-t3 --number 3002 --labels 处理人:yuedu-win -v",
      );
      // 留痕是读数，不是闸（#2175 同一条）：标签没落地照样走到 GREEN。
      expect(code).toBe(CODE.GREEN);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("复用已有 PR 而没人填过名字 ⇒ 用取来的短名打标签，并念「这是取的」", async () => {
    const { tmpRoot, gitDir } = proofRoot("author-label-reuse");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls":
          '{"status":200,"data":[{"number":2888,"head":{"ref":"refs/heads/feat/x"},"base":{"ref":"refs/heads/master"}}]}',
        "post-pull-labels": '{"status":200}',
        "list-pull-labels": '{"status":200,"data":[{"name":"处理人:yuedu-win"}]}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        env: {},
        args: ["--no-wait"],
      });
      const all = heard.join("\n");
      expect(code).toBe(CODE.GREEN);
      expect(all).toContain("复用，不重建");
      // 没填 ⇒ 不阻断：名字由取值链给，但要念出「这是取的」并给出能固定的下一动作。
      /* 这一跑没有把 `root` 指到临时目录（`main()` 的 root 就是本仓），所以不钉绝对路径 ——
       * 绝对路径那一形由 `whoamiLines` / `issueAuthoring` 的用例钉着。 */
      expect(all).toContain("是**取的**");
      expect(all).toContain("COMFYAPP_DEV_HANDLE");
      expect(all).toContain("pnpm env:init");
      /* 与「填过」那一支的差别只在话术（谁的名字、是不是取的）：取值链给了短名，
       * 标签就照打 —— 过去那支要么打 `处理人:undefined`，要么让「这台机器上没人配」
       * 变成「这张 PR 没有处理人」，两种都更坏。 */
      expect(
        base.calls.find((c) => c.includes("post-pull-labels")),
        "取来的短名也要真的落成标签",
      ).toContain("处理人:");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("复用已有 PR 且配了 handle ⇒ 同样打标签并回读", async () => {
    const { tmpRoot, gitDir } = proofRoot("author-label-reuse-ok");
    try {
      const heard: Array<string> = [];
      const base = fake();
      const run = overrideRun(base, {
        "list-pulls":
          '{"status":200,"data":[{"number":2888,"head":{"ref":"refs/heads/feat/x"},"base":{"ref":"refs/heads/master"}}]}',
        "post-pull-labels": '{"status":200}',
        "list-pull-labels": '{"status":200,"data":[{"name":"处理人:yuedu-win"}]}',
      });
      const code = await main({
        root: tmpRoot,
        run,
        log: (s: string) => heard.push(s),
        probeCnb: () => true,
        resolveGitDir: () => gitDir,
        env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
        args: ["--no-wait"],
      });
      expect(code).toBe(CODE.GREEN);
      expect(base.calls).toContain(
        "cnb pulls post-pull-labels --repo moon-read/comfy-app-t3 --number 2888 --labels 处理人:yuedu-win -v",
      );
      expect(heard.join("\n")).toContain("✓ PR #2888 标签 处理人:yuedu-win 已回读");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("--whoami：只读自查，一次也不碰 cnb，也不受 master 守卫影响", async () => {
    const heard: Array<string> = [];
    const base = fake({ branch: "master" });
    const code = await main({
      root: process.cwd(),
      run: base.run,
      log: (s: string) => heard.push(s),
      probeCnb: () => {
        throw new Error("--whoami 不该探 cnb");
      },
      env: { COMFYAPP_DEV_HANDLE: "yuedu-win" },
      args: ["--whoami"],
    });
    expect(code).toBe(CODE.GREEN);
    expect(base.calls.filter((c) => c.startsWith("cnb "))).toEqual([]);
    const all = heard.join("\n");
    expect(all).toContain("处理人:yuedu-win");
    expect(all).toContain("提单人:yuedu-win");
    expect(all).toContain("cnb pulls post-pull-labels");
    expect(all).toContain("cnb pulls list-pull-labels");
  });

  describe("ISSUE #3083：阶段化进度输出 —— 「走到哪了」每一格都有身份", () => {
    /* 进度（▶ 走到哪）与退码（结论：exit N 是哪一类）是两套信息：这一组钉的是
     * 前者 —— 每一格至少一条「阶段名 + 关键身份」的结构化行，且身份取自**平台回读**
     * （PR 标题、合并 sha、issue state），不是本地推的。形状唯一出处 `ship-stage.mjs`。 */
    const GET_PULL_TITLED =
      '{"status":200,"data":{"number":777,"title":"fix(ship): 阶段进度 (#3083)","state":"open","mergeable_state":"mergeable","is_merged":true}}';
    const ISSUE_CLOSED =
      '{"status":200,"data":{"state":"closed","state_reason":"completed","closed_at":"2026-11-03T01:02:03.000Z","body":"x"}}';

    it("整链：预检 → 推送 → 复用 PR → 等 CI → 合并 → 关单 → 清分支，每格一条带身份的阶段行", async () => {
      const { tmpRoot, gitDir } = proofRoot("stages-chain");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true, branchSubjects: ["fix(ship): 阶段进度 (#3083)"] });
        const run = overrideRun(base, {
          "get-pull": GET_PULL_TITLED,
          "update-issue": '{"status":200,"data":{}}',
          "get-issue": ISSUE_CLOSED,
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--merge", "--clean-branch", "--close-issue"],
        });
        expect(code).toBe(CODE.GREEN);
        const all = heard.join("\n");
        expect(all).toContain(
          "[ship] ▶ 预检通过 | branch=feat/x | sha=d02ec963 | repo=moon-read/comfy-app-t3 | 碎片=1 份",
        );
        expect(all).toContain("[ship] ▶ 分支推送 | branch=feat/x | remote=cnb | sha=d02ec963");
        /* 标题是**平台回读**的（get-pull 那份），不是 branch-first 本地推导的。 */
        expect(all).toContain(
          "[ship] ▶ 复用 PR | pr=777 | title=fix(ship): 阶段进度 (#3083) | state=open",
        );
        expect(all).toContain("[ship] ▶ 等 CI | build=cnb-267-1k5h0qvib | sha=d02ec963 | pr=777");
        expect(all).toContain(
          "[ship] ▶ 合并 | pr=777 | form=squash | sha=906bce4c | target=master",
        );
        expect(all).toContain(
          "[ship] ▶ 关单 | issue=3083 | state=closed | state_reason=completed | closed_at=2026-11-03T01:02:03.000Z",
        );
        expect(all).toContain("[ship] ▶ 清分支 | branch=feat/x | remote=已删 | local=已删");
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("新建 PR 那一格同样报「新建 PR」与平台回读的标题", async () => {
      const { tmpRoot, gitDir } = proofRoot("stages-create");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true });
        const run = overrideRun(base, {
          "--state open": '{"status":200,"data":[]}',
          "post-pull": '{"status":201,"data":{"number":3001}}',
          "get-pull":
            '{"status":200,"data":{"number":3001,"title":"新建的 PR 标题","state":"open","mergeable_state":"mergeable","is_merged":false}}',
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--no-wait"],
        });
        expect(code).toBe(CODE.GREEN);
        expect(heard.join("\n")).toContain(
          "[ship] ▶ 新建 PR | pr=3001 | title=新建的 PR 标题 | state=open",
        );
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("冲突中断：退 3，报 PR 号 + 冲突面文件（merge-tree 只读探测）+「平台不会跑 CI」", async () => {
      const { tmpRoot, gitDir } = proofRoot("stages-conflict");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true });
        const run = (cmd: string, args: Array<string>): MainFakeResult => {
          const key = args.join(" ");
          if (cmd === "cnb" && key.includes("get-pull")) {
            return {
              status: 0,
              stdout:
                '{"status":200,"data":{"number":777,"title":"冲突的那条 PR","state":"open","mergeable_state":"conflict","blocked_on":"code_conflict","is_merged":false}}',
              stderr: "",
              error: null,
            };
          }
          if (cmd === "git" && key.includes("merge-tree")) {
            /* 两个调用点问的是**同一个命令的两种形态**，答的却是两件事：
             *   · 合并态复算（ISSUE #5560）：`merge-tree --write-tree <基线> HEAD` ——
             *     它问「合并态那棵树造不造得出」；这里答「造得出」；
             *   · 冲突面探测（`ship-stage.mjs`）：同一个命令 + `--name-only`（还带
             *     `-c core.quotePath=false`）—— 它问「哪些文件在打架」；这里答 2 个。
             * 真实形状：退 1 = 有冲突；stdout = tree OID + 逐行文件名 + 空行 + informational。 */
            return args[0] === "merge-tree"
              ? {
                  status: 0,
                  stdout: `${"c".repeat(40)}\n`,
                  stderr: "",
                  error: null,
                }
              : {
                  status: 1,
                  stdout:
                    "a6348597d63a8c5d94c0f1b98f20da0aebce55c6\nsrc/a.ts\nsrc/b.ts\n\nAuto-merging src/a.ts\nCONFLICT (content): Merge conflict in src/a.ts\n",
                  stderr: "",
                  error: null,
                };
          }
          return base.run(cmd, args);
        };
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: [],
        });
        expect(code).toBe(CODE.CONFLICT);
        const all = heard.join("\n");
        expect(all).toContain("[ship] ▶ 复用 PR | pr=777 | title=冲突的那条 PR | state=open");
        expect(all).toContain(
          "[ship] ▶ 冲突 | pr=777 | base=cnb/master | blocked_on=code_conflict | files=2 个",
        );
        /* 冲突面逐文件一行、不截断 —— 解冲突的人按这份清单逐个开文件。 */
        expect(all).toContain("[ship]   冲突文件：src/a.ts");
        expect(all).toContain("[ship]   冲突文件：src/b.ts");
        expect(all).toContain("平台不会为这条 PR 派生 CI");
        expect(all).toContain("git fetch cnb && git merge cnb/master");
        /* 冲突当场收口：build 列表一眼都不该再拉。 */
        expect(base.calls.some((c) => c.includes("get-build-logs"))).toBe(false);
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("关单失败分支：回读 state 不是 closed ⇒ 红，阶段行照实报 state=open", async () => {
      const { tmpRoot, gitDir } = proofRoot("stages-close-red");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true, branchSubjects: ["fix(ship): 阶段进度 (#3083)"] });
        const run = overrideRun(base, {
          "get-pull": GET_PULL_TITLED,
          "update-issue": '{"status":200,"data":{}}',
          "get-issue": '{"status":200,"data":{"state":"open"}}',
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--merge", "--close-issue"],
        });
        expect(code).toBe(CODE.RED);
        const all = heard.join("\n");
        expect(all).toContain("[ship] ▶ 关单 | issue=3083 | state=open | state_reason=(无)");
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("reportStage：空值不落（不许出现 `title=` 这种占位冒充读数）", () => {
      const lines: Array<string> = [];
      reportStage((s: string) => lines.push(s), "阶段", {
        a: 1,
        b: "",
        c: null,
        d: undefined,
        e: "x",
      });
      expect(lines).toEqual(["[ship] ▶ 阶段 | a=1 | e=x"]);
    });

    it("conflictFiles：按真实形状三段分型 —— 退 1 取名字段、退 0 是干净合并、其余才是探测不到", () => {
      expect(
        conflictFiles({
          run: (_cmd: string, _args: Array<string>): MainFakeResult => {
            throw new Error("基线缺时不许发这一问");
          },
          baseRef: null,
        }),
      ).toBeNull();
      /* 老 git 没有 --write-tree / 基线缺：退 128/129 才是「探测不到」（退 1 是冲突本身）。 */
      expect(
        conflictFiles({
          run: () => ({ status: 129, stdout: "", stderr: "老 git 没有 --write-tree", error: null }),
          baseRef: "cnb/master",
        }),
      ).toBeNull();
      /* 冲突的真实形状：首行 tree OID 不是文件名，名字段到空行为止（空行后是 Auto-merging 那段）。 */
      expect(
        conflictFiles({
          run: () => ({
            status: 1,
            stdout:
              "a6348597d63a8c5d94c0f1b98f20da0aebce55c6\na.ts\nb.ts\n\nAuto-merging a.ts\nCONFLICT (content): Merge conflict in a.ts\n",
            stderr: "",
            error: null,
          }),
          baseRef: "cnb/master",
        }),
      ).toEqual(["a.ts", "b.ts"]);
      /* 退 0 = 干净合并，stdout 只有 OID —— 把 OID 当冲突文件念出来就是「冲突文件：a634…」（实测踩到）。 */
      expect(
        conflictFiles({
          run: () => ({
            status: 0,
            stdout: "1c1314c5e4d742ffb86dfc50e8fe7742e6282ae9\n",
            stderr: "",
            error: null,
          }),
          baseRef: "cnb/master",
        }),
      ).toEqual([]);
      /* 退 1 而 stdout 空：形状对不上，不猜。 */
      expect(
        conflictFiles({
          run: () => ({ status: 1, stdout: "", stderr: "", error: null }),
          baseRef: "cnb/master",
        }),
      ).toBeNull();
    });
  });

  describe("ISSUE #3059：is_merged / state 缺键三态分型 —— 走 main() 整链的三格", () => {
    it("落地守卫（#2250 路径）：closed 清单里 sha 相同但 is_merged 缺键 ⇒ 退 5，不建幽灵 PR", async () => {
      const { tmpRoot, gitDir } = proofRoot("3059-landed-unknown");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true });
        const run = overrideRun(base, {
          "--state open": '{"status":200,"data":[]}',
          "--state closed":
            '{"status":200,"data":[{"number":2237,"head":{"sha":"d02ec96364d5f3713b77c91b0d3fe789878f1747"},"title":"旧的那条"}]}',
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: [],
        });
        expect(code).toBe(CODE.READOUT_MISSING);
        const all = heard.join("\n");
        expect(all).toContain("落地判读缺数");
        expect(all).toContain("PR #2237");
        expect(all).toContain("退 5 READOUT_MISSING");
        /* 没读数 ⇒ 一次都不许发建 PR 那一跳。 */
        expect(base.calls.some((c) => c.includes("post-pull"))).toBe(false);
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("合并后回读缺 is_merged 键 ⇒ 退 5，不按「没合上」落红（行为变更：此前退 1）", async () => {
      const { tmpRoot, gitDir } = proofRoot("3059-merge-unknown");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true });
        const run = overrideRun(base, {
          "get-pull":
            '{"status":200,"data":{"number":777,"mergeable_state":"mergeable","state":"open","title":"fix(ship): 阶段进度"}}',
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--merge"],
        });
        expect(code).toBe(CODE.READOUT_MISSING);
        const all = heard.join("\n");
        expect(all).toContain("回读 is_merged=(缺键)");
        expect(all).toContain("缺 `is_merged` 键");
        expect(all).toContain("退 5 READOUT_MISSING");
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("关单回读缺 state 键 ⇒ 退 5，不按「没关成」落红", async () => {
      const { tmpRoot, gitDir } = proofRoot("3059-close-unknown");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true, branchSubjects: ["fix(ship): 阶段进度 (#3083)"] });
        const run = overrideRun(base, {
          "update-issue": '{"status":200,"data":{}}',
          "get-issue": '{"status":200,"data":{"state_reason":"completed"}}',
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--merge", "--close-issue"],
        });
        expect(code).toBe(CODE.READOUT_MISSING);
        const all = heard.join("\n");
        expect(all).toContain("state=(缺键)");
        expect(all).toContain("回读缺 `state` 键 ⇒ 关没关成**没有读数**");
        expect(all).toContain("退 5 READOUT_MISSING");
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });
  });
  /* ── #3512 工作模式：模式是打包旗标的显式别名，展开后与逐枚旗标同义 ── */
  describe("#3512 工作模式：--mode auto / confirm", () => {
    const GET_PULL_TITLED =
      '{"status":200,"data":{"number":777,"title":"fix(ship): 阶段进度 (#3083)","state":"open","mergeable_state":"mergeable","is_merged":true}}';
    const ISSUE_CLOSED =
      '{"status":200,"data":{"state":"closed","state_reason":"completed","closed_at":"2026-11-03T01:02:03.000Z","body":"x"}}';

    it("auto 全托管：一次点名跑完 合并→关单→删分支，结论 0", async () => {
      const { tmpRoot, gitDir } = proofRoot("mode-auto");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true, branchSubjects: ["fix(ship): 阶段进度 (#3083)"] });
        const run = overrideRun(base, {
          "get-pull": GET_PULL_TITLED,
          "update-issue": '{"status":200,"data":{}}',
          "get-issue": ISSUE_CLOSED,
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--mode", "auto"],
        });
        expect(code).toBe(CODE.GREEN);
        const all = heard.join("\n");
        expect(all).toContain("[ship] ▶ 合并 | pr=777 | form=squash");
        expect(all).toContain("[ship] ▶ 关单 | issue=3083 | state=closed");
        expect(all).toContain("[ship] ▶ 清分支 | branch=feat/x | remote=已删 | local=已删");
        const calls = base.calls.join("\n");
        expect(calls).toContain("merge-pull");
        expect(calls).toContain("update-issue");
        expect(calls).toContain("push cnb --delete");
        expect(calls).toContain("branch -D");
        /* 展开语义 = 人亲手给了三枚旗标：与上面 #3083 那格的整链形状逐字同路。 */
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("confirm 拒绝合并：不问也不跑 关单/删分支，跳过被读出来，结论仍 0", async () => {
      const { tmpRoot, gitDir } = proofRoot("mode-confirm-decline");
      try {
        const heard: Array<string> = [];
        const asked: Array<string> = [];
        const base = fake({ chain: true, branchSubjects: ["fix(ship): 阶段进度 (#3083)"] });
        const run = overrideRun(base, {
          "get-pull": GET_PULL_TITLED,
          "update-issue": '{"status":200,"data":{}}',
          "get-issue": ISSUE_CLOSED,
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--mode", "confirm"],
          confirm: (label: string) => {
            asked.push(label);
            return Promise.resolve(false);
          },
        });
        /* 跳过不是失败：与「默认不给 --merge」的那一跳同状态（CI 出终态 + 下一动作）。 */
        expect(code).toBe(CODE.GREEN);
        expect(asked).toEqual(["合并 PR"]);
        const all = heard.join("\n");
        expect(all).toContain("确认模式：合并未授权 ⇒ 跳过");
        expect(all).toContain("pnpm ship --merge");
        expect(all).toContain("确认模式：1 个动作未授权被跳过（合并 PR #777）");
        const calls = base.calls.join("\n");
        expect(calls).not.toContain("merge-pull");
        expect(calls).not.toContain("update-issue");
        expect(calls).not.toContain("branch -D");
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("confirm 全部同意：三个动作都执行（与 auto 同一终点）", async () => {
      const { tmpRoot, gitDir } = proofRoot("mode-confirm-yes");
      try {
        const heard: Array<string> = [];
        const asked: Array<string> = [];
        const base = fake({ chain: true, branchSubjects: ["fix(ship): 阶段进度 (#3083)"] });
        const run = overrideRun(base, {
          "get-pull": GET_PULL_TITLED,
          "update-issue": '{"status":200,"data":{}}',
          "get-issue": ISSUE_CLOSED,
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--mode", "confirm"],
          confirm: (label: string) => {
            asked.push(label);
            return Promise.resolve(true);
          },
        });
        expect(code).toBe(CODE.GREEN);
        expect(asked).toEqual(["合并 PR", "关单", "删分支"]);
        const calls = base.calls.join("\n");
        expect(calls).toContain("merge-pull");
        expect(calls).toContain("update-issue");
        expect(calls).toContain("branch -D");
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("confirm 只拒关单：合并与删分支照走，关单跳过并念手动出口", async () => {
      const { tmpRoot, gitDir } = proofRoot("mode-confirm-close-no");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true, branchSubjects: ["fix(ship): 阶段进度 (#3083)"] });
        const run = overrideRun(base, {
          "get-pull": GET_PULL_TITLED,
          "update-issue": '{"status":200,"data":{}}',
          "get-issue": ISSUE_CLOSED,
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--mode", "confirm"],
          confirm: (label: string) => Promise.resolve(label !== "关单"),
        });
        expect(code).toBe(CODE.GREEN);
        const all = heard.join("\n");
        expect(all).toContain("确认模式：关单未授权 ⇒ 跳过");
        expect(all).toContain("pnpm ship --close-issue");
        expect(all).toContain("确认模式：1 个动作未授权被跳过（关单（--close-issue））");
        const calls = base.calls.join("\n");
        expect(calls).toContain("merge-pull");
        expect(calls).not.toContain("update-issue");
        expect(calls).toContain("branch -D");
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("词表外 ⇒ 退 2 不静默收下，一个写动作都不发", async () => {
      const { run, calls } = fake({ chain: true });
      const heard: Array<string> = [];
      const code = await main({
        ...quiet,
        run,
        log: (s: string) => heard.push(s),
        args: ["--mode", "yolo"],
      });
      expect(code).toBe(CODE.NOT_RUN);
      const all = heard.join("\n");
      expect(all).toContain("--mode 不认识");
      expect(all).toContain("auto / confirm");
      expect(all).toContain("这一跳没有结论");
      expect(calls.join("\n")).not.toContain("merge-pull");
    });

    it("模式与单件动作互斥：--claims 同跑 ⇒ 2（模式先展开，守卫点名的是展开后的旗标）", async () => {
      const { run } = fake({ chain: true });
      const heard: Array<string> = [];
      const code = await main({
        ...quiet,
        run,
        log: (s: string) => heard.push(s),
        args: ["--mode", "auto", "--claims"],
      });
      expect(code).toBe(CODE.NOT_RUN);
      /* 展开发生在解析层 ⇒ 互斥守卫读到的是 `--merge / --close-issue / --clean-branch`
       * 这组展开后的旗标名，不是 `--mode` 这个词 —— 拒绝的依据仍然成立（--claims 与
       * 合并那一族互斥），只是点名的是展开面。 */
      expect(heard.join("\n")).toContain("--merge");
    });
  });
});

/**
 * `--diagnose` 的「还在跑」该念哪句话（ISSUE #2304）。单发读数没有「上一眼」，基数按构建号落在 `.git/` 下分文件；
 * 这组只判纯函数那五条分支 —— 关键是「疑似派发未出勤」要三件同时成立（签名不变 + 到阈值 + 没一格在飞），
 * 缺一件就不许念：那正是 #2184 / #2172 记过的「与正在长跑同形」。
 */
describe("stallReadout：慢、没推进、没派发起来 是三件事（#2304）", () => {
  const SIG_OLD = "b1/pending/0-1+11/37";
  const SIG_NEW = "b1/pending/0-1+30/37";
  const none = { count: 0, names: [] };
  const one = { count: 1, names: ["受影响用例"] };

  it("第一眼看：只落基数，不评价快慢", () => {
    const text = stallReadout({
      signature: SIG_OLD,
      flying: one,
      elapsedMinutes: 0,
      previous: null,
    }).join("\n");
    expect(text).toContain("第一眼看这一跑");
    expect(text).toContain("已落一份基数");
    expect(text).not.toContain("疑似");
  });

  it("落不了基数（git 目录取不到）就说落不了，不念「已落」", () => {
    const text = stallReadout({
      signature: SIG_OLD,
      flying: none,
      elapsedMinutes: 0,
      previous: null,
      stored: false,
    }).join("\n");
    expect(text).toContain("没有可比基数");
    expect(text).toContain("不念停滞");
    expect(text).not.toContain("已落一份基数");
  });

  it("签名变了 ⇒ 在推进，并把上一眼与这一眼并排给出来", () => {
    const text = stallReadout({
      signature: SIG_NEW,
      flying: one,
      elapsedMinutes: 30,
      previous: { signature: SIG_OLD, atMs: 0 },
    }).join("\n");
    expect(text).toContain("在推进");
    expect(text).toContain(SIG_OLD);
    expect(text).toContain(SIG_NEW);
    expect(text).not.toContain("疑似");
  });

  it("签名没变但有格在飞 ⇒ 还在跑（这一档**不许**念成停滞）", () => {
    const text = stallReadout({
      signature: SIG_NEW,
      flying: one,
      elapsedMinutes: 60,
      previous: { signature: SIG_NEW, atMs: 0 },
    }).join("\n");
    expect(text).toContain("还在跑，继续等");
    expect(text).toContain("受影响用例");
    expect(text).not.toContain("疑似");
    expect(text).not.toContain("--rerun-ci");
  });

  it("三件同时成立 ⇒ 念「疑似派发未出勤」，并点名平台不给执行体归属 + 出口 --rerun-ci", () => {
    const text = stallReadout({
      signature: SIG_NEW,
      flying: none,
      elapsedMinutes: DIAGNOSE_STALL_MINUTES,
      previous: { signature: SIG_NEW, atMs: 0 },
    }).join("\n");
    expect(text).toContain("疑似**派发未出勤**");
    expect(text).toContain("runner");
    expect(text).toContain("pnpm ship --rerun-ci");
    expect(text).toContain("仍退 2，不改成红");
  });

  it("签名没变、没格在飞、但没到阈值 ⇒ 先不下判断（阈值这一档是判断的一部分）", () => {
    const text = stallReadout({
      signature: SIG_NEW,
      flying: none,
      elapsedMinutes: DIAGNOSE_STALL_MINUTES - 1,
      previous: { signature: SIG_NEW, atMs: 0 },
    }).join("\n");
    expect(text).toContain("未到");
    expect(text).toContain(String(DIAGNOSE_STALL_MINUTES));
    expect(text).not.toContain("疑似");
    expect(text).not.toContain("--rerun-ci");
  });
});

/**
 * 停摆读数（ISSUE #2901）：一格 `start` 而 `endTime<=startTime`。现场 `cnb-gc2-1k69nm1n6` /
 * `cnb-lpp-1k69nmnu9` 同秒失去心跳，字段自相矛盾（`duration: 5092`、`endTime == startTime`、`status: start`），
 * 平台不出终态、唯一兜底是 8640s 客户端超时，而轮询那一判永不触发（那格就是在飞）—— 故这里钉「念出来本身」。
 */
describe("停摆读数：start 格 + endTime 不大于 startTime（ISSUE #2901）", () => {
  const buildJson = (stages: Array<Record<string, unknown>>) => ({
    data: {
      status: "pending",
      pipelinesStatus: {
        "cnb-gc2-1k69nm1n6-001": {
          id: "cnb-gc2-1k69nm1n6-001",
          name: "pr",
          status: "running",
          stages,
        },
      },
    },
  });
  const start = Date.now() - 30 * 60_000;

  it("端到端：轮询第一眼就念「疑似 runner 失联」，并把两条出口点出来", async () => {
    /* 走真轮询（不吃 `stalledStages` 的结果直接念），因为要钉的正是「它接在轮询里」——
     * 只测那个纯函数，接线断了也照样绿。 */
    const log: Array<string> = [];
    let i = 0;
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-logs") {
        return {
          status: 0,
          stdout: JSON.stringify({
            status: 200,
            data: {
              data: [
                {
                  sn: "b1",
                  sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
                  event: "pull_request",
                },
              ],
            },
          }),
          stderr: "",
          error: null,
        };
      }
      if (args[1] === "get-build-status") {
        i += 1;
        return {
          status: 0,
          stdout: JSON.stringify({
            status: 200,
            data: {
              sn: "b1",
              status: i >= 10 ? "success" : "pending",
              pipelinesStatus: {
                "p-001": {
                  id: "p-001",
                  name: "pr",
                  status: "running",
                  stages: [
                    {
                      id: "stage-5",
                      name: "分支守卫",
                      status: "start",
                      startTime: start,
                      endTime: start,
                      duration: 5092,
                    },
                  ],
                },
              },
            },
          }),
          stderr: "",
          error: null,
        };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const out = await pollUntilTerminal({
      run,
      log: (l) => log.push(l),
      slug: "org/repo",
      newSha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
      now: () => 0,
      sleep: () => undefined,
    });
    const all = log.join("\n");
    expect(all).toContain("疑似 runner 失联");
    expect(all).toContain("分支守卫");
    expect(all).toContain("--rerun-ci");
    expect(all).toContain("8640s");
    // 只念一次：同一句话每 20 秒复述一遍与复述「没变化」同类（那一格在飞，断流掐不掉它）。
    expect(all.split("疑似 runner 失联").length - 1).toBe(1);
    // 它是读数，不改退码：这一跑最后仍是平台自己给的终态。
    expect(out.buildState).toBe("green");
  });

  it("停摆读数不出现在「走完的格」上：结束 > 开始 ⇒ 一个字都不说", () => {
    const text = stallReadoutLines({
      signature: "b1/pending/0-1+0/2",
      sn: "b1",
      stalled: stalledStages(
        buildJson([
          {
            id: "stage-1",
            name: "准备",
            status: "success",
            startTime: start,
            endTime: start + 900,
          },
        ]),
      ),
      minutes: 10,
      slug: "org/repo",
    });
    expect(text).toEqual([]);
  });

  it("负控制：start 格但还没到阈值 ⇒ 不下「停摆」的判断（阈值是这一判的一部分）", () => {
    const text = stallReadoutLines({
      signature: "b1/pending/0-1+0/2",
      sn: "b1",
      stalled: stalledStages(
        buildJson([
          { id: "stage-1", name: "分支守卫", status: "start", startTime: start, endTime: start },
        ]),
      ),
      minutes: 600,
      slug: "org/repo",
    });
    expect(text).toEqual([]);
  });

  it("负控制：`pending` 的格不算停摆（它还没开跑，没有心跳可言）", () => {
    const got = stalledStages(
      buildJson([
        {
          id: "stage-2",
          name: "合并形态复核",
          status: "pending",
          startTime: start,
          endTime: start,
        },
      ]),
    );
    expect(got).toEqual([]);
  });

  it("`--diagnose` 那一支也要念（只读复核的入口不许只字不提）", () => {
    const log: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      if (args[1] === "get-build-status") {
        return {
          status: 0,
          stdout: JSON.stringify(
            buildJson([
              {
                id: "stage-5",
                name: "分支守卫",
                status: "start",
                startTime: start,
                endTime: start,
              },
            ]),
          ),
          stderr: "",
          error: null,
        };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const code = runDiagnose({
      run,
      log: (l) => log.push(l),
      slug: "org/repo",
      cnbOk: true,
      sn: "cnb-gc2-1k69nm1n6",
    });
    const all = log.join("\n");
    expect(all).toContain("疑似 runner 失联");
    // 仍在跑 ⇒ 仍是 2（没拿到测量 ≠ 测量结果是红的）。
    expect(code).toBe(CODE.NOT_RUN);
  });
});

/**
 * `--rerun-ci` 那一格（ISSUE #2354）：平台侧没有 PR 重跑入口（`cnb build` 只有 start/stop，`--event` 只认
 * `api_trigger` 前缀），故它是「红了的 PR 再跑一次」唯一的名字；它推空提交，而 D0 有两步读暂存区、把空索引
 * 读成「取不到判决面 ⇒ 退 2」⇒ 钩子拦下提交。这里钉的不是返回值，是那一调带没带上说出来的意图。
 */
describe("--rerun-ci：空提交要说出自己的意图，否则 D0 把它读成「取不到面」", () => {
  type RunCall = {
    args: Array<string>;
    cmd: string;
    opts?: { env?: Record<string, string> } | undefined;
  };

  function rerunIo(env: { branch?: string; commitStatus?: number; dryRun?: boolean }) {
    const seen: Array<RunCall> = [];
    const log: Array<string> = [];
    const run = (cmd: string, args: Array<string>, opts?: { env?: Record<string, string> }) => {
      seen.push({ cmd, args, opts });
      if (args[0] === "commit") {
        return {
          status: env.commitStatus ?? 0,
          stdout: "",
          stderr:
            env.commitStatus !== undefined && env.commitStatus !== 0
              ? "no changes added to commit"
              : "",
          error: null,
        };
      }
      if (args[0] === "rev-parse") {
        return { status: 0, stdout: "abc123\n", stderr: "", error: null };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const code = runRerunCiStage({
      up: { remote: "cnb" },
      branch: env.branch ?? "feat/x",
      root: "G:/nowhere",
      log: (s: string) => log.push(s),
      run,
      relay: () => undefined,
      opt: { dryRun: env.dryRun ?? false },
    });
    return { code, log: log.join("\n"), seen };
  }

  it("提交那一调带上刻意空提交的旗标（不带 = 这条路还是死的）", () => {
    const { code, seen, log } = rerunIo({});
    const commit = seen.find((c) => c.args[0] === "commit");
    expect(commit, "没有伸手去 commit").toBeTruthy();
    expect(commit!.args).toContain("--allow-empty");
    expect(commit!.opts?.env?.[EMPTY_COMMIT_ENV], "旗标没带上，D0 仍会退 2").toBe("1");
    expect(code).toBe(0);
    // 成功时钩子只留一行「入选档位全部通过」⇒ 这枚旗标由发起方在回执里说出口（读者在那一屏）。
    expect(log).toContain(EMPTY_COMMIT_ENV);
    // push 那一跳不带旗标：它是 git 动作，不是门禁的输入。
    const push = seen.find((c) => c.args[0] === "push");
    expect(push?.opts?.env?.[EMPTY_COMMIT_ENV]).toBeUndefined();
  });

  it("dry-run 一个字都不执行，但把「将带哪个旗标」念出来", () => {
    const { code, log, seen } = rerunIo({ dryRun: true });
    expect(seen).toHaveLength(0);
    expect(code).toBe(0);
    expect(log).toContain(`--allow-empty`);
    expect(log).toContain(EMPTY_COMMIT_ENV);
  });

  it("在 master 上不做这件事（那一跳要的是有 PR 的分支）", () => {
    const { code, log, seen } = rerunIo({ branch: "master" });
    expect(seen).toHaveLength(0);
    expect(code).toBe(2);
    expect(log).toContain("换到 PR 分支");
  });
});

/**
 * `--rerun-ci` 的只读前置读数（ISSUE #3341）：动手前按当前 head 的 sha 归属最近一条
 * build、念终态 —— 在跑的（再推是重复派生）、红的（带红在哪些格 + 节点形提醒）、被取消的
 * （重跑正是对的）。它是**读数不是闸**：所有情形下空提交照推、退码不变；读数取不到
 * （cnb 不在 / 列表取不到 / 归属不到）念一句照实，不冒充结论。
 */
describe("--rerun-ci 前置读数（ISSUE #3341）：读数不是闸，推不推仍由人", () => {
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
 * `--stage-log`（ISSUE #2455）：绿跑里取「某一格到底念了什么」。① 按格名取正文并带完整日志行号（不必手工拼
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
    // 平台的 `duration` 是毫秒（#2442 同一格）：印成人读的时长而不是 `470000s`。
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

describe("parseArgs：--stage-log 的形状（自由文本 + 可选构建号）", () => {
  it("只给格名 ⇒ 不设构建号（走按 HEAD 归属那一路）", () => {
    const got = parseArgs(["--stage-log", "受影响用例"]);
    expect(got.stageLog).toBe(true);
    expect(got.stageLogSn).toBeNull();
    expect(got.stageLogRef).toBe("受影响用例");
    expect(got.stageLogBad).toEqual([]);
  });

  it("构建号 + 格名 ⇒ 各归各位", () => {
    const got = parseArgs(["--stage-log", "cnb-68q-1k5sc5kgq", "受影响用例"]);
    expect(got.stageLogSn).toBe("cnb-68q-1k5sc5kgq");
    expect(got.stageLogRef).toBe("受影响用例");
  });

  it("格名**没加引号**带空格 ⇒ 拼回完整一串（切一截就必然反查落空）", () => {
    const got = parseArgs(["--stage-log", "cnb-68q-1k5sc5kgq", "API", "文档生成与自检"]);
    expect(got.stageLogSn).toBe("cnb-68q-1k5sc5kgq");
    expect(got.stageLogRef).toBe("API 文档生成与自检");
  });

  it("等号写法与空格写法同形，且不吞后面的旗标", () => {
    expect(parseArgs(["--stage-log=stage-27"]).stageLogRef).toBe("stage-27");
    const next = parseArgs(["--stage-log", "stage-27", "--dry-run"]);
    expect(next.stageLogRef).toBe("stage-27");
    expect(next.dryRun).toBe(true);
  });

  it("只给构建号、没给格名 ⇒ 记进 bad（不能默默去读一格不存在的东西）", () => {
    const got = parseArgs(["--stage-log", "cnb-68q-1k5sc5kgq"]);
    expect(got.stageLogSn).toBe("cnb-68q-1k5sc5kgq");
    expect(got.stageLogBad).toEqual(["(缺点名哪一格)"]);
  });
});

/* ISSUE #3206：落盘回读点挂在 `main()` 的**唯一出口**上。模块级用例管的是
 * `ship-result.mjs` 自己的形状；这一组管的是「编排层真的把它接上了」，以及
 * 「注入调用不会把本机真实检出的『上一次 ship』写成测试假读数」。 */
describe("ISSUE #3206：main() 的落盘回读点挂载", () => {
  const minimal = {
    root: process.cwd(),
    log: () => undefined,
    probeCnb: () => true,
  };

  it("显式给 shipResultResolve ⇒ 退 2 也写终态，不是只留一笔 running", async () => {
    const gitDir = mkdtempSync(path.join(os.tmpdir(), "ship-3206-"));
    try {
      const code = await main({
        ...minimal,
        args: ["--merg"],
        shipResultResolve: () => gitDir,
      });
      expect(code).toBe(CODE.NOT_RUN);
      const reading = readShipResult(process.cwd(), () => gitDir);
      expect(reading.found).toBe(true);
      expect(reading.result).toMatchObject({ status: "not-run", exitCode: 2 });
      expect(reading.result?.lineCount).toBeGreaterThan(0);
      expect(reading.result?.finishedAt).not.toBeNull();
    } finally {
      rmSync(gitDir, { recursive: true, force: true });
    }
  });

  it("不给 shipResultResolve ⇒ 真实检出的落盘结论一个字都不变", async () => {
    const before = JSON.stringify(readShipResult(process.cwd()));
    await main({ ...minimal, args: ["--merg"] });
    expect(JSON.stringify(readShipResult(process.cwd()))).toBe(before);
  });
});

/* ── `pnpm ship --result`：本机「状态 + 事件」只读口（ISSUE #3923）──────────
 * 数据源只有落盘那份快照，一次也不碰平台（连 cnb 都不 probe）。这里钉三件事：
 * 读不到不冒充结论、human / json 两种形态、与显式动作互斥。 */
describe("ship --result：状态 + 事件只读口（ISSUE #3923）", () => {
  let gitDir: string;
  beforeEach(() => {
    gitDir = mkdtempSync(path.join(os.tmpdir(), "ship-result-flag-"));
  });
  afterEach(() => {
    rmSync(gitDir, { recursive: true, force: true });
  });
  const run = (args: Array<string>, log: Array<string>) =>
    main({
      args,
      log: (l: string) => log.push(l),
      probeCnb: () => {
        throw new Error("--result 不该 probe cnb（它在 probe 之前就分派完了）");
      },
      root: process.cwd(),
      resolveGitDir: () => gitDir,
    });

  it("没有落盘读数 ⇒ 0 + 明说不构成结论（一次也不 probe cnb）", async () => {
    const log: Array<string> = [];
    const code = await run(["--result"], log);
    const text = log.join("\n");
    expect(code).toBe(CODE.GREEN);
    expect(text).toContain("没有上一次 ship 的落盘读数");
    expect(text).toContain("结论：exit 0");
    /* #4764：只读口的 0 只表示这次读成功，收尾不许复用写链的码表词。 */
    expect(text).not.toContain("全绿到终态");
  });

  it("#4764：被跟踪那一跑还在 running ⇒ 退 4，收尾不写「全绿到终态」", async () => {
    /* 现场：后台 ship --no-wait 跑到 push 段，--result 正文先警告「没给结论」，
     * 末行却打「结论：exit 0 —— 全绿到终态」。现在退出码是 4（无终态）、
     * 结论词改成「单件动作完成」，两行不再自相矛盾。 */
    const sink = createShipResultSink({
      root: process.cwd(),
      resolve: () => gitDir,
      args: ["--no-wait"],
    });
    sink.append("[ship] ▶ 已提交（门槛全过）");
    const log: Array<string> = [];
    const code = await run(["--result"], log);
    const text = log.join("\n");
    expect(code).toBe(CODE.CI_PENDING);
    expect(text).toContain("没给结论");
    expect(text).not.toContain("全绿到终态");
    expect(text).toContain("单件动作完成");
  });

  it("有落盘读数 ⇒ 摘要 + 事件时间线；--result=json 出原始 JSON", async () => {
    const sink = createShipResultSink({
      root: process.cwd(),
      resolve: () => gitDir,
      args: ["--no-wait"],
    });
    sink.append("[ship] ▶ 新建 PR | pr=3923 | state=open");
    sink.finish(0);
    const log: Array<string> = [];
    expect(await run(["--result"], log)).toBe(CODE.GREEN);
    const text = log.join("\n");
    expect(text).toContain("单件动作完成");
    expect(text).not.toContain("全绿到终态");
    expect(text).toContain("▶ 新建 PR | pr=3923 | state=open");
    expect(text).toContain("· stage · 新建 PR · pr=3923 state=open");
    expect(text).toContain("· finished · exit=0 status=green");

    const jsonLog: Array<string> = [];
    expect(await run(["--result=json"], jsonLog)).toBe(CODE.GREEN);
    /* JSON 是一条 log（内含换行）；其后还有 finish() 的结论行，只看首条。
     * 字符串断言代替 JSON.parse：`parsed.found` 那一族 any 扩散是 lint 的硬红。 */
    const jsonText = jsonLog[0] ?? "";
    expect(jsonText).toContain('"found": true');
    expect(jsonText).toContain('"pr": 3923');
    expect(jsonText).toContain('"kind": "finished"');
  });

  it("与显式动作同行 ⇒ 2（只读一次只做一件）", async () => {
    const log: Array<string> = [];
    const code = await run(["--result", "--merge"], log);
    expect(code).toBe(CODE.NOT_RUN);
    expect(log.join("\n")).toContain("--result 只读、一次只做一件：不与 --merge 同跑");
  });

  it("只读口不落盘：即使处在 CLI 入口，--result 也不改写那份文件（#3923）", async () => {
    /* 后台那一跑的活读数在盘上；查询自己再写一份（write-ahead 一创建就写 running）
     * 会把它覆盖掉 —— 轮询的眼睛毁掉它正在看的东西。 */
    const sink = createShipResultSink({
      root: process.cwd(),
      resolve: () => gitDir,
      args: ["--no-wait"],
    });
    sink.append("[ship] ▶ 等 CI | build=cnb-x | pr=3923");
    const file = path.join(gitDir, "ship-result.json");
    const before = readFileSync(file, "utf8");
    const log: Array<string> = [];
    await main({
      args: ["--result"],
      log: (l: string) => log.push(l),
      probeCnb: () => true,
      root: process.cwd(),
      resolveGitDir: () => gitDir,
      shipResultResolve: () => gitDir,
    });
    expect(readFileSync(file, "utf8")).toBe(before);
  });
});

/* ── 写侧快动作也不落盘（ISSUE #4510）──────────────────────────────────────
 * 现场：流程长跑（--mode auto 等 CI）期间，一笔 --comment 快动作收口时把自己的
 * 结论覆盖进 `.git/ship-result.json`，status=running 的活读数被掩掉 ⇒
 * `pnpm ship:wait` 拿旧结论当终态、等错对象。单件动作（读的 + 写的）都不写，
 * 这份文件只当「流程那一跑」的账。 */
describe("写侧快动作不落盘（ISSUE #4510）", () => {
  it("--comment 收口不改写 status=running 的活读数", async () => {
    const gitDir = mkdtempSync(path.join(os.tmpdir(), "ship-4510-"));
    try {
      const sink = createShipResultSink({
        root: process.cwd(),
        resolve: () => gitDir,
        args: ["--mode", "auto"],
      });
      sink.append("[ship] ▶ 等 CI | build=cnb-d4h-1k7phkuvk | pr=4468");
      const file = path.join(gitDir, "ship-result.json");
      const before = readFileSync(file, "utf8");

      const log: Array<string> = [];
      /* 缺 --body-file ⇒ --comment 在任何平台调用之前就退 2；这里只看落盘那一格。 */
      await main({
        args: ["--comment", "4468"],
        log: (l: string) => log.push(l),
        probeCnb: () => true,
        root: process.cwd(),
        resolveGitDir: () => gitDir,
        shipResultResolve: () => gitDir,
      });
      expect(readFileSync(file, "utf8")).toBe(before);
    } finally {
      rmSync(gitDir, { recursive: true, force: true });
    }
  });

  it("#5239：--find-issues / --screenshot-reply / --edit-issue 收口都不改写活快照", async () => {
    /* 现场：后台 ship 等 CI（status=running）期间跑 `--find-issues` 查重，它的
     * 单件结论覆盖掉活快照 ⇒ `ship:wait` 把旧结论当终态、等错对象（#4510 同形）。
     * 这三个是当时手写白名单漏掉的较新动作；逐个拿真 `main()` 跑一遍落盘那格。 */
    const cases = [
      ["--find-issues", "串行 读盘"],
      ["--screenshot-reply", "4764", "--file", "/tmp/x.png"],
      ["--edit-issue", "4764"],
    ];
    await Promise.all(
      cases.map(async (args) => {
        const gitDir = mkdtempSync(path.join(os.tmpdir(), "ship-5239-"));
        try {
          const sink = createShipResultSink({
            root: process.cwd(),
            resolve: () => gitDir,
            args: ["--mode", "auto"],
          });
          sink.append("[ship] ▶ 等 CI | build=cnb-5239 | pr=5238");
          const file = path.join(gitDir, "ship-result.json");
          const before = readFileSync(file, "utf8");

          const log: Array<string> = [];
          await main({
            args,
            log: (l: string) => log.push(l),
            probeCnb: () => true,
            root: process.cwd(),
            resolveGitDir: () => gitDir,
            shipResultResolve: () => gitDir,
          });
          expect(readFileSync(file, "utf8"), args.join(" ")).toBe(before);
        } finally {
          rmSync(gitDir, { recursive: true, force: true });
        }
      }),
    );
  });
});

/* ── `pnpm ship --status`：每一格状态的只读统一查询口（ISSUE #3811）──────────
 * 判定本体全部复用既有执行者（classifyBuildOutcome / readPullVerdict / issues get），
 * 这一组用例钉三件事：退码映射只有一份、命令行形状只有一份、读面一次也不写平台。 */
describe("ship --status：目标解析与退码映射（ISSUE #3811）", () => {
  it("parseStatusTarget：#号 / 裸号 / 分支名 / 空值，refs/heads 前缀剥掉", () => {
    expect(parseStatusTarget("#3804")).toEqual({ kind: "pr", number: 3804 });
    expect(parseStatusTarget("3804")).toEqual({ kind: "pr", number: 3804 });
    expect(parseStatusTarget("feat/x")).toEqual({ kind: "branch", name: "feat/x" });
    expect(parseStatusTarget("refs/heads/feat/x")).toEqual({ kind: "branch", name: "feat/x" });
    expect(parseStatusTarget("")).toBeNull();
    expect(parseStatusTarget(null)).toBeNull();
  });

  it("statusExitCode：退码映射只有一份（绿/红/合并/缺键/冲突/无终态/没提过PR）", () => {
    const base = {
      pullFound: true,
      windowComplete: true,
      isMergedTri: "not_merged" as const,
      mergeable: "mergeable" as const,
      ciState: "green" as const,
    };
    expect(statusExitCode(base)).toBe(CODE.GREEN);
    expect(statusExitCode({ ...base, isMergedTri: "merged" as const })).toBe(CODE.GREEN);
    expect(statusExitCode({ ...base, ciState: "red" as const })).toBe(CODE.RED);
    expect(statusExitCode({ ...base, mergeable: "conflict" as const })).toBe(CODE.CONFLICT);
    expect(statusExitCode({ ...base, isMergedTri: "unknown" as const })).toBe(CODE.NOT_RUN);
    expect(statusExitCode({ ...base, ciState: "running" as const })).toBe(CODE.CI_PENDING);
    expect(statusExitCode({ ...base, ciState: "cancelled" as const })).toBe(CODE.CI_PENDING);
    expect(statusExitCode({ ...base, ciState: "no-build" as const })).toBe(CODE.CI_PENDING);
    expect(statusExitCode({ ...base, ciState: "not-read" as const })).toBe(CODE.NOT_RUN);
    /* 生命周期先于 CI 收口（#5458）：关闭未合并的 PR 拿它的历史绿读数念绿 = 把
     * 「已放弃」读成「已交付」；缺键也不猜。不传 `pullLifecycle`（老调用形状）时
     * 与引入这一格之前逐字一致（按 open 读）。 */
    expect(
      statusExitCode({
        ...base,
        ciState: "green" as const,
        pullLifecycle: "closed-unmerged" as const,
      }),
    ).toBe(CODE.NOT_RUN);
    expect(statusExitCode({ ...base, pullLifecycle: "unknown" as const })).toBe(CODE.NOT_RUN);
    expect(statusExitCode({ ...base, pullLifecycle: "merged" as const })).toBe(CODE.GREEN);
    /* 分支没提过 PR：窗口取满是正面事实（退 1 提醒），扫到上界是没取到（退 2）。 */
    expect(
      statusExitCode({ ...base, pullFound: false, windowComplete: true, ciState: "not-read" }),
    ).toBe(CODE.RED);
    expect(
      statusExitCode({ ...base, pullFound: false, windowComplete: false, ciState: "not-read" }),
    ).toBe(CODE.NOT_RUN);
  });
});

describe("ship --status：只读状态口整链（ISSUE #3811，假执行者）", () => {
  const MERGED_PULL = {
    status: 200,
    data: {
      number: 3804,
      state: "closed",
      is_merged: true,
      mergeable_state: "merged",
      title: "fix(x): 子页签加载收窄（#3800） (#3804)",
      head: { ref: "refs/heads/fix/3800", sha: "752272cbb734acc83702016e94ce272a9279681c" },
      base: { ref: "refs/heads/master" },
    },
  };
  const OPEN_PULL = {
    status: 200,
    data: {
      number: 3810,
      state: "open",
      is_merged: false,
      mergeable_state: "mergeable",
      title: "feat(y): 下一件（#3811）",
      head: { ref: "refs/heads/feat/3811", sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747" },
      base: { ref: "refs/heads/master" },
    },
  };
  const GREEN_STATUS = {
    status: 200,
    data: {
      status: "success",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "success",
          stages: [{ status: "success", name: "GA 回调结论回读", id: "stage-0" }],
        },
      },
    },
  };
  const FAILED_STATUS = {
    status: 200,
    data: {
      status: "error",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "error",
          stages: [
            { status: "success", name: "安装依赖", id: "stage-0" },
            { status: "error", name: "受影响用例", id: "stage-1" },
          ],
        },
      },
    },
  };
  const RUNNING_STATUS = {
    status: 200,
    data: {
      status: "pending",
      pipelinesStatus: {
        "p-001": {
          id: "p-001",
          name: "质量门禁",
          status: "running",
          stages: [
            { status: "success", name: "安装依赖", id: "stage-0" },
            {
              status: "running",
              name: "受影响用例",
              id: "stage-1",
              startTime: "2026-11-14T10:00:00Z",
            },
          ],
        },
      },
    },
  };
  const ISSUE_CLOSED = {
    status: 200,
    data: { number: 3800, state: "closed", state_reason: "completed" },
  };
  const ISSUE_OPEN = {
    status: 200,
    data: { number: 3811, state: "open", state_reason: "open" },
  };

  /** 假执行者：与 --diagnose 那组同一形状（读数按命令 + 参数分发）。 */
  function statusIo(opts: {
    branch?: string;
    builds?: Array<unknown>;
    buildStatus?: unknown;
    issues?: Record<string, unknown>;
    openOrAllPulls?: Array<unknown>;
    pull?: unknown;
    stageDetail?: unknown;
  }) {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const ok = (stdout: string): FakeResult => ({ status: 0, stdout, stderr: "", error: null });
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
        return ok(opts.branch ?? "feat/3811");
      }
      if (cmd === "git" && key.includes("rev-parse --verify --quiet")) {
        return ok("d02ec9");
      }
      if (cmd === "git" && key.includes("get-url")) {
        return ok("https://cnb.cool/moon-read/comfy-app-t3\n");
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "get-pull") {
        return ok(opts.pull ? JSON.stringify(opts.pull) : "");
      }
      if (cmd === "cnb" && args[0] === "pulls" && args[1] === "list-pulls") {
        const list = opts.openOrAllPulls ?? [];
        return ok(JSON.stringify({ status: 200, data: list }));
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-logs") {
        return ok(JSON.stringify({ status: 200, data: opts.builds ?? [] }));
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-status") {
        return ok(JSON.stringify(opts.buildStatus ?? null));
      }
      if (cmd === "cnb" && args[0] === "build" && args[1] === "get-build-stage") {
        return ok(JSON.stringify(opts.stageDetail ?? {}));
      }
      if (cmd === "cnb" && args[0] === "issues" && args[1] === "get-issue") {
        const num = String(args[args.indexOf("--number") + 1] ?? "");
        return ok(JSON.stringify(opts.issues?.[num] ?? { status: 200, data: { state: "open" } }));
      }
      return ok("");
    };
    return { run, calls, log };
  }

  /* root 注入到临时目录：`.git/ship-result.json` 是**这台检出**的事实源（#3206），
   * 不注入的话真实 ship 跑的落盘读数会泄进用例 —— 恰好是 ship-result.mjs 文件头
   * 点名要防的那件事。 */
  const runMain = (f: ReturnType<typeof statusIo>, args: Array<string>) =>
    main({
      args,
      run: f.run,
      log: (l: string) => f.log.push(l),
      root: mkdtempSync(path.join(os.tmpdir(), "ship-status-test-")),
    });

  it("已合并 PR（点名号）⇒ 0：PR / CI / 关单 / 上一次跑四格一行不缺，一次也不写平台", async () => {
    const f = statusIo({
      pull: MERGED_PULL,
      builds: [
        {
          sn: "cnb-m1",
          sha: "752272cbb734acc83702016e94ce272a9279681c",
          event: "pull_request",
          createTime: "2026-11-14T09:00:00Z",
        },
      ],
      buildStatus: GREEN_STATUS,
      issues: { "3800": ISSUE_CLOSED },
    });
    const code = await runMain(f, ["--status", "3804"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.GREEN);
    expect(text).toContain("目标：PR #3804（来源：点名）");
    expect(text).toContain("is_merged=true");
    expect(text).toContain("CI：绿");
    expect(text).toContain("GA 回读");
    expect(text).toContain("关单：#3800 · state=closed");
    expect(text).toContain("本地上一次跑：没有落盘读数");
    /* 只读：一条写动作都没发。 */
    for (const write of ["post-", "merge-pull", "update-issue", "delete-", "create-issue"]) {
      expect(
        f.calls.some((c) => c.includes(write)),
        `发了写动作：${write}`,
      ).toBe(false);
    }
  });

  it("开放 PR + CI 红 ⇒ 1：指向 --diagnose，不在这里抄逐格读数", async () => {
    const f = statusIo({
      pull: OPEN_PULL,
      builds: [
        {
          sn: "cnb-r1",
          sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
          event: "pull_request",
          createTime: "2026-11-14T10:00:00Z",
        },
      ],
      buildStatus: FAILED_STATUS,
      stageDetail: { status: 200, data: { error: "", content: [" × 真失败行"] } },
      issues: { "3811": ISSUE_OPEN },
    });
    const code = await runMain(f, ["--status", "3810"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.RED);
    expect(text).toContain("CI：红");
    expect(text).toContain("pnpm ship --diagnose cnb-r1");
    expect(text).toContain("关单：#3811 · state=open");
    expect(text).toContain("未关");
  });

  it("开放 PR + CI 绿 ⇒ 0：下一动作是 --merge（合并要人点名）", async () => {
    const f = statusIo({
      pull: OPEN_PULL,
      builds: [
        {
          sn: "cnb-g1",
          sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
          event: "pull_request",
          createTime: "2026-11-14T10:00:00Z",
        },
      ],
      buildStatus: GREEN_STATUS,
    });
    const code = await runMain(f, ["--status", "3810"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.GREEN);
    expect(text).toContain("CI：绿");
    expect(text).toContain("pnpm ship --merge");
  });

  it("CI 在跑 ⇒ 4（无终态），不给绿也不给红", async () => {
    const f = statusIo({
      pull: OPEN_PULL,
      builds: [
        {
          sn: "cnb-p1",
          sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
          event: "pull_request",
          createTime: "2026-11-14T10:00:00Z",
        },
      ],
      buildStatus: RUNNING_STATUS,
    });
    const code = await runMain(f, ["--status", "3810"]);
    expect(code).toBe(CODE.CI_PENDING);
    expect(f.log.join("\n")).toContain("CI：在跑");
  });

  it("关闭未合并的 PR ⇒ 2（没有结论）：不再读 CI、不念绿，出口念「它没有下一跑」（#5458）", async () => {
    /* 现场（#5451）：`state=closed` + `is_merged=false`，而它的历史 build 是绿的 ——
     * 照旧念绿会把「已放弃」读成「已交付」。 */
    const closedUnmerged = {
      status: 200,
      data: {
        ...OPEN_PULL.data,
        state: "closed",
        is_merged: false,
        mergeable_state: "mergeable",
      },
    };
    const f = statusIo({
      pull: closedUnmerged,
      builds: [
        {
          sn: "cnb-old1",
          sha: "d02ec96364d5f3713b77c91b0d3fe789878f1747",
          event: "pull_request",
          createTime: "2026-11-14T10:00:00Z",
        },
      ],
      buildStatus: GREEN_STATUS,
    });
    const code = await runMain(f, ["--status", "3810"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.NOT_RUN);
    expect(text).toContain("lifecycle=closed-unmerged");
    expect(text).toContain("已关闭、未合并");
    expect(text).not.toContain("CI：绿");
    /* 那条 build 读数的命令一次也没发出去 —— 不是「念了但被覆盖」。 */
    expect(f.calls.some((c) => c.includes("get-build-logs"))).toBe(false);
    expect(f.calls.some((c) => c.includes("get-build-status"))).toBe(false);
  });

  it("分支名目标：清单窗口取满且没命中 ⇒ 1（没提过 PR，与 --branches 同判）", async () => {
    const f = statusIo({ branch: "feat/none", openOrAllPulls: [] });
    const code = await runMain(f, ["--status", "feat/none"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.RED);
    expect(text).toContain("没提过 PR");
    expect(text).toContain("pnpm ship");
  });

  it("点名号取不到 ⇒ 2（没有结论），不冒充「没提过 PR」", async () => {
    const f = statusIo({ pull: null });
    const code = await runMain(f, ["--status", "9999"]);
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.log.join("\n")).toContain("取不到");
  });

  it("冲突 PR ⇒ 3：当场念解冲突出口，不去问 build", async () => {
    const conflicted = {
      status: 200,
      data: { ...OPEN_PULL.data, mergeable_state: "conflict", blocked_on: "code_conflict" },
    };
    const f = statusIo({ pull: conflicted });
    const code = await runMain(f, ["--status", "3810"]);
    const text = f.log.join("\n");
    expect(code).toBe(CODE.CONFLICT);
    expect(text).toContain("冲突");
    expect(text).toContain("git merge");
    expect(f.calls.some((c) => c.includes("get-build-logs"))).toBe(false);
  });

  it("缺省目标 = 当前分支；在主干上回落「上一次跑的 PR」（来源念出来）", async () => {
    const f1 = statusIo({
      pull: OPEN_PULL,
      branch: "feat/3811",
      openOrAllPulls: [OPEN_PULL.data],
      builds: [],
    });
    const code1 = await runMain(f1, ["--status"]);
    expect(code1).toBe(CODE.CI_PENDING);
    expect(f1.log.join("\n")).toContain("目标：分支 feat/3811（来源：当前分支）");

    /* 主干上没有工作分支的 PR：读落盘那份「上一次跑」（注入，不碰真 .git）。
     * main() 没有这格的注入口 ⇒ 直接打 runStatus（装配层同一份 io 注入）。 */
    const f2 = statusIo({ pull: MERGED_PULL, branch: "master", builds: [] });
    const code2 = runStatus({
      run: f2.run,
      log: (l: string) => f2.log.push(l),
      slug: "moon-read/comfy-app-t3",
      cnbOk: true,
      target: null,
      dryRun: false,
      localBranch: "master",
      trunkBranch: "master",
      root: "/tmp/does-not-matter",
      /* currentArgv 与夹具记录的 argv 不同 ⇒ 那份记录不会被当成「这一跑自己」跳过。 */
      currentArgv: ["--status"],
      readLastRun: () => ({
        found: true,
        path: "/tmp/ship-result.json",
        reason: "ok",
        result: {
          version: 1,
          status: "green",
          startedAt: "2026-11-14T08:40:00.000Z",
          finishedAt: null,
          interruptedBy: null,
          pid: 1,
          cwd: "/tmp",
          argv: ["ship", "--merge"],
          branch: "master",
          headSha: null,
          repo: "moon-read/comfy-app-t3",
          pr: 3804,
          stages: [],
          lines: [],
          lineCount: 0,
          truncated: false,
          exitCode: 0,
          conclusion: "[ship] 结论：exit 0 —— 全绿到终态",
          events: [],
          eventsTruncated: false,
        },
      }),
    });
    expect(code2).toBe(CODE.GREEN);
    expect(f2.log.join("\n")).toContain("来源：上一次跑的落盘读数");
    expect(f2.log.join("\n")).toContain("目标：PR #3804");
    expect(f2.log.join("\n")).toContain("exit 0 —— 全绿到终态");
  });

  it("#3923：本地上一次跑补「走到哪」一行；完整事件时间线归 --result，不在这里抄", () => {
    const f = statusIo({ pull: OPEN_PULL, builds: [], buildStatus: GREEN_STATUS });
    const code = runStatus({
      run: f.run,
      log: (l: string) => f.log.push(l),
      slug: "moon-read/comfy-app-t3",
      cnbOk: true,
      target: "3810",
      dryRun: false,
      localBranch: "feat/3811",
      trunkBranch: "master",
      root: "/tmp/does-not-matter",
      /* currentArgv 与夹具记录的 argv 不同 ⇒ 那份记录不会被当成「这一跑自己」跳过。 */
      currentArgv: ["--status", "3810"],
      readLastRun: () => ({
        found: true,
        path: "/tmp/ship-result.json",
        reason: "ok",
        result: {
          version: 2,
          status: "running",
          startedAt: "2026-11-15T08:00:00.000Z",
          finishedAt: null,
          interruptedBy: null,
          pid: 1,
          cwd: "/tmp",
          argv: ["--no-wait"],
          branch: "feat/3811",
          headSha: "d02ec96",
          repo: "moon-read/comfy-app-t3",
          pr: 3810,
          stages: ["预检通过 | branch=feat/3811", "等 CI | build=cnb-g2 | pr=3810"],
          lines: [],
          lineCount: 2,
          truncated: false,
          exitCode: null,
          conclusion: null,
          events: [],
          eventsTruncated: false,
        },
      }),
    });
    expect(code).toBe(CODE.CI_PENDING);
    const text = f.log.join("\n");
    expect(text).toContain("本地上一次跑：2026-11-15T08:00:00.000Z · status=running");
    expect(text).toContain("本地上一次跑走到哪：▶ 等 CI | build=cnb-g2 | pr=3810");
    expect(text).not.toContain("事件（");
  });

  it("--dry-run：只打印计划，一条 cnb 都不发", async () => {
    const f = statusIo({});
    const code = await runMain(f, ["--status=3810", "--dry-run"]);
    expect(code).toBe(CODE.GREEN);
    expect(f.log.join("\n")).toContain("--dry-run 计划");
    expect(f.calls.some((c) => c.startsWith("cnb pulls"))).toBe(false);
  });

  it("与显式动作同行 ⇒ 2（一次只做一件，读数不许被读成动作）", async () => {
    const f = statusIo({ pull: MERGED_PULL });
    const code = await runMain(f, ["--status", "--merge"]);
    expect(code).toBe(CODE.NOT_RUN);
    expect(f.log.join("\n")).toContain("只读、一次只做一件");
    expect(f.calls.some((c) => c.includes("get-pull"))).toBe(false);
  });
});

describe("ship --status：本地上一次跑那格的自指面（#3206 write-ahead）", () => {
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
              title: "fix(x): …（#3800） (#3804)",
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

describe("staleBaseReading：基线混有已 squash 落地的旧提交（ISSUE #4951，读数不是闸）", () => {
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

describe("noCommitModes：跳过提交段那一跳的三种用法（ISSUE #5489）", () => {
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

  it("#5489：冲突面只剩 --allow-staged；--add / --message* 不再被判矛盾", () => {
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

describe("noCommitOutsideHeadReading：HEAD 之外改动面的纯函数读数（ISSUE #5255）", () => {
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

describe("本地同步结论按真实结果分岔（ISSUE #5559）", () => {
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
    /* 这一条就是 #5559 的现场：上一行 exit 128、下一行还在说「已同步」。 */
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
