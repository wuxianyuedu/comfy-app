/**
 * 每日红单正文第一格「先看这里（30 秒定位）」直接带失败 step 与关键行（Playwright 断言现场形状）。
 */
import { describe, expect, it } from "vitest";

import { CODE, composeBody, main } from "../scripts/ci/ci-ga-daily-failure-issue.mjs";
import { failureBrief, renderLogReadout } from "../scripts/ci/ci-ga-failure-logs.mjs";
import {
  GA_7402_LOG,
  GA_TIMEOUT_LOG,
  GA_VERSION_SET_FAIL_LOG,
  GH_REPO,
  RUN_ID,
  SHA,
  SLUG,
  env,
  fakeFetch,
  jobsJson,
  logs,
  readFields,
  res,
  type FetchLike,
} from "./helpers/ga-daily-failure-fixtures";

const STEP = "全量E2E（cnb 同款判据一字不改）";

describe("每日红单首格简报", () => {
  it("failureBrief 从尾部断言块取到 step 与 Error / Expected / Received", () => {
    const brief = failureBrief(GA_7402_LOG);
    expect(brief.step).toBe("Run node scripts/e2e/e2e-run.mjs");
    const keys = brief.keyLines.join("\n");
    expect(keys).toContain("Error: 第 1 个组头高 84.5px");
    expect(keys).toContain("Expected: < 80");
    expect(keys).toContain("Received:   84.5");
    expect(keys).not.toContain("* [new branch]");
    expect(keys).not.toContain("`error` text,");
    expect(brief.keyLines.length).toBeLessThanOrEqual(5);
  });

  it("composeBody 首格紧跟失败 step 与关键行，不把噪声放进导读", () => {
    const body = composeBody({
      brief: failureBrief(GA_7402_LOG),
      ghRepo: GH_REPO,
      handle: "ci-ga-daily",
      runId: RUN_ID,
      sha: SHA,
      step: STEP,
    });
    const intro = body.split("## 当场读数（出处）")[0] ?? "";
    expect(intro).toContain("失败 step：`Run node scripts/e2e/e2e-run.mjs`");
    expect(intro).toContain("Error: 第 1 个组头高 84.5px");
    expect(intro).toContain("Received:   84.5");
    expect(intro).not.toContain("* [new branch]");
    expect(intro).not.toContain("`error` text,");
  });

  it("main 建单正文首格已带关键行简报（接线不漏）", async () => {
    const seen: { posted?: Record<string, string | undefined> } = {};
    const { ghFetch, cnbFetch } = fakeFetch({
      cnb: (method, path) => {
        if (method === "GET" && path.startsWith(`/${SLUG}/-/labels`)) {
          return res(200, [{ name: "提单人:ci-ga-daily" }]);
        }
        if (method === "GET" && path === `/${SLUG}/-/issues/3500`) {
          return res(200, {
            labels: [{ name: "提单人:ci-ga-daily" }],
            number: 3500,
            title: seen.posted?.["title"] ?? "",
          });
        }
        if (method === "GET" && path.startsWith(`/${SLUG}/-/issues`)) {
          return res(200, []);
        }
        if (method === "POST" && path === `/${SLUG}/-/issues`) {
          return res(201, { number: 3500 });
        }
        if (method === "POST" && path.endsWith("/labels")) {
          return res(200, {});
        }
        return res(404, { message: `${method} ${path}` });
      },
      gh: () => res(200, jobsJson([{ conclusion: "failure", name: STEP }])),
    });
    const wrapped: FetchLike = (url, init) => {
      if ((init?.method ?? "").toUpperCase() === "POST" && url.endsWith("/issues")) {
        seen.posted = readFields(init?.body, ["body", "title"]);
      }
      return cnbFetch(url, init);
    };
    const { log } = logs();
    const code = await main({
      argv: [],
      cnbFetch: wrapped,
      env: env(),
      ghFetch,
      log,
      logReading: {
        ghRepo: GH_REPO,
        jobs: [{ conclusion: "failure", id: 9, name: "daily" }],
        ok: true,
        runId: RUN_ID,
        text: GA_7402_LOG,
      },
    });
    expect(code).toBe(CODE.DONE);
    const body = seen.posted?.["body"] ?? "";
    const intro = body.split("## 当场读数（出处）")[0] ?? "";
    expect(intro).toContain("失败 step：`Run node scripts/e2e/e2e-run.mjs`");
    expect(intro).toContain("Error: 第 1 个组头高 84.5px");
    expect(intro).toContain("Received:   84.5");
  });
});

