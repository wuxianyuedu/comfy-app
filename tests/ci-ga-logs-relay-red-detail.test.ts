/**
 * GA 判红评论「补全红的原因」读数（文件结构硬规则判据红现场）。
 *
 * 现场两条评论只念「判据红：文件结构硬规则(R1-R12，R5 硬闸)」，看不出哪个文件违反了哪条、
 * 也看不出 CI 哪一 job 红；判绿时却又留着「红在哪：0 条」。这里钉住三件事：
 *   ① 失败点抽取认 `R\d+ <规则说明>` 证据行（与 ship-ga-logs-digest.test.ts 同源）；
 *   ② 判红评论点名真正判红的 job（从搬运正文的 job 头解析，与失败点摘要同源）；
 *   ③ 判绿整块省略「红在哪」，判红但抽不到才念「0 条」，不留空白。
 *
 * 独立成文件，避免增长 `ci-ga-logs-relay.test.ts`（该文件受 R5 收缩棘轮约束，不得增长）。
 */
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { CODE } from "../scripts/ci/ci-github-mirror-push.mjs";
import {
  RELAY_EMPTY_DIGEST_LINE,
  relayFailedJobsInLog,
} from "../scripts/ci/ci-ga-logs-comment.mjs";
import {
  main,
  parseRelayComment,
  relayCommentBody,
  RELAY_SCOPE,
  renderRelayDescriptionBlock,
} from "../scripts/ci/ci-ga-logs-relay.mjs";

const SHA = "a".repeat(40);
const META = {
  assetPath: "u/key/f.b64",
  bytes: 99,
  fileName: "f.b64",
  jobs: 4,
  pr: "7422",
  runId: "51745995885",
  sha: SHA,
};
const BASE_ENV = {
  CNB_ISSUE_TOKEN: "token",
  CNB_PULL_REQUEST_TOKEN: "pr-token",
  CNB_REPO_SLUG: "moon-read/comfy-app-t3",
  CNB_PULL_REQUEST_IID: "7422",
  CNB_PULL_REQUEST_MERGE_SHA: SHA,
  GITHUB_RUN_ID: "4242",
  GITHUB_TOKEN: "gh-token",
  GITHUB_REPOSITORY: "wuxianyuedu/comfy-app",
};
/** GA jobs API + GA job logs + CNB 上传/PUT/发评论的最小 fetch 组合探针。 */
function relayFetch(jobs: unknown, logText: string) {
  const calls: Array<{ body?: string | undefined; method: string; url: string }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    await Promise.resolve();
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    calls.push({ body: typeof init?.body === "string" ? init.body : undefined, method, url });
    if (url.includes("/actions/runs/4242/jobs")) {
      return new Response(JSON.stringify(jobs), {
        headers: { "content-type": "application/json" },
        status: 200,
      });
    }
    if (url.includes("/actions/jobs/")) {
      return new Response(logText, { status: 200 });
    }
    if (method === "POST" && url.endsWith("/-/upload/files")) {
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
      return new Response("", { status: 200 });
    }
    if (method === "POST" && url.includes("/comments")) {
      return new Response(JSON.stringify({ id: "1" }), {
        headers: { "content-type": "application/json" },
        status: 201,
      });
    }
    return new Response("not found", { status: 404 });
  };
  return { calls, fetchImpl };
}

