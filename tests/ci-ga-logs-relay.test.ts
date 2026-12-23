/* sequential-await: 逐个失败档串行验，互不并发 */
/**
 * `scripts/ci/ci-ga-logs-relay.mjs` 的判据（ISSUE #3437 GA 侧搬运）。
 *
 * 钉住最容易静默失效的几件：
 *   ① marker 评论正文带 run / sha / pr / jobs / bytes 身份读数与附件链；
 *   ② `parseRelayComment` 认得回（含平台补成绝对 URL 的链接）；
 *   ③ 前提不全 ⇒ 没判过（2），不是绿；
 *   ④ 脱敏：正文里的令牌形状 / env 形状进 CNB 之前抹成 `<redacted>`；
 *   ⑤ 只搬失败 job：判绿的 job 不进包；没有失败 job ⇒ 不发评论；
 *   ⑥ `relayLogs` 走「上传链接 → PUT → 发 PR 评论」三步，缺一步即没判过；
 *   ⑦ base64 载体：PUT 的是 gzip→base64 的纯文本，不是二进制（端到端探针结论）；
 *   ⑧ 送达/判决并列读数（ISSUE #3452）：复用结论折叠、三档自洽、不进 marker；
 *   ⑨ PR 描述镜像（ISSUE #3454）：读改写只换自己那块、人工描述逐字保留、
 *      评论仍是权威读源、专用令牌缺席/GET 失败/PATCH 失败都不改送达结论。
 *   ⑩ 判绿按需全量：scope=all 收 success job、旧评论（无 scope）回落 failed。
 *   ⑪ 身份读数（ISSUE #6124）：写者侧不再对「认不出身份」沉默，marker 的 `sha=`
 *      只写认得出来的值（认不出仍是空串，读者侧判据不改）。
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { CODE } from "../scripts/ci/ci-github-mirror-push.mjs";
import {
  RELAY_EMPTY_DIGEST_LINE,
  relayMarkerLine,
  relayVerdictLine,
} from "../scripts/ci/ci-ga-logs-comment.mjs";
import {
  collectFailedJobLogs,
  main,
  mergeRelayDescription,
  mirrorRelayDescription,
  parseRelayComment,
  relayCommentBody,
  relayIdentityReadout,
  relayIdentitySha,
  relayLogs,
  RELAY_DESCRIPTION_END,
  RELAY_MARKER,
  RELAY_SCOPE,
  relayScopeFromEnv,
  renderRelayDescriptionBlock,
  renderVerdictReadout,
  resolveRelayContext,
  stripRelayDescription,
} from "../scripts/ci/ci-ga-logs-relay.mjs";

const SHA = "a".repeat(40);
const BASE_ENV = {
  CNB_ISSUE_TOKEN: "token",
  CNB_PULL_REQUEST_TOKEN: "pr-token",
  CNB_REPO_SLUG: "moon-read/comfy-app-t3",
  CNB_PULL_REQUEST_IID: "3437",
  CNB_PULL_REQUEST_MERGE_SHA: SHA,
  GITHUB_RUN_ID: "4242",
  GITHUB_TOKEN: "gh-token",
  GITHUB_REPOSITORY: "wuxianyuedu/comfy-app",
};

const CTX = {
  endpoint: "https://api.cnb.cool",
  ghRepo: "wuxianyuedu/comfy-app",
  ghToken: "gh-token",
  ok: true as const,
  pr: "3437",
  prToken: "pr-token",
  repo: "moon-read/comfy-app-t3",
  runId: "4242",
  sha: SHA,
  token: "token",
};

/** 收集屏幕行。 */
function lines() {
  const out: Array<string> = [];
  return { log: (l: string) => out.push(l), out };
}

/** 一条都不该发的 fetch（前提不全 / dry-run 用）。 */
const neverFetch: typeof fetch = () => Promise.reject(new Error("不该发网络"));

