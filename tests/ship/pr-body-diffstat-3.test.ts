// ship 的取数判据（原 `tests/ship.test.ts` 的 diffstat describe 按子域拆出，用例体逐行搬移、不重排）。
import { describe, expect, it } from "vitest";
import { CODE, readPullCreateError } from "../../scripts/ship/ship-core.mjs";
import {
  PR_ALREADY_OPEN_ERRCODE,
  readCreatedPullNumber,
} from "../../scripts/ship/ship-pull-reuse.mjs";
import { PULL_BODY_LIMIT } from "../../scripts/ship/ship-pull-body.mjs";
import { createOrReusePull } from "../../scripts/ship/ship-platform.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";

const H = "#";

describe("PR 正文：diffstat 是摘要而不是清单（下：正文写入与平台错误）", () => {
  const ok = (stdout: string): FakeResult => ({
    status: 0,
    stdout,
    stderr: "",
    error: null,
  });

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

  it("那次改动：复用 PR 未给 --title ⇒ 念「标题未刷新」，不再两头沉默", () => {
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

  it("复用 PR 带图正文：平台把图片相对链接改写成绝对地址后回读仍一致 ⇒ stop:null（那次改动）", () => {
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
    // 平台拒的是 UTF-8 字节数，不是字符数（中文按字节算，那次改动 同款口径）。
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

  /* ── 那次改动：建 PR 响应取号认两种来源 ──────────────────────────────────
   * 成功取 data.number；409「已有开放 PR」取 data.errparam.number。旧版只认前者，
   * list-pulls 抖动时误判无 PR、真去建、撞 409，号在响应里却退 2。 */
  it("readCreatedPullNumber：成功取 data.number，409 已有开放 PR 取 errparam.number（那次改动）", () => {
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

  it("readCreatedPullNumber：别的 errcode / 缺 errparam / 非数字号一律取不到，不猜（那次改动）", () => {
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

  it("建 PR 撞 409 已有开放 PR ⇒ 复用那个号继续走，不落 exit 2（那次改动）", () => {
    /* 复现 issue 现场：list-pulls 抖动没读到开放清单 ⇒ 走建 PR ⇒ 平台 409 拒绝，
     * 号在 errparam.number 里。旧版把这一格判 exit 2；现在应复用 那次改动。 */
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
    expect(all).toContain(`已有开放 PR ${H}4316`);
    expect(all).toContain("复用，不重建");
    expect(all).not.toContain("没有 PR 号");
    expect(all, "复用不是本次新建，不许念「已建」").not.toContain(`✓ 已建 PR ${H}4316`);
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

  it("栈式复用正文：diffstat 跟平台 base.ref，不是本地 upstream（那次改动）", () => {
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

  it("平台 base.ref 解析不到 ⇒ 退回 upstream 并明念「没有跟随 base.ref」（那次改动）", () => {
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
});