describe("每日红单超时 / Playwright 失败现场", () => {
  it("failureBrief 给出失败 step、日志原话的超时原因与失败用例摘要，不把构建噪声当关键行", () => {
    const brief = failureBrief(GA_TIMEOUT_LOG);
    expect(brief.step).toBe("Run node scripts/e2e/e2e-run.mjs");
    expect(brief.reason?.text).toContain("timed out after 45 minutes");
    expect(brief.testFailures?.unique).toBe(4);
    expect(brief.testFailures?.attempts).toBe(6);
    expect(brief.testFailures?.specs[0]?.file).toBe("e2e/a11y-pages.spec.ts");
    const keys = brief.keyLines.join("\n");
    expect(keys).toContain("e2e/a11y-pages.spec.ts:53:3");
    expect(keys).toContain("e2e/appearance-steps.spec.ts:33:3");
    expect(keys).toContain("timed out after 45 minutes");
    expect(keys).not.toContain("./src/server/film/workshop-compose.ts");
    expect(keys).not.toContain("gzip 225.1 KB");
  });

  it("composeBody 首格带失败原因（日志原话）与失败用例摘要", () => {
    const body = composeBody({
      brief: failureBrief(GA_TIMEOUT_LOG),
      ghRepo: GH_REPO,
      handle: "ci-ga-daily",
      runId: RUN_ID,
      sha: SHA,
      step: STEP,
    });
    const intro = body.split("## 当场读数（出处）")[0] ?? "";
    expect(intro).toContain("失败原因（日志原话）：");
    expect(intro).toContain("timed out after 45 minutes");
    expect(intro).toContain("失败用例：4 条不重复（6 行含重试）");
    expect(intro).toContain("e2e/a11y-pages.spec.ts");
    expect(intro).not.toContain("gzip 225.1 KB");
  });

  it("renderLogReadout 的失败日志头与关键行给出同一条红因与去噪后的证据", () => {
    const body = renderLogReadout({
      ghRepo: GH_REPO,
      jobs: [{ conclusion: "failure", id: 9, name: "daily" }],
      ok: true,
      runId: RUN_ID,
      text: GA_TIMEOUT_LOG,
    });
    expect(body).toContain("失败 step：Run node scripts/e2e/e2e-run.mjs");
    expect(body).toContain("失败原因（日志原话）：");
    expect(body).toContain("timed out after 45 minutes");
    expect(body).toContain("失败用例：4 条不重复（6 行含重试）");
    const keySection = body.split("### 疑似关键行")[1]?.split("### 失败注解")[0] ?? "";
    expect(keySection).toContain("e2e/a11y-pages.spec.ts:53:3");
    expect(keySection).toContain("timed out after 45 minutes");
    expect(keySection).not.toContain("workshop-compose.ts");
    expect(keySection).not.toContain("gzip 225.1 KB");
  });
});

describe("每日红单脚本诊断行（通用 exit code）现场", () => {
  it("通用退出码前最近的失败语义诊断行作为失败原因，并进入关键行", () => {
    const brief = failureBrief(GA_VERSION_SET_FAIL_LOG);
    expect(brief.step).toBe("Run mkdir -p updater");
    expect(brief.reason?.kind).toBe("diagnostic");
    expect(brief.reason?.text).toContain("package.json 里找不到版本号字段");
    const keys = brief.keyLines.join("\n");
    expect(keys).toContain("package.json 里找不到版本号字段");
    expect(keys).toContain("Process completed with exit code 2.");
  });

  it("renderLogReadout 与 composeBody 都带出这条原因（评论里可见）", () => {
    const brief = failureBrief(GA_VERSION_SET_FAIL_LOG);
    const body = composeBody({
      brief,
      ghRepo: GH_REPO,
      handle: "ci-ga-package-desktop",
      runId: RUN_ID,
      sha: SHA,
      step: "计算并写入本次发布版本（定期发布自动递增 patch）",
      workflowName: "Package desktop (mirror)",
    });
    const intro = body.split("## 当场读数（出处）")[0] ?? "";
    expect(intro).toContain("失败原因（日志原话）：");
    expect(intro).toContain("package.json 里找不到版本号字段");
    const readout = renderLogReadout({
      ghRepo: GH_REPO,
      jobs: [{ conclusion: "failure", id: 9, name: "package" }],
      ok: true,
      runId: RUN_ID,
      text: GA_VERSION_SET_FAIL_LOG,
    });
    expect(readout).toContain("失败原因（日志原话）：");
    expect(readout).toContain("package.json 里找不到版本号字段");
    expect(readout).toContain("Process completed with exit code 2.");
  });

  it("多行 shell 的首行是 if 控制流时，失败 step 取脚本里第一条实际命令", () => {
    const log = [
      '2026-12-27T09:22:30.0000000Z ##[group]Run if ("true" -eq "true") {',
      '2026-12-27T09:22:30.0001000Z if ("true" -eq "true") {',
      "2026-12-27T09:22:30.0002000Z   pnpm tauri build",
      "2026-12-27T09:22:30.0003000Z } else {",
      "2026-12-27T09:22:30.0004000Z   pnpm tauri build --config src-tauri/tauri.updater-off.conf.json",
      "2026-12-27T09:22:30.0005000Z }",
      "2026-12-27T09:22:30.0006000Z shell: pwsh",
      "2026-12-27T09:22:30.0007000Z ##[endgroup]",
      '2026-12-27T09:23:24.6426439Z Error: Route "/_not-found": Next.js encountered uncached or runtime data during prerendering.',
      "2026-12-27T09:23:26.0000000Z ##[error]Process completed with exit code 1.",
    ].join("\n");
    const brief = failureBrief(log);
    expect(brief.step).toBe("Run pnpm tauri build");
    expect(brief.reason?.text).toContain('Route "/_not-found"');
  });
});
