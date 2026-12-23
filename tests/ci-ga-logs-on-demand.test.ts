/* sequential-await: 逐个前提串行验，顺序即读数 */
/**
 * `scripts/ci/ci-ga-logs-on-demand.mjs` 的判据（ISSUE #3667 判绿按需发起）。
 *
 * 钉住最容易静默失效的几件：
 *   ① 前提不全 ⇒ 没判过（2），不是绿；
 *   ② 请求体带 pr_number / relay_scope=all / head_sha，且复用 `dispatchRequest`
 *      （不是另抄一份 URL / 头 / 令牌接法）；
 *   ③ `--dry-run` 一条网络都不发，且请求体里没有令牌；
 *   ④ 三态：204 送达 / 非 204 红 / 前提不全没判过；
 *   ⑤ 令牌只接在发送那一跳、不落日志（硬规则 17）。
 */
import { describe, expect, it } from "vitest";

import { CODE } from "../scripts/ci/ci-ga-dispatch.mjs";
import {
  main,
  ON_DEMAND_SCOPE,
  ON_DEMAND_WORKFLOW,
  onDemandInputs,
  readPullBaseSha,
  resolveOnDemandContext,
} from "../scripts/ci/ci-ga-logs-on-demand.mjs";

const BASE_ENV = {
  CNB_COMMIT: "a".repeat(40),
  GA_LOG_PR_NUMBER: "3667",
  GITHUB_MIRROR_REPO: "wuxianyuedu/comfy-app",
  GITHUB_MIRROR_TOKEN: "ghp_supersecret_token_value",
};

/** 收集屏幕行。 */
function lines() {
  const out: Array<string> = [];
  return { log: (l: string) => out.push(l), out };
}

describe("① 前提：缺令牌 / PR 号就是没判过", () => {
  it("齐全时可发起", () => {
    expect(resolveOnDemandContext(BASE_ENV)).toMatchObject({
      ok: true,
      pr: "3667",
      repo: "wuxianyuedu/comfy-app",
    });
  });
  it("缺 GITHUB_MIRROR_TOKEN / PR 号不是纯数字 ⇒ 退 2", async () => {
    for (const env of [
      Object.fromEntries(Object.entries(BASE_ENV).filter(([k]) => k !== "GITHUB_MIRROR_TOKEN")),
      { ...BASE_ENV, GA_LOG_PR_NUMBER: "" },
      { ...BASE_ENV, GA_LOG_PR_NUMBER: "pr-3667" },
    ]) {
      const { out, log } = lines();
      const code = await main({
        argv: [],
        env,
        fetchImpl: () => Promise.reject(new Error("不该发网络")),
        log,
      });
      expect(code).toBe(CODE.NO_FACT);
      expect(out.join("\n")).toContain("前提不成立");
    }
  });
  it("缺省镜像仓坐标回落到固定值；GA_LOG_HEAD_SHA 可覆盖 checkout 那笔", () => {
    expect(
      resolveOnDemandContext({ GA_LOG_PR_NUMBER: "9", GITHUB_MIRROR_TOKEN: "t" }),
    ).toMatchObject({ ok: true, repo: "wuxianyuedu/comfy-app" });
    expect(resolveOnDemandContext({ ...BASE_ENV, GA_LOG_HEAD_SHA: "b".repeat(40) })).toMatchObject({
      ok: true,
      headSha: "b".repeat(40),
    });
  });
});

