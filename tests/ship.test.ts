/* sequential-await: 用例逐轮 await 以保持断言顺序与桩状态 */
/**
 * `pnpm ship`（`scripts/ship*.mjs` 族）的取数判据：只测「从外部执行者把结论读对」，流程本身各有判据不重测（AGENTS 24）。
 * 最贵的失效是读错字段却不报错：`status:200` 当终态、并行会话挑错 build、「没列表」≠「没我这条」（ISSUE #2027 实测）。
 * 故负控制各留一条；新增组第一步问 `getCurrentTest()?.result?.state` —— vitest 5 的 `-t` 不跳未命中用例体，`passed` 里混着没断言过的绿。
 */
import { spawnSync } from "node:child_process";
import fs, { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { fragRoot } from "./helpers/ship-fixtures";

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

import { CODE, readPullCreateError } from "../scripts/ship/ship-core.mjs";
/* push 失败的分型跟着「git 吐回什么原话」动，住在自己那份里（ISSUE #5490 拆出来的）。 */
import { readListTotalPages } from "../scripts/ship/ship-scan.mjs";
import {
  PR_ALREADY_OPEN_ERRCODE,
  readCreatedPullNumber,
} from "../scripts/ship/ship-pull-reuse.mjs";
/* 旗标层单独一份（ISSUE #2491）：这一族的用例读的是「命令行长什么样」，不是「执行者给了什么读数」。 */
import {
  buildPullBody,
  capDiffstat,
  mentionsCloses,
  PULL_BODY_LIMIT,
} from "../scripts/ship/ship-pull-body.mjs";
import { createOrReusePull } from "../scripts/ship/ship-platform.mjs";
import { conflictFiles, reportStage } from "../scripts/ship/ship-stage.mjs";
import { main } from "../scripts/ship/ship.mjs";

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