describe("GA 判红评论补全红的原因 / 判绿隐藏红在哪", () => {
  it("判红但摘要 0 条时明说 0 条；判绿则整块省略「红在哪」", () => {
    const redEmpty = relayCommentBody({
      ...META,
      jobResults: "success,failure",
      logText: "some failure\nno known shape\n",
    });
    expect(redEmpty).toContain(RELAY_EMPTY_DIGEST_LINE);
    expect(redEmpty).toContain("0 条可识别的失败行");
    expect(parseRelayComment(redEmpty)?.assetPath).toBe("u/key/f.b64");

    const green = relayCommentBody({
      ...META,
      jobResults: "success,success",
      logText: "all green\nno errors here\n",
      scope: RELAY_SCOPE.ALL,
    });
    expect(green).toContain("**结论**：GA 判绿");
    expect(green).not.toContain("红在哪");
    expect(green).not.toContain(RELAY_EMPTY_DIGEST_LINE);
    expect(parseRelayComment(green)?.assetPath).toBe("u/key/f.b64");
  });

  it("描述镜像块同源：判红空摘要念 0 条，判绿省略红在哪", () => {
    const redEmpty = renderRelayDescriptionBlock({
      ...META,
      jobResults: "success,failure",
      logText: "all red, no known shape",
    });
    expect(redEmpty).toContain("**结论**：GA 判红");
    expect(redEmpty).toContain(RELAY_EMPTY_DIGEST_LINE);
    const green = renderRelayDescriptionBlock({
      ...META,
      jobResults: "success,success",
      logText: "all green",
    });
    expect(green).toContain("**结论**：GA 判绿");
    expect(green).not.toContain("红在哪");
  });

  it("判红评论点名失败 job（从搬运正文的 job 头解析），判绿不出现", () => {
    const red = relayCommentBody({
      ...META,
      jobResults: "success,success,failure",
      logText: [
        "== run 51745995885 / job「类型检查」（success）==",
        "== run 51745995885 / job「文件结构硬规则(R1-R12，R5 硬闸)」（failure）==",
        "R5 超限文件(src/foo.ts → 912 行,阈值 900)",
      ].join("\n"),
    });
    expect(red).toContain("**红在哪些 job**：文件结构硬规则(R1-R12，R5 硬闸)。");
    expect(red).not.toContain("类型检查");
    expect(red).toContain("R5 超限文件(src/foo.ts → 912 行,阈值 900)");
    const green = relayCommentBody({
      ...META,
      jobResults: "success,success,success",
      logText: "all green",
      scope: RELAY_SCOPE.ALL,
    });
    expect(green).not.toContain("红在哪些 job");
    expect(green).not.toContain("红在哪");
  });

  it("relayFailedJobsInLog：只挑判红的 job，去重保序，success / skipped 不点名", () => {
    const text = [
      "== run 4242 / job「static-gates」（success）==",
      "== run 4242 / job「heavy-gates」（failure）==",
      "== run 4242 / job「heavy-gates」（failure）==",
      "== run 4242 / job「skipped-job」（skipped）==",
      "== run 4242 / job「timed-out-job」（timed_out）==",
    ].join("\n");
    expect(relayFailedJobsInLog(text)).toEqual(["heavy-gates", "timed-out-job"]);
    expect(relayFailedJobsInLog("")).toEqual([]);
  });

  it("main 端到端：文件结构判据红时，评论点名失败 job 与 R5 违规文件", async () => {
    const { calls, fetchImpl } = relayFetch(
      { jobs: [{ conclusion: "failure", id: 2, name: "文件结构硬规则(R1-R12，R5 硬闸)" }] },
      [
        "== run 4242 / job「文件结构硬规则(R1-R12，R5 硬闸)」（failure）==",
        "[红] 文件结构硬规则(R1-R12，R5 硬闸)（退出码 1 · 8 行输出 · 681ms）",
        "    R5 超限文件(src/lib/core/repository.part2.test.ts → 912 行,阈值 900)。拆分(规范 §12.6 R5)",
      ].join("\n"),
    );
    const out: Array<string> = [];
    const code = await main({
      argv: [],
      env: { ...BASE_ENV, GA_JOB_RESULTS: "success,failure" },
      fetchImpl,
      gzipSync,
      log: (l: string) => out.push(l),
    });
    expect(code).toBe(CODE.OK);
    const comment = calls.find((c) => c.method === "POST" && c.url.includes("/comments"));
    expect(comment?.body).toContain("**结论**：GA 判红");
    expect(comment?.body).toContain("**红在哪些 job**：文件结构硬规则(R1-R12，R5 硬闸)。");
    expect(comment?.body).toContain(
      "R5 超限文件(src/lib/core/repository.part2.test.ts → 912 行,阈值 900)",
    );
  });
});