describe("① marker 评论：身份读数 + 附件链，且认得回", () => {
  it("正文含 marker / run / sha / pr / jobs / bytes 与相对附件链", () => {
    const body = relayCommentBody({
      assetPath: "abc/def/ga-logs.b64",
      bytes: 1234,
      fileName: "ga-logs.b64",
      jobs: 2,
      pr: "3437",
      runId: "4242",
      sha: SHA,
    });
    expect(body).toContain(RELAY_MARKER);
    expect(body).toContain("run=4242");
    expect(body).toContain(`sha=${SHA}`);
    expect(body).toContain("pr=3437");
    expect(body).toContain("jobs=2");
    expect(body).toContain("bytes=1234");
    expect(body).toContain("[ga-logs.b64](/-/files/abc/def/ga-logs.b64)");
    /* 没给 verdictReadout 时正文形状与 #3437 原样（marker / 附件链 / 取回命令不移位）。 */
    expect(body).not.toContain("**判决**");
  });

  it("给了 logText：正文只列失败文件/行号，marker 与附件链形状不变", () => {
    const body = relayCommentBody({
      assetPath: "abc/def/ga-logs.b64",
      bytes: 1234,
      fileName: "ga-logs.b64",
      jobs: 2,
      logText:
        "== run 4242 / job「heavy-gates」（failure）==\n##[error]scripts/ship/demo.mjs(12,4): error TS18048: 'hit' is possibly 'undefined'.",
      pr: "3437",
      runId: "4242",
      sha: SHA,
    });
    expect(body).toContain(RELAY_MARKER);
    expect(body).toContain("**红在哪**");
    expect(body).toContain(
      "scripts/ship/demo.mjs(12,4) → error TS18048: 'hit' is possibly 'undefined'.",
    );
    expect(body).toContain("--brief");
    expect(body).not.toContain("**判决**");
    expect(body).not.toContain("**送达**");
    /* 本地读者只认 marker 与附件链：正文里多出来的解释不许改变这两件。 */
    const parsed = parseRelayComment(body);
    expect(parsed?.assetPath).toBe("abc/def/ga-logs.b64");
    expect(parsed?.run).toBe("4242");
    expect(parsed?.jobs).toBe(2);
  });

  it("parseRelayComment 认相对链，也认平台补成绝对 URL 的链", () => {
    const parsed = parseRelayComment(
      relayCommentBody({
        assetPath: "u/key/f.b64",
        bytes: 10,
        fileName: "f.b64",
        jobs: 1,
        pr: "9",
        runId: "7",
        sha: SHA,
      }),
    );
    expect(parsed?.assetPath).toBe("u/key/f.b64");
    expect(parsed?.run).toBe("7");
    expect(parsed?.jobs).toBe(1);
    expect(parsed?.sha).toBe(SHA);
    const absolute = `<!-- ${RELAY_MARKER} run=8 sha=${SHA} pr=9 jobs=3 bytes=42 -->\n[x](https://cnb.cool/moon-read/comfy-app-t3/-/files/u/key/f.b64)`;
    expect(parseRelayComment(absolute)?.assetPath).toBe("u/key/f.b64");
    expect(parseRelayComment("一条没有 marker 的评论")).toBeNull();
    expect(parseRelayComment(`<!-- ${RELAY_MARKER} run=8 -->`)).toBeNull();
  });

  it("marker 双身份：带 headSha 写 head_sha=（源分支头），缺席整个字段不写；两头都能解析", () => {
    const HEAD_SHA = "e".repeat(40);
    const withHead = relayMarkerLine({
      bytes: 1,
      headSha: HEAD_SHA,
      jobs: 1,
      pr: "7215",
      runId: "8",
      sha: SHA,
    });
    expect(withHead).toContain(`head_sha=${HEAD_SHA}`);
    const parsedHead = parseRelayComment(`${withHead}\n[f](/-/files/u/k/f.b64)`);
    expect(parsedHead?.headSha).toBe(HEAD_SHA);
    expect(parsedHead?.sha).toBe(SHA);
    /* 缺席（按需档 / 老 payload）⇒ 不写该字段，marker 逐字回到旧形状。 */
    const withoutHead = relayMarkerLine({ bytes: 1, jobs: 1, pr: "7215", runId: "8", sha: SHA });
    expect(withoutHead).not.toContain("head_sha=");
    expect(parseRelayComment(`${withoutHead}\n[f](/-/files/u/k/f.b64)`)?.headSha).toBe("");
    /* 老 marker（没有 head_sha 字段）解析 headSha 空串，逐字兼容。 */
    const legacy = `<!-- ${RELAY_MARKER} run=8 sha=${SHA} pr=9 jobs=3 bytes=42 -->\n[f](/-/files/u/k/f.b64)`;
    expect(parseRelayComment(legacy)?.headSha).toBe("");
  });
});

describe("② 前提：缺一件就是没判过", () => {
  it("齐全时可发起", () => {
    const c = resolveRelayContext(BASE_ENV);
    expect(c.ok).toBe(true);
  });
  it("缺 CNB 令牌 / PR 号 / run id / GH 令牌 / GH 仓库都退 2", async () => {
    for (const key of [
      "CNB_ISSUE_TOKEN",
      "CNB_PULL_REQUEST_IID",
      "GITHUB_RUN_ID",
      "GITHUB_TOKEN",
      "GITHUB_REPOSITORY",
    ]) {
      const env = Object.fromEntries(Object.entries(BASE_ENV).filter(([k]) => k !== key));
      const { out, log } = lines();
      const code = await main({ argv: [], env, fetchImpl: neverFetch, log });
      expect(code).toBe(CODE.NO_FACT);
      expect(out.join("\n")).toContain("前提不成立");
    }
  });
  it("CNB_PULL_REQUEST_TOKEN 是可选的：缺席仍可发起（只发评论，不镜像描述）", () => {
    const rest = Object.fromEntries(
      Object.entries(BASE_ENV).filter(([k]) => k !== "CNB_PULL_REQUEST_TOKEN"),
    );
    const c = resolveRelayContext(rest);
    expect(c.ok).toBe(true);
    if (!c.ok) {
      throw new Error("unreachable：ok=true 已由上一行断言");
    }
    expect(c.prToken).toBe("");
  });
  it("sha 缺席不阻断（附件名用 noid 兜底）", () => {
    const c = resolveRelayContext({ ...BASE_ENV, CNB_PULL_REQUEST_MERGE_SHA: "" });
    expect(c.ok).toBe(true);
  });
  it("GA_RELAY_HEAD_SHA 是可选身份：给了透传进 ctx，缺席为空串（不改三态）", () => {
    const HEAD_SHA = "e".repeat(40);
    const withHead = resolveRelayContext({ ...BASE_ENV, GA_RELAY_HEAD_SHA: HEAD_SHA });
    expect(withHead.ok).toBe(true);
    if (!withHead.ok) {
      throw new Error("unreachable：ok=true 已由上一行断言");
    }
    expect(withHead.headSha).toBe(HEAD_SHA);
    const withoutHead = resolveRelayContext(BASE_ENV);
    expect(withoutHead.ok).toBe(true);
    if (!withoutHead.ok) {
      throw new Error("unreachable：ok=true 已由上一行断言");
    }
    expect(withoutHead.headSha).toBe("");
  });
  /* ISSUE #6189：某些派发形态下 `CNB_PULL_REQUEST_MERGE_SHA` 取到空串，而同一跳的
   * `GA_LOG_MERGE_SHA`（= 按需派发带出去的预合并 sha）是有值的身份 —— 空串 marker
   * 读者侧一律不认（#6091），所以用它兜一格。 */
  it("MARKER 的 `sha=` 缺席时兜同一次派发的目标提交（GA_LOG_MERGE_SHA）", () => {
    const c = resolveRelayContext({
      ...BASE_ENV,
      CNB_PULL_REQUEST_MERGE_SHA: "",
      GA_LOG_MERGE_SHA: "d".repeat(40),
    });
    expect(c).toMatchObject({ ok: true, sha: "d".repeat(40) });
    /* 两枚都缺席 ⇒ 仍是空串（不编身份，marker 形状不变）。 */
    expect(resolveRelayContext({ ...BASE_ENV, CNB_PULL_REQUEST_MERGE_SHA: "" })).toMatchObject({
      sha: "",
    });
  });
  it("--dry-run 一条网络都不发", async () => {
    const { out, log } = lines();
    const code = await main({
      argv: ["--dry-run"],
      env: BASE_ENV,
      fetchImpl: neverFetch,
      log,
    });
    expect(code).toBe(CODE.OK);
    expect(out.join("\n")).toContain("DRY-RUN");
  });
});