describe("② 请求体：只带非空 inputs，复用 dispatchRequest", () => {
  it("onDemandInputs 带 pr_number + relay_scope=all；run_id 空时不带", () => {
    expect(onDemandInputs({ headSha: "x", pr: "3667", runId: "" })).toEqual({
      pr_number: "3667",
      relay_scope: "all",
    });
    expect(onDemandInputs({ headSha: "x", pr: "3667", runId: "4242" })).toEqual({
      pr_number: "3667",
      relay_scope: "all",
      run_id: "4242",
    });
    expect(ON_DEMAND_SCOPE).toBe("all");
    expect(ON_DEMAND_WORKFLOW).toBe("pr-gate.yml");
  });

  /* ISSUE #6091：按需派发过去从不带目标提交 ⇒ GA 侧 relay marker 的 `sha=` 恒空串，
   * 本地读者既念不出「这条日志属于哪一笔」，也判不出「派发的那一条落地了没有」
   * （现场：拿别人 PR 上那条空 sha 的 scope=all 冒充本次）。 */
  it("onDemandInputs 带 GA_LOG_MERGE_SHA 时透传成 merge_sha（#6091）", () => {
    expect(
      onDemandInputs({ headSha: "x", mergeSha: "a".repeat(40), pr: "3667", runId: "" }),
    ).toEqual({
      merge_sha: "a".repeat(40),
      pr_number: "3667",
      relay_scope: "all",
    });
    /* 空串不带（少带几个键 ⇒「按需档到底改了哪几格」一眼可读）。 */
    expect(
      onDemandInputs({ headSha: "x", mergeSha: "", pr: "3667", runId: "" }),
    ).not.toHaveProperty("merge_sha");
  });

  /* ISSUE #6497：run 列表上的可读性。按需档没有 PR 号，过去 GA 那边恒渲染成
   * `PR #manual · <sha>` —— 几十条同形条目只有 sha，认不出在修什么。 */
  it("onDemandInputs 透传 run 标题那两段（pr_label / pr_title），空串不带", () => {
    expect(
      onDemandInputs({
        headSha: "x",
        pr: "3667",
        prLabel: "PR #6513",
        prTitle: "fix(ci): 回调落终态之后，那一眼要再读一次那一格",
        runId: "",
      }),
    ).toEqual({
      pr_label: "PR #6513",
      pr_title: "fix(ci): 回调落终态之后，那一眼要再读一次那一格",
      pr_number: "3667",
      relay_scope: "all",
    });
    /* 取不到就不带 ⇒ GA 侧 `inputs.*` 是空串 ⇒ run 标题退回只念 sha（不编标题）。 */
    expect(onDemandInputs({ headSha: "x", pr: "3667", runId: "" })).not.toHaveProperty("pr_label");
    expect(onDemandInputs({ headSha: "x", pr: "3667", runId: "" })).not.toHaveProperty("pr_title");
  });

  it("resolveOnDemandContext 把 GA_LOG_PR_LABEL / GA_LOG_PR_TITLE 读成 prLabel / prTitle", () => {
    const c = resolveOnDemandContext({
      ...BASE_ENV,
      GA_LOG_PR_LABEL: "PR #6513",
      GA_LOG_PR_TITLE: "fix(ci): 标题",
    });
    expect(c.ok).toBe(true);
    if (!c.ok) {
      throw new Error("unreachable：ok=false 已由上一行断言");
    }
    expect(c.prLabel).toBe("PR #6513");
    expect(c.prTitle).toBe("fix(ci): 标题");
    /* 缺席就是空串（不是 undefined）—— 下游按空串判「不带这一枚」。 */
    const bare = resolveOnDemandContext(BASE_ENV);
    expect(bare.ok).toBe(true);
    if (!bare.ok) {
      throw new Error("unreachable：ok=false 已由上一行断言");
    }
    expect(bare.prLabel).toBe("");
    expect(bare.prTitle).toBe("");
  });

  it("派发前念出「GA run 标题会叫什么」；两段都缺时明说只剩 sha（#6497）", async () => {
    const withLabel = lines();
    await main({
      argv: [],
      env: { ...BASE_ENV, GA_LOG_PR_LABEL: "PR #6513", GA_LOG_PR_TITLE: "fix(ci): 标题" },
      fetchImpl: () => Promise.resolve(new Response(null, { status: 204 })),
      log: withLabel.log,
    });
    expect(withLabel.out.join("\n")).toContain(
      "[ga-logs-on-demand] GA run 标题：PR #6513 · fix(ci): 标题 · <sha>",
    );

    const bare = lines();
    await main({
      argv: [],
      env: BASE_ENV,
      fetchImpl: () => Promise.resolve(new Response(null, { status: 204 })),
      log: bare.log,
    });
    expect(bare.out.join("\n")).toContain("只有 sha");
  });

  it("resolveOnDemandContext 把 GA_LOG_MERGE_SHA 读成 mergeSha，与 headSha 分开", () => {
    const c = resolveOnDemandContext({
      ...BASE_ENV,
      GA_LOG_HEAD_SHA: "b".repeat(40),
      GA_LOG_MERGE_SHA: "a".repeat(40),
    });
    expect(c).toMatchObject({ headSha: "b".repeat(40), mergeSha: "a".repeat(40), ok: true });
    expect(resolveOnDemandContext(BASE_ENV)).toMatchObject({ mergeSha: "", ok: true });
  });

  /* 判决面基线从平台 PR 详情读（`data.base.sha`）：按需档没有 payload ⇒ 过去这一格
   * 恒空 ⇒ 判据记「没判」⇒ 整格红。读不到 ⇒ 空串（判据照旧退「没判」，不编基线）。 */
  it("readPullBaseSha：读 data.base.sha，形状不对/读不到回空串，slug 缺席不起子进程", () => {
    const base = "b".repeat(40);
    const withBase = (data: unknown) => (_cmd: string, _args: Array<string>) => ({
      error: null,
      stderr: "",
      status: 0,
      stdout: `status: 200\n${JSON.stringify({ status: 200, data })}`,
    });
    let calls = 0;
    const count = (data: unknown) => {
      const inner = withBase(data);
      return (cmd: string, args: Array<string>) => {
        calls += 1;
        return inner(cmd, args);
      };
    };
    expect(readPullBaseSha({ pr: "3667", run: count({ base: { sha: base } }), slug: "o/r" })).toBe(
      base,
    );
    expect(calls, "get-pull 至少打一次").toBeGreaterThan(0);
    /* 大写归一成小写；`base` / `sha` 缺键或形状不对 ⇒ 空串。 */
    expect(
      readPullBaseSha({
        pr: "9",
        run: withBase({ base: { sha: base.toUpperCase() } }),
        slug: "o/r",
      }),
    ).toBe(base);
    expect(readPullBaseSha({ pr: "9", run: withBase({ base: {} }), slug: "o/r" })).toBe("");
    expect(readPullBaseSha({ pr: "9", run: withBase({}), slug: "o/r" })).toBe("");
    expect(readPullBaseSha({ pr: "9", run: withBase({ base: { sha: "zzz" } }), slug: "o/r" })).toBe(
      "",
    );
    /* 读不到（非 JSON / 子进程起不来）⇒ 空串，不猜。 */
    const broken = (_c: string, _a: Array<string>) => ({
      error: "ENOENT",
      stderr: "",
      status: 127,
      stdout: "",
    });
    expect(readPullBaseSha({ pr: "9", run: broken, slug: "o/r" })).toBe("");
    /* slug 缺席 ⇒ 一次子进程都不起。 */
    calls = 0;
    expect(readPullBaseSha({ pr: "9", run: count({ base: { sha: base } }), slug: "" })).toBe("");
    expect(calls).toBe(0);
  });

  it("main：现读 PR 基线并把它送成 inputs.base_sha（请求体里读得到）", async () => {
    const base = "b".repeat(40);
    const { out, log } = lines();
    const seen: Array<string> = [];
    const code = await main({
      argv: [],
      env: { ...BASE_ENV, CNB_REPO_SLUG: "o/r" },
      fetchImpl: (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : "";
        seen.push(url, typeof init?.body === "string" ? init.body : "");
        return Promise.resolve(new Response(null, { status: 204 }));
      },
      log,
      run: (_cmd: string, args: Array<string>) => {
        if (args.includes("get-pull")) {
          return {
            error: null,
            stderr: "",
            status: 0,
            stdout: `status: 200\n${JSON.stringify({ status: 200, data: { base: { sha: base } } })}`,
          };
        }
        return { error: null, stderr: "", status: 0, stdout: "" };
      },
    });
    expect(code).toBe(CODE.OK);
    expect(seen.length).toBe(2);
    /* 发出去的请求体里真有 `base_sha`（不是只在变量里存了一下）。 */
    expect(seen[1]).toContain(`"base_sha":"${base}"`);
    expect(out.join("\n")).not.toContain("判决面基线");
  });

  /* 按需档没有 client_payload ⇒ GA 侧 `CNB_PULL_REQUEST_TARGET_SHA` 恒空 ⇒
   * 「格式化提交与行为改动分离」只记「没判」⇒ `重档静态判据` 整格红（搬日志那一跑本该绿）。
   * `inputs.base_sha` 补的就是那条判决面基线（空串不带 —— 缺席 ≠ 填过空值）。 */
  it("onDemandInputs 透传 base_sha（空串不带）", () => {
    const base = "b".repeat(40);
    expect(onDemandInputs({ baseSha: base, headSha: "x", pr: "3667", runId: "" })).toMatchObject({
      base_sha: base,
      pr_number: "3667",
      relay_scope: "all",
    });
    expect(onDemandInputs({ headSha: "x", pr: "3667", runId: "" })).not.toHaveProperty("base_sha");
  });

  /* ISSUE #6189：`head_sha` 空串会覆盖 GA 的缺省 ⇒ 那一跑 checkout 到默认分支 HEAD，
   * 与要核的 PR 那一笔无关。本机点名的那一枚（预合并 sha）在镜像仓里一定检得出来。 */
  it("只有 GA_LOG_MERGE_SHA 时，head_sha 回落到它（不落到空串）", () => {
    const c = resolveOnDemandContext({
      ...BASE_ENV,
      CNB_COMMIT: "",
      GA_LOG_MERGE_SHA: "a".repeat(40),
    });
    expect(c).toMatchObject({ headSha: "a".repeat(40), mergeSha: "a".repeat(40), ok: true });
    /* 显式给了 GA_LOG_HEAD_SHA 就听它的（顺序不变）。 */
    expect(
      resolveOnDemandContext({
        ...BASE_ENV,
        GA_LOG_HEAD_SHA: "b".repeat(40),
        GA_LOG_MERGE_SHA: "a".repeat(40),
      }),
    ).toMatchObject({ headSha: "b".repeat(40) });
  });

  it("dry-run：不发网络，请求体带 inputs 且不含令牌", async () => {
    const { out, log } = lines();
    const code = await main({
      argv: ["--dry-run"],
      env: BASE_ENV,
      fetchImpl: () => Promise.reject(new Error("不该发网络")),
      log,
    });
    expect(code).toBe(CODE.OK);
    const text = out.join("\n");
    expect(text).toContain("DRY-RUN");
    expect(text).toContain('"relay_scope":"all"');
    expect(text).toContain('"pr_number":"3667"');
    expect(text).not.toContain("ghp_supersecret_token_value");
  });
});

