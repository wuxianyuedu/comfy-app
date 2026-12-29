// ship 的取数判据（原 `tests/ship.test.ts` 的 diffstat describe 按子域拆出，用例体逐行搬移、不重排）。
import { describe, expect, it } from "vitest";
import { readListTotalPages } from "../../scripts/ship/ship-scan.mjs";
import { capDiffstat, PULL_BODY_LIMIT } from "../../scripts/ship/ship-pull-body.mjs";
import { createOrReusePull } from "../../scripts/ship/ship-platform.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";

const H = "#";

describe("PR 正文：diffstat 是摘要而不是清单（上：摘要形态与上限）", () => {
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
   *  `--page N`（那次改动：复用判定必须翻页，量具得能按页给不同的答案）。 */
  function pullHarness(
    env: {
      /** closed 清单的分页（落地判定那一格用；那次改动 的分支形守卫样本）。 */
      closedPullsPages?: Array<string>;
      echoBody?: boolean;
      /** `echoBody` 时平台回读的 `base.ref`（默认主干；栈式用例给父分支）。 */
      echoBodyBase?: string;
      /** 平台上**已有**的正文（复用路径没给 `--pr-body-file` 时，get-pull 回读拿它）。 */
      existingBody?: string;
      /** 平台上**已有**的标题（复用路径的标题回读比对用；那次改动）。 */
      existingTitle?: string;
      /** `git fetch` 退非 0 且 stdout 无可解析内容 —— 引用可能过期那一格。 */
      fetchFail?: boolean;
      getPull?: FakeResult;
      /** 首拉就取不到（stdout 里没有可解析 JSON）—— `scanPullPages` 的 `ran=false` 那一格。 */
      openPullsFail?: boolean;
      openPullsPages?: Array<string>;
      /** 覆盖 io 里的 `explicitTitle`（默认「fix(x): 一句话说得完」；那次改动 的标题用例用）。 */
      overrideExplicitTitle?: string | null;
      patchPull?: FakeResult;
      postPull?: FakeResult;
      /** 平台落库时对正文的改写（那次改动：上传图片的相对链接 → 绝对地址）。 */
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
           * 模拟平台对正文内容的改写（图片链接绝对化，那次改动）。 */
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
        /* 不给就回空（回读没跑起来）—— 正好也是「按未知处理、不拦」的夹具（那次改动）。 */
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

  describe("readListTotalPages：平台清单规模读数的三种形状与缺键回落（那次改动）", () => {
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

  it("复用按页扫：目标 PR 被挤出第一页也认得到（那次改动），且复用了就不许再建", () => {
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

  it("平台明确还有下一页（totalPages>1）时，第一页不满页大小也要继续翻（那次改动）", () => {
    /* 那次改动 现场：目标 PR 那次改动 是这条分支的开放 PR，被排序挤到第 2 页；平台第一页只返回
     * 2 条（< 页大小 20），旧判据「不满页 ⇒ 到顶」当场 break，判成「没有开放 PR」并新建了
     * 那次改动 —— 而 那次改动 一直 open、CI 全绿。平台响应里明明带 totalPages/total 说还有更多，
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
      `复用命中还发 post-pull，长出来的就是第二条 PR（${H}4767 现场）`,
    ).toBe(false);
  });

  it("翻页撞上界：5 页 / 100 条仍未命中 ⇒ 明念上界与 409 风险，且仍走建 PR（那次改动）", () => {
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

  it("开放清单一页都取不到 ⇒ 明念「无法判断是否已有 PR」且仍继续建 PR（那次改动）", () => {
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
});