/** GA job 列表 / job 日志的假 fetch（形状贴真实端点）。 */
function gaFetch(opts: { jobs?: unknown; logText?: string } = {}): typeof fetch {
  return async (input: RequestInfo | URL): Promise<Response> => {
    await Promise.resolve();
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/actions/runs/4242/jobs")) {
      return new Response(JSON.stringify(opts.jobs ?? { jobs: [] }), {
        headers: { "content-type": "application/json" },
        status: 200,
      });
    }
    if (url.includes("/actions/jobs/")) {
      return new Response(opts.logText ?? "plain log", { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };
}

describe("③ 只搬失败 job + 脱敏", () => {
  it("判绿 job 不进包；失败 job 的令牌/env 形状抹成 <redacted>", async () => {
    const secret = `ghp_${"z".repeat(30)}`;
    const logText = [
      "##[error]Process completed with exit code 1.",
      `LEAK=${secret}`,
      "GITHUB_TOKEN=super-secret-value",
    ].join("\n");
    const fetchImpl = gaFetch({
      jobs: {
        jobs: [
          { conclusion: "success", id: 1, name: "static-gates" },
          { conclusion: "failure", id: 2, name: "heavy-gates" },
        ],
      },
      logText,
    });
    const { log } = lines();
    const r = await collectFailedJobLogs({
      ctx: CTX,
      fetchImpl,
      log,
      sleep: () => Promise.resolve(),
    });
    expect(r?.jobs).toBe(1);
    expect(r?.text).toContain("job「heavy-gates」");
    expect(r?.text).not.toContain("job「static-gates」");
    expect(r?.text).toContain("<redacted>");
    expect(r?.text).not.toContain(secret);
    expect(r?.text).not.toContain("super-secret-value");
  });
  it("没有失败 job ⇒ 不搬运", async () => {
    const { log } = lines();
    const r = await collectFailedJobLogs({
      ctx: CTX,
      fetchImpl: gaFetch({ jobs: { jobs: [{ conclusion: "success", id: 1, name: "x" }] } }),
      log,
      sleep: () => Promise.resolve(),
    });
    expect(r).toBeNull();
  });
});

/** CNB 侧的假 fetch：记录每一步，可让任一步失败。
 * `pullBody` 是 `GET /-/pulls/{n}` 读回的「人工描述」，用来验读改写保留原文。 */
function cnbFetch(
  opts: {
    fail?: "upload" | "put" | "comment" | "get" | "patch" | "no-body";
    pullBody?: string;
  } = {},
) {
  const calls: Array<{ auth?: string; body?: string; method: string; url: string }> = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    await Promise.resolve();
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    const rawHeaders = init?.headers;
    let auth = "";
    if (rawHeaders instanceof Headers) {
      auth = rawHeaders.get("Authorization") ?? "";
    } else if (rawHeaders && !Array.isArray(rawHeaders) && typeof rawHeaders === "object") {
      const record: Record<string, unknown> = rawHeaders;
      auth = typeof record.Authorization === "string" ? record.Authorization : "";
    }
    calls.push({
      auth,
      body: typeof init?.body === "string" ? init.body : undefined,
      method,
      url,
    });
    if (method === "POST" && url.endsWith("/-/upload/files")) {
      if (opts.fail === "upload") {
        return new Response("no", { status: 403 });
      }
      return new Response(
        JSON.stringify({
          assets: { path: "/moon-read/comfy-app-t3/-/files/u/key/f.b64" },
          token: "tk",
          upload_url: "https://asset.cnb.cool/put",
        }),
        { headers: { "content-type": "application/json" }, status: 200 },
      );
    }
    if (method === "PUT") {
      if (opts.fail === "put") {
        return new Response("no", { status: 500 });
      }
      return new Response("", { status: 200 });
    }
    if (method === "POST" && url.includes("/comments")) {
      if (opts.fail === "comment") {
        return new Response("no", { status: 403 });
      }
      return new Response(JSON.stringify({ id: "1" }), {
        headers: { "content-type": "application/json" },
        status: 201,
      });
    }
    if (method === "GET" && url.includes("/-/pulls/")) {
      if (opts.fail === "get") {
        return new Response("no", { status: 403 });
      }
      const payload =
        opts.fail === "no-body"
          ? { number: "3437" }
          : { body: opts.pullBody ?? "人工写的 PR 描述，不许被覆盖。", number: "3437" };
      return new Response(JSON.stringify(payload), {
        headers: { "content-type": "application/json" },
        status: 200,
      });
    }
    if (method === "PATCH" && url.includes("/-/pulls/")) {
      if (opts.fail === "patch") {
        return new Response("no", { status: 403 });
      }
      return new Response(JSON.stringify({ number: "3437" }), {
        headers: { "content-type": "application/json" },
        status: 200,
      });
    }
    return new Response("not found", { status: 404 });
  };
  return { calls, fetchImpl };
}

describe("④ relayLogs：上传 → PUT → 发评论三步，base64 载体（描述镜像是第四步、不承重）", () => {
  it("三步齐发，且 PUT 的是 gzip→base64 纯文本（可 decode/gunzip 还原）", async () => {
    const { calls, fetchImpl } = cnbFetch();
    const { out, log } = lines();
    const code = await relayLogs(
      { ctx: CTX, fetchImpl, log, gzipSync },
      { jobs: 1, text: "== run 4242 / job「x」==\n##[error]boom\n" },
    );
    expect(code).toBe(CODE.OK);
    /* 先查重（#3858：同 run 重跑不重复发布），再上传 / PUT / 发评论发布附件；
     * 后 2 步是只写镜像（读改写描述）。 */
    expect(calls.slice(0, 4).map((c) => c.method)).toEqual(["GET", "POST", "PUT", "POST"]);
    expect(calls.slice(4).map((c) => c.method)).toEqual(["GET", "PATCH"]);
    const putBody = calls[2]?.body ?? "";
    expect(putBody.length).toBeGreaterThan(0);
    expect(putBody).not.toContain("\n");
    expect(gunzipSync(Buffer.from(putBody, "base64")).toString("utf8")).toContain("##[error]boom");
    expect(calls[3]?.body).toContain(RELAY_MARKER);
    expect(out.join("\n")).toContain("已搬到 CNB");
  });
  it("任一步失败 ⇒ 没判过（2），且不会假装送达", async () => {
    for (const fail of ["upload", "put", "comment"] as const) {
      const { fetchImpl } = cnbFetch({ fail });
      const { log } = lines();
      const code = await relayLogs(
        { ctx: CTX, fetchImpl, log, gzipSync },
        { jobs: 1, text: "log" },
      );
      expect(code).toBe(CODE.NO_FACT);
    }
  });
});

describe("⑧a 评论里必须分得出「这一跑成功了还是失败了」（本单）", () => {
  const META = {
    assetPath: "u/key/f.b64",
    bytes: 99,
    fileName: "f.b64",
    jobs: 4,
    pr: "7273",
    runId: "51040946832",
    sha: SHA,
  };
  it("relayVerdictLine：判绿 / 判红 / 未判定 / 缺席四档各有其词，不猜", () => {
    expect(relayVerdictLine("success,success")).toContain("GA 判绿");
    expect(relayVerdictLine("success,success")).toContain("conclusion=success");
    expect(relayVerdictLine("success,failure")).toContain("GA 判红");
    expect(relayVerdictLine("success,failure")).not.toContain("判绿");
    /* 被取消 / 未跑完折成 unknown 那一档，不许冒充绿或红。 */
    expect(relayVerdictLine("cancelled,success")).toContain("未判定");
    expect(relayVerdictLine("cancelled,success")).not.toContain("判绿");
    expect(relayVerdictLine("")).toContain("GA_JOB_RESULTS` 缺席");
    expect(relayVerdictLine("")).not.toContain("判绿");
    /* 按需档判的是点名提交自身的树、结论不拦合 ⇒ 换成「本轮读数」并明说不承重。 */
    const onDemand = relayVerdictLine("success,success", { onDemand: true });
    expect(onDemand).toContain("**本轮读数**");
    expect(onDemand).toContain("判绿");
    expect(onDemand).toContain("不承重");
    expect(onDemand).not.toContain("允许合并");
  });

  it("评论正文：结论一行在，判绿与判红两形分得开（标题之外还有结论字）", () => {
    const green = relayCommentBody({
      ...META,
      jobResults: "success,success",
      scope: RELAY_SCOPE.ALL,
    });
    const red = relayCommentBody({ ...META, jobResults: "success,failure" });
    expect(green).toContain("**结论**：GA 判绿");
    expect(red).toContain("**结论**：GA 判红");
    expect(green).not.toContain("GA 判红");
    /* 解释性长文（判决 / 送达）仍不占评论篇幅。 */
    expect(red).not.toContain("**判决**");
    expect(red).not.toContain("**送达**");
  });

  it("摘要 0 条时明说 0 条，不留空白 —— 否则绿红两形在评论里同形", () => {
    const none = relayCommentBody({
      ...META,
      jobResults: "success,success",
      logText: "all green\nno errors here\n",
      scope: RELAY_SCOPE.ALL,
    });
    expect(none).toContain(RELAY_EMPTY_DIGEST_LINE);
    expect(none).toContain("0 条可识别的失败行");
    /* 这一行是「摘要没抽出来」的读数，不是判据：marker 与附件链照旧。 */
    expect(parseRelayComment(none)?.assetPath).toBe("u/key/f.b64");
  });

  it("描述镜像块同源带结论一行与同样的空摘要读数", () => {
    const block = renderRelayDescriptionBlock({
      ...META,
      jobResults: "success,failure",
      logText: "boom",
    });
    expect(block).toContain("**结论**：GA 判红");
    const emptyBlock = renderRelayDescriptionBlock({
      ...META,
      jobResults: "success,success",
      logText: "all green",
    });
    expect(emptyBlock).toContain(RELAY_EMPTY_DIGEST_LINE);
  });
});

describe("⑧ 送达/判决并列读数（ISSUE #3452）", () => {
  it("判红：结论折叠复用 callback 那一族，明示「红 = GA 判红生效、不是回调挂了」", () => {
    const r = renderVerdictReadout("success,success,failure,skipped,success");
    expect(r).toContain("conclusion=failure → GA_VERDICT=failure");
    expect(r).toContain("这条 status 的 error 是 GA 判红、已生效拦截合并");
    expect(r).toContain("它和这条 status 的红绿**无关**");
    expect(r).toContain("不是回调腿的检查");
    expect(r).toContain("承重退码一字未改");
  });
  it("判绿：自洽成「status 绿 = GA 判绿」，不冒出一句判红的话", () => {
    const r = renderVerdictReadout("success,skipped,success");
    expect(r).toContain("conclusion=success → GA_VERDICT=success");
    expect(r).toContain("这条 status 是绿的 = GA 判绿、允许合并");
    expect(r).not.toContain("error 是 GA 判红");
  });
  it("GA_JOB_RESULTS 缺席：如实念读不出，不猜结论、不假装送达", () => {
    const r = renderVerdictReadout("");
    expect(r).toContain("GA_JOB_RESULTS 缺席");
    expect(r).not.toContain("GA_VERDICT=");
  });
  it("main 把 env.GA_JOB_RESULTS 折成读数注进评论（端到端接线）", async () => {
    const { calls, fetchImpl } = cnbFetch();
    const gaFetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/actions/runs/4242/jobs")) {
        return new Response(
          JSON.stringify({ jobs: [{ conclusion: "failure", id: 2, name: "heavy-gates" }] }),
          {
            headers: { "content-type": "application/json" },
            status: 200,
          },
        );
      }
      if (url.includes("/actions/jobs/")) {
        return new Response("##[error]boom", { status: 200 });
      }
      return fetchImpl(input, init);
    };
    const { log } = lines();
    const code = await main({
      argv: [],
      env: { ...BASE_ENV, GA_JOB_RESULTS: "success,failure,skipped" },
      fetchImpl: gaFetchImpl,
      gzipSync,
      log,
    });
    expect(code).toBe(CODE.OK);
    const comment = calls.find((c) => c.method === "POST" && c.url.includes("/comments"));
    expect(comment?.body).toContain("**红在哪**");
    expect(comment?.body).toContain("- boom");
    expect(comment?.body).not.toContain("**判决**");
    expect(comment?.body).toContain(RELAY_MARKER);
    /* 结论一行：GA_JOB_RESULTS 折出的那一行必须在评论里（main 的接线这一格）。 */
    expect(comment?.body).toContain("**结论**：GA 判红");
  });

  it("main 端到端：整格红却只有判据级失败行时，评论里也列得出这一条（本单现场）", async () => {
    const { calls, fetchImpl } = cnbFetch();
    const gaFetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/actions/runs/4242/jobs")) {
        return new Response(
          JSON.stringify({ jobs: [{ conclusion: "failure", id: 2, name: "heavy-gates" }] }),
          {
            headers: { "content-type": "application/json" },
            status: 200,
          },
        );
      }
      if (url.includes("/actions/jobs/")) {
        return new Response(
          "2026-12-22T10:44:08.6580009Z [skip] 格式化提交与行为改动分离（这一条没判：没有 CNB_COMMIT ⇒ 没有可用的判决面）",
          { status: 200 },
        );
      }
      return fetchImpl(input, init);
    };
    const { log } = lines();
    const code = await main({
      argv: [],
      env: { ...BASE_ENV, GA_JOB_RESULTS: "success,failure" },
      fetchImpl: gaFetchImpl,
      gzipSync,
      log,
    });
    expect(code).toBe(CODE.OK);
    const comment = calls.find((c) => c.method === "POST" && c.url.includes("/comments"));
    expect(comment?.body).toContain("**结论**：GA 判红");
    expect(comment?.body).toContain("判据没判：格式化提交与行为改动分离");
    expect(comment?.body).not.toContain(RELAY_EMPTY_DIGEST_LINE);
  });
});