describe("③ 三态：204 送达 / 非 204 红 / 令牌不落日志", () => {
  it("204 ⇒ 退 0，读数点名本地站内取回入口", async () => {
    const calls: Array<string> = [];
    /* 204 的 Response body 必须是 null（传空串会抛）。用真 Response：`sendDispatch`
     * 只读 status 与 text()，不需要任何鸭子类型或窄化断言。 */
    const fetchImpl: typeof fetch = (input) => {
      calls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      return Promise.resolve(new Response(null, { status: 204 }));
    };
    const { out, log } = lines();
    const code = await main({ argv: [], env: BASE_ENV, fetchImpl, log });
    expect(code).toBe(CODE.OK);
    expect(calls.length).toBe(1);
    expect(calls[0]).toContain("/actions/workflows/pr-gate.yml/dispatches");
    expect(out.join("\n")).toContain("pnpm ship --gh-logs pr:3667");
    expect(out.join("\n")).not.toContain("ghp_supersecret_token_value");
  });

  it("非 204 ⇒ 退 1，且回显体里的令牌值被抹掉", async () => {
    const fetchImpl: typeof fetch = () =>
      Promise.resolve(new Response(`bad ${BASE_ENV.GITHUB_MIRROR_TOKEN}`, { status: 403 }));
    const { out, log } = lines();
    const code = await main({ argv: [], env: BASE_ENV, fetchImpl, log });
    expect(code).toBe(CODE.FAIL);
    const text = out.join("\n");
    expect(text).toContain("派发被拒：HTTP 403");
    expect(text).not.toContain("ghp_supersecret_token_value");
    expect(text).toContain("***");
  });
});