describe("⑧b 按需档评论：不承重话术（ISSUE 7220）", () => {
  it("onDemand：判绿也不念「允许合并」，明示结论不写 status、不拦合", () => {
    const r = renderVerdictReadout("success,skipped,success", [], { onDemand: true });
    expect(r).toContain("conclusion=success → GA_VERDICT=success");
    expect(r).toContain("**不承重**");
    expect(r).toContain("非合并预览");
    expect(r).toContain("不写 commit-status");
    expect(r).toContain("不拦合");
    /* 冒充承重的那两句在按需档必须整段缺席。 */
    expect(r).not.toContain("允许合并");
    expect(r).not.toContain("拦截合并");
    expect(r).not.toContain("**判决**");
    expect(r).not.toContain("**送达**");
  });
  it("onDemand 判红：同样不承重，只念读数与失败 job", () => {
    const r = renderVerdictReadout("success,failure", ["heavy-gates"], { onDemand: true });
    expect(r).toContain("**本轮读数**");
    expect(r).toContain("GA_VERDICT=failure");
    expect(r).toContain("红在哪些 job**：heavy-gates");
    expect(r).not.toContain("已生效拦截合并");
  });
  it("main 端到端：GA_LOG_ON_DEMAND=1 时评论换成不承重话术", async () => {
    const { calls, fetchImpl } = cnbFetch();
    const gaFetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/actions/runs/4242/jobs")) {
        return new Response(
          JSON.stringify({ jobs: [{ conclusion: "failure", id: 2, name: "heavy-gates" }] }),
          {
            headers: { "content-type": "application/json" },
            status: 200,
          },
        );
      }
      if (url.includes("/actions/jobs/")) {
        return new Response("##[error]boom", { status: 200 });
      }
      return fetchImpl(input, init);
    };
    const { log } = lines();
    const code = await main({
      argv: [],
      env: {
        ...BASE_ENV,
        GA_JOB_RESULTS: "success,failure,skipped",
        GA_LOG_ON_DEMAND: "1",
      },
      fetchImpl: gaFetchImpl,
      gzipSync,
      log,
    });
    expect(code).toBe(CODE.OK);
    const comment = calls.find((c) => c.method === "POST" && c.url.includes("/comments"));
    expect(comment?.body).toContain("**红在哪**");
    expect(comment?.body).toContain("- boom");
    expect(comment?.body).not.toContain("**不承重**");
    expect(comment?.body).not.toContain("**判决**");
    expect(comment?.body).toContain(RELAY_MARKER);
  });
  it("自动档（GA_LOG_ON_DEMAND 缺席）逐字保持承重话术", async () => {
    const { calls, fetchImpl } = cnbFetch();
    const gaFetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/actions/runs/4242/jobs")) {
        return new Response(
          JSON.stringify({ jobs: [{ conclusion: "failure", id: 2, name: "heavy-gates" }] }),
          {
            headers: { "content-type": "application/json" },
            status: 200,
          },
        );
      }
      if (url.includes("/actions/jobs/")) {
        return new Response("##[error]boom", { status: 200 });
      }
      return fetchImpl(input, init);
    };
    const { log } = lines();
    const code = await main({
      argv: [],
      env: { ...BASE_ENV, GA_JOB_RESULTS: "success,failure,skipped" },
      fetchImpl: gaFetchImpl,
      gzipSync,
      log,
    });
    expect(code).toBe(CODE.OK);
    const comment = calls.find((c) => c.method === "POST" && c.url.includes("/comments"));
    expect(comment?.body).toContain("**红在哪**");
    expect(comment?.body).toContain("- boom");
    expect(comment?.body).not.toContain("**判决**");
    expect(comment?.body).not.toContain("**不承重**");
  });
});

/** 描述镜像那块的固定身份读数（与评论同源）。 */
const MIRROR_META = {
  assetPath: "u/key/f.b64",
  bytes: 1234,
  fileName: "f.b64",
  jobs: 2,
  pr: "3437",
  runId: "4242",
  sha: SHA,
};

describe("⑨ PR 描述镜像：读改写只换自己那块（ISSUE #3454）", () => {
  it("镜像块带起始 marker / 闭合标记 / 同源附件链，且评论正文形状不变", () => {
    const block = renderRelayDescriptionBlock(MIRROR_META);
    expect(block).toContain(RELAY_MARKER);
    expect(block).toContain(RELAY_DESCRIPTION_END);
    expect(block).toContain("[f.b64](/-/files/u/key/f.b64)");
    expect(block).toContain("--brief");
    /* 本地读者仍只认「评论 + marker + 附件链」：镜像块不是评论正文的替代品。 */
    expect(relayCommentBody(MIRROR_META)).toContain(RELAY_MARKER);
    expect(relayCommentBody(MIRROR_META)).not.toContain(RELAY_DESCRIPTION_END);
  });

  it("stripRelayDescription 只摘自己的成对块，人工描述与单行 marker 评论逐字保留", () => {
    const human = "人工写的 PR 描述，第一行。\n第二行不许动。";
    const withBlock = `${human}\n\n${renderRelayDescriptionBlock(MIRROR_META)}\n`;
    expect(stripRelayDescription(withBlock).replace(/\s+$/u, "")).toBe(human);
    /* 评论那种单行 marker（没有闭合标记）不是自己的块，不许被摘。 */
    const pasted = `${human}\n\n${relayCommentBody(MIRROR_META)}`;
    expect(stripRelayDescription(pasted)).toContain(RELAY_MARKER);
    /* 历史堆叠（两块）一并摘干净，写回后只剩最新一块。 */
    const stacked = `${human}\n\n${renderRelayDescriptionBlock(MIRROR_META)}\n\n${renderRelayDescriptionBlock({ ...MIRROR_META, runId: "9999" })}`;
    expect(stripRelayDescription(stacked)).not.toContain(RELAY_MARKER);
  });

  it("mergeRelayDescription 保留人工描述、替换旧块、不重复堆叠", () => {
    const human = "人工写的 PR 描述，不许被覆盖。";
    const first = mergeRelayDescription(`${human}\n`, renderRelayDescriptionBlock(MIRROR_META));
    expect(first).toContain(human);
    expect(first.match(/GA_LOG_RELAY_V1/gu)?.length).toBe(2); // 起始 + 闭合各一次
    const second = mergeRelayDescription(
      first,
      renderRelayDescriptionBlock({ ...MIRROR_META, runId: "9999" }),
    );
    expect(second).toContain(human);
    expect(second).toContain("run=9999");
    expect(second).not.toContain("run=4242");
    /* 空描述也能写：不因人工内容为空而跳过镜像。 */
    expect(mergeRelayDescription("", renderRelayDescriptionBlock(MIRROR_META))).toContain(
      RELAY_DESCRIPTION_END,
    );
  });

  it("mirrorRelayDescription 用 CNB_PULL_REQUEST_TOKEN 读改写，保留人工描述", async () => {
    const { calls, fetchImpl } = cnbFetch({ pullBody: "人工描述，逐字保留。" });
    const { out, log } = lines();
    await mirrorRelayDescription(
      {
        ctx: {
          endpoint: "https://api.cnb.cool",
          prToken: "pr-token",
          pr: "3437",
          repo: "moon-read/comfy-app-t3",
        },
        fetchImpl,
        log,
      },
      MIRROR_META,
    );
    expect(calls.map((c) => c.method)).toEqual(["GET", "PATCH"]);
    /* 两跳都带专用令牌，不是 CNB_ISSUE_TOKEN 那一枚（不扩权）。 */
    for (const c of calls) {
      expect(c.auth).toBe("Bearer pr-token");
    }
    const patched: unknown = JSON.parse(calls[1]?.body ?? "{}");
    let patchedBody = "";
    if (patched && typeof patched === "object" && "body" in patched) {
      const record: Record<string, unknown> = patched;
      patchedBody = typeof record.body === "string" ? record.body : "";
    }
    expect(patchedBody).toContain("人工描述，逐字保留。");
    expect(patchedBody).toContain(RELAY_DESCRIPTION_END);
    expect(patchedBody).toContain("[f.b64](/-/files/u/key/f.b64)");
    expect(out.join("\n")).toContain("PR 描述已镜像");
  });

  it("专用令牌缺席 / GET 失败 / 应答缺 body：都不发 PATCH；PATCH 失败也只多一行读数", async () => {
    for (const fail of ["get", "no-body"] as const) {
      const { calls, fetchImpl } = cnbFetch({ fail });
      const { out, log } = lines();
      await mirrorRelayDescription(
        {
          ctx: {
            endpoint: "https://api.cnb.cool",
            prToken: "pr-token",
            pr: "3437",
            repo: "moon-read/comfy-app-t3",
          },
          fetchImpl,
          log,
        },
        MIRROR_META,
      );
      expect(out.join("\n")).toMatch(/不镜像|读不回|缺 body/u);
      expect(calls.some((c) => c.method === "PATCH")).toBe(false);
    }
    const patchFail = cnbFetch({ fail: "patch" });
    const pfLines = lines();
    await mirrorRelayDescription(
      {
        ctx: {
          endpoint: "https://api.cnb.cool",
          prToken: "pr-token",
          pr: "3437",
          repo: "moon-read/comfy-app-t3",
        },
        fetchImpl: patchFail.fetchImpl,
        log: pfLines.log,
      },
      MIRROR_META,
    );
    expect(pfLines.out.join("\n")).toContain("写不进");
    expect(patchFail.calls.map((c) => c.method)).toEqual(["GET", "PATCH"]);
    const { calls, fetchImpl } = cnbFetch();
    const { out, log } = lines();
    await mirrorRelayDescription(
      {
        ctx: {
          endpoint: "https://api.cnb.cool",
          prToken: "",
          pr: "3437",
          repo: "moon-read/comfy-app-t3",
        },
        fetchImpl,
        log,
      },
      MIRROR_META,
    );
    expect(out.join("\n")).toContain("只发评论");
    expect(calls).toHaveLength(0);
  });

  it("relayLogs：描述 GET/PATCH 失败不算送达失败（评论已发 ⇒ 仍是 CODE.OK）", async () => {
    for (const fail of ["get", "patch"] as const) {
      const { fetchImpl } = cnbFetch({ fail });
      const { out, log } = lines();
      const code = await relayLogs(
        { ctx: CTX, fetchImpl, log, gzipSync },
        { jobs: 1, text: "log" },
      );
      expect(code).toBe(CODE.OK);
      expect(out.join("\n")).toContain("已搬到 CNB");
      expect(out.join("\n")).toContain("不镜像");
    }
  });

  it("relayLogs：描述走专用令牌、评论走 CNB_ISSUE_TOKEN，两枚不混用", async () => {
    const { calls, fetchImpl } = cnbFetch();
    const { log } = lines();
    await relayLogs({ ctx: CTX, fetchImpl, log, gzipSync }, { jobs: 1, text: "log" });
    const comment = calls.find((c) => c.method === "POST" && c.url.includes("/comments"));
    const patch = calls.find((c) => c.method === "PATCH");
    expect(comment?.auth).toBe(`Bearer ${CTX.token}`);
    expect(patch?.auth).toBe(`Bearer ${CTX.prToken}`);
  });
});

/** ISSUE #3667：判绿按需档（`GA_LOG_SCOPE=all`）。默认路径逐字不变，全量档把
 * 判绿的 job 也搬进 CNB，marker 带 `scope=` 让本地读者把呈现换过来。 */
describe("⑩ 判绿按需全量（ISSUE #3667）", () => {
  it("relayScopeFromEnv：只有字面值 all 切档，其余（含缺席/拼错）回落 failed", () => {
    expect(relayScopeFromEnv({})).toBe(RELAY_SCOPE.FAILED);
    expect(relayScopeFromEnv({ GA_LOG_SCOPE: "all" })).toBe(RELAY_SCOPE.ALL);
    /* 只认字面值：大小写不同也是「拼错」，一律回落 failed，不替人猜。 */
    expect(relayScopeFromEnv({ GA_LOG_SCOPE: " ALL " })).toBe(RELAY_SCOPE.FAILED);
    expect(relayScopeFromEnv({ GA_LOG_SCOPE: "everything" })).toBe(RELAY_SCOPE.FAILED);
    expect(relayScopeFromEnv({ GA_LOG_SCOPE: "" })).toBe(RELAY_SCOPE.FAILED);
  });

  it("resolveRelayContext：scope 从 env 读；GA_LOG_RUN_ID 可覆盖本 run", () => {
    expect(resolveRelayContext(BASE_ENV)).toMatchObject({ ok: true, scope: RELAY_SCOPE.FAILED });
    expect(resolveRelayContext({ ...BASE_ENV, GA_LOG_SCOPE: "all" })).toMatchObject({
      ok: true,
      scope: RELAY_SCOPE.ALL,
    });
    expect(resolveRelayContext({ ...BASE_ENV, GA_LOG_RUN_ID: "9999" })).toMatchObject({
      ok: true,
      runId: "9999",
    });
  });

  it("resolveRelayContext：GA_LOG_RUN_ID 为空串时回落本 run 的 GITHUB_RUN_ID（#3710）", () => {
    /* workflow_dispatch 的 YAML 侧给缺席 input 写的是空串（`inputs.run_id || ''`）——
     * 空串要透传到 GITHUB_RUN_ID；用 `??` 会被空串遮成「runId 缺席」，按需档就在
     * relay 里 0s 退出（continue-on-error 把它盖成绿，现场见 GA run 43401202149）。 */
    expect(resolveRelayContext({ ...BASE_ENV, GA_LOG_RUN_ID: "" })).toMatchObject({
      ok: true,
      runId: "4242",
    });
  });

  it("collectFailedJobLogs：scope=all 把 success job 也收进包，skipped 仍排除", async () => {
    const fetchImpl = gaFetch({
      jobs: {
        jobs: [
          { conclusion: "success", id: 1, name: "static-gates" },
          { conclusion: "failure", id: 2, name: "heavy-gates" },
          { conclusion: "skipped", id: 3, name: "skipped-job" },
        ],
      },
      logText: "plain log",
    });
    const r = await collectFailedJobLogs({
      ctx: { ...CTX, scope: RELAY_SCOPE.ALL },
      fetchImpl,
      log: () => undefined,
      sleep: () => Promise.resolve(),
    });
    expect(r?.jobs).toBe(2);
    expect(r?.text).toContain("job「static-gates」");
    expect(r?.text).toContain("job「heavy-gates」");
    expect(r?.text).not.toContain("job「skipped-job」");
    expect(r?.text).toContain("按需全量");
  });

  it("collectFailedJobLogs：不给 scope（旧调用方 ci-ga-failure-logs）仍只收失败 job", async () => {
    const fetchImpl = gaFetch({
      jobs: {
        jobs: [
          { conclusion: "success", id: 1, name: "static-gates" },
          { conclusion: "failure", id: 2, name: "heavy-gates" },
        ],
      },
      logText: "plain log",
    });
    const r = await collectFailedJobLogs({
      ctx: CTX,
      fetchImpl,
      log: () => undefined,
      sleep: () => Promise.resolve(),
    });
    expect(r?.jobs).toBe(1);
    expect(r?.text).toContain("job「heavy-gates」");
    expect(r?.text).not.toContain("job「static-gates」");
  });

  it("marker / 评论 / 描述带 scope=all；旧正文（无 scope）parse 回落 failed", () => {
    const all = relayCommentBody({
      assetPath: "u/key/f.b64",
      bytes: 99,
      fileName: "f.b64",
      jobs: 2,
      pr: "3437",
      runId: "4242",
      scope: RELAY_SCOPE.ALL,
      sha: SHA,
    });
    expect(all).toContain("scope=all");
    expect(all).toContain("GA 日志（run");
    expect(parseRelayComment(all)?.scope).toBe(RELAY_SCOPE.ALL);
    const block = renderRelayDescriptionBlock({
      assetPath: "u/key/f.b64",
      bytes: 99,
      fileName: "f.b64",
      jobs: 2,
      pr: "3437",
      runId: "4242",
      scope: RELAY_SCOPE.ALL,
      sha: SHA,
    });
    expect(block).toContain("按需全量");
    /* #3437 老评论没有 scope ⇒ 本地按判红档读，逐字兼容，不需要数据迁移。 */
    const legacy = `<!-- ${RELAY_MARKER} run=8 sha=${SHA} pr=9 jobs=3 bytes=42 -->\n[f](/-/files/u/key/f.b64)`;
    expect(parseRelayComment(legacy)?.scope).toBe(RELAY_SCOPE.FAILED);
  });

  it("main 端到端：GA_LOG_SCOPE=all 且全绿 run ⇒ 仍写一条评论（判绿也有日志可取）", async () => {
    const { calls, fetchImpl } = cnbFetch();
    const gaFetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/actions/runs/4242/jobs")) {
        return new Response(
          JSON.stringify({ jobs: [{ conclusion: "success", id: 1, name: "static-gates" }] }),
          { headers: { "content-type": "application/json" }, status: 200 },
        );
      }
      if (url.includes("/actions/jobs/")) {
        return new Response("lint ok\nall green", { status: 200 });
      }
      return fetchImpl(input, init);
    };
    const { out, log } = lines();
    const code = await main({
      argv: [],
      env: { ...BASE_ENV, GA_JOB_RESULTS: "success,success", GA_LOG_SCOPE: "all" },
      fetchImpl: gaFetchImpl,
      gzipSync,
      log,
    });
    expect(code).toBe(CODE.OK);
    const comment = calls.find((c) => c.method === "POST" && c.url.includes("/comments"));
    expect(comment?.body).toContain("scope=all");
    expect(comment?.body).toContain("GA 日志（run");
    expect(out.join("\n")).toContain("scope=all");
  });
});

describe("⑪ 身份读数：写者侧不再对「认不出哪一笔」沉默（ISSUE #6124）", () => {
  /* 现场（PR #6118）：按需档连续六次搬运全部落地，marker 里 `sha=` 恒是空串 ——
   * 读者侧（#6091）收紧成「空 sha 一律不认」之后，写者侧的沉默就变成了
   * 「搬进来了也认不出」。这一组钉的就是那半边：**有身份要念、没身份更要说**。 */
  it("relayIdentitySha：只认 7~40 位十六进制；空串 / 非十六进制一律归一成空串", () => {
    expect(relayIdentitySha(SHA)).toBe(SHA);
    expect(relayIdentitySha(SHA.slice(0, 8))).toBe(SHA.slice(0, 8));
    expect(relayIdentitySha("")).toBe("");
    expect(relayIdentitySha("   ")).toBe("");
    /* 认出半截的「sha 样子」不算身份：编一个认不出的串进 marker，等于给自己造一条
     * 恒不命中的日志（#6091 的口径，两处同一判据）。 */
    expect(relayIdentitySha("pr-6118")).toBe("");
    expect(relayIdentitySha("A".repeat(40))).toBe("");
  });

  it("relayIdentityReadout：有身份念短 sha，没有身份明说「本跑没有身份」并点名三处取值口", () => {
    expect(relayIdentityReadout({ runId: "4242", scope: RELAY_SCOPE.ALL, sha: SHA })).toContain(
      "本跑身份：run 4242 · sha aaaaaaaa",
    );
    const noId = relayIdentityReadout({ runId: "4242", scope: RELAY_SCOPE.ALL, sha: "" });
    expect(noId).toContain("本跑没有身份");
    expect(noId).toContain("client_payload.cnb_merge_sha");
    expect(noId).toContain("GA_LOG_MERGE_SHA");
    /* 是读数不是判据：念完照样搬，不说「没判过」。 */
    expect(noId).not.toContain("没判过");
  });

  it("marker / 评论 / 描述：认不出的 sha 仍写空串（读者侧判据一字不改）", () => {
    const noId = {
      assetPath: "u/key/f.b64",
      bytes: 9,
      fileName: "f.b64",
      jobs: 1,
      pr: "6118",
      runId: "4242",
      scope: RELAY_SCOPE.ALL,
      sha: "",
    };
    expect(relayCommentBody(noId)).toContain("run=4242 sha= pr=6118");
    expect(renderRelayDescriptionBlock(noId)).toContain("run=4242 sha= pr=6118");
    expect(relayCommentBody(noId)).toContain("sha n/a");
  });

  it("main 端到端：没有身份时把那一行念出来，且日志照样搬（不改三态）", async () => {
    const { calls, fetchImpl } = cnbFetch();
    const gaFetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/actions/runs/4242/jobs")) {
        return new Response(
          JSON.stringify({ jobs: [{ conclusion: "failure", id: 1, name: "heavy-gates" }] }),
          { headers: { "content-type": "application/json" }, status: 200 },
        );
      }
      if (url.includes("/actions/jobs/")) {
        return new Response("[error] boom", { status: 200 });
      }
      return fetchImpl(input, init);
    };
    for (const [sha, want] of [
      [SHA, "本跑身份"],
      ["", "本跑没有身份"],
    ] as const) {
      const { out, log } = lines();
      const code = await main({
        argv: [],
        env: { ...BASE_ENV, CNB_PULL_REQUEST_MERGE_SHA: sha },
        fetchImpl: gaFetchImpl,
        gzipSync,
        log,
      });
      expect(code).toBe(CODE.OK);
      expect(out.join("\n")).toContain(want);
      /* 身份缺席不拦搬运：评论照样发（这正是 #6124 说的「日志每次都搬进来了」）。 */
      expect(calls.some((c) => c.method === "POST" && c.url.includes("/comments"))).toBe(true);
      calls.length = 0;
    }
  });
});
