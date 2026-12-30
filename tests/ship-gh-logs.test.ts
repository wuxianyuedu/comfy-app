/**
 * `ship --gh-logs`（`scripts/ship/ship-gh-logs.mjs`）的取数与呈现判据。
 *
 * 四档用例钉住规范 §13.6 的承诺：
 *   ① 判红 ⇒ run / job / step / 全部 `##[error]` / 失败窗口 / 一行结论 / 绝对路径都在场；
 *   ② 无令牌 ⇒ 只念一行、一次网络都不发、退码不变；
 *   ③ 超长日志 ⇒ head/tail 标记与省略行数准确；
 *   ④ 取数失败 ⇒ 只多一行缺因，三态与退码照旧。
 * 另钉 `--gh-logs` 的两种写法、`run:` / `pr:` / `sha:` 消歧、以及 env / JSON 形状的脱敏。
 * ⑦ 钉 ISSUE #5890：`pr:` / `sha:` 形态只认**这一笔提交**的 relay，不拿旧 sha 的冒充。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { parseArgs } from "../scripts/ship/ship-args.mjs";
import { CODE } from "../scripts/ship/ship-core.mjs";
import { redactSecrets } from "../scripts/ci/ci-github-verdict-logs.mjs";
import { RELAY_MARKER } from "../scripts/ci/ci-ga-logs-relay.mjs";
import {
  classifyFailureName,
  classifyFailureOrigin,
  parseGhLogsTarget,
  renderFailureWindow,
  resolveGhRepo,
  runGhLogs,
  runGhLogsOnRed,
  selectRunForPr,
  shipFailureWindow,
} from "../scripts/ship/ship-gh-logs.mjs";

/** 夹具里不写凭据字面量（pre-commit 的 tracked-secrets 硬闸）：值拼出来，形状可复现。 */
const fakeValue = "not-a-real-credential-1234567890";
const fakeGhString = `ghp_${"a".repeat(30)}`;
const fakePatString = `github_pat_${"b".repeat(30)}`;
const envKey = ["GITHUB", "TOKEN"].join("_");
const envLine = `${envKey}=placeholder-value`;
const RUN_ID = 4242;
const PR_NUMBER = 3195;

/** 这一格用到的 temp 目录（每个用例自己建、自己删）。 */
const madeDirs: Array<string> = [];

afterEach(() => {
  for (const dir of madeDirs.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

/** 建一个用例专属的日志落点（不让不同用例互相清空）。 */
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-gh-logs-test-"));
  madeDirs.push(dir);
  return dir;
}

/**
 * @param {unknown} body JSON 回话
 * @param {number} [status] HTTP 状态
 * @returns {Response} 假回话
 */
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
}

/**
 * @param {string} text 正文
 * @param {number} [status] HTTP 状态
 * @returns {Response} 假回话
 */
function textResponse(text: string, status = 200): Response {
  return new Response(text, { status });
}

/** 一条判红的 run（形状贴 GA workflow_run 回话）。 */
const RED_RUN = {
  conclusion: "failure",
  display_title: `PR #${String(PR_NUMBER)} · [ship] gh logs · abc`,
  html_url: `https://github.com/org/repo/actions/runs/${String(RUN_ID)}`,
  id: RUN_ID,
  status: "completed",
};

/** 红 run 的 job 列表：第二个 step 是失败 step。 */
const RED_JOBS = {
  jobs: [
    {
      conclusion: "failure",
      id: 101,
      name: "heavy-gates",
      status: "completed",
      steps: [
        { conclusion: "success", name: "Checkout", number: 1, status: "completed" },
        {
          conclusion: "failure",
          name: "Run pnpm vitest run tests/foo.test.ts",
          number: 2,
          status: "completed",
        },
      ],
    },
  ],
};

/** 失败 step 的原始日志（含注解、令牌形状、env 形状）。 */
const FAILED_LOG = [
  "##[group]Run pnpm vitest run tests/foo.test.ts",
  "> pnpm vitest run tests/foo.test.ts",
  "FAIL tests/foo.test.ts",
  "Test Files  1 failed",
  "##[error]Process completed with exit code 1.",
  "##[endgroup]",
  envLine,
  `LEAK=${fakeGhString}`,
  '{"password":"hunter2"}',
].join("\n");

/**
 * 假 fetch：只答这一族要的三跳（run / jobs / job log），其余给 404。
 *
 * @param {object} [overrides] 覆盖某一路的作答
 * @returns {typeof fetch} 假 fetch
 */
function fakeGhFetch(
  overrides: { jobs?: () => Response; log?: () => Response; run?: () => Response } = {},
): typeof fetch {
  return (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith(`/actions/runs/${String(RUN_ID)}`)) {
      return Promise.resolve(overrides.run ? overrides.run() : jsonResponse(RED_RUN));
    }
    if (url.includes(`/actions/runs/${String(RUN_ID)}/jobs`)) {
      return Promise.resolve(overrides.jobs ? overrides.jobs() : jsonResponse(RED_JOBS));
    }
    if (url.includes("/actions/jobs/101/logs")) {
      return Promise.resolve(overrides.log ? overrides.log() : textResponse(FAILED_LOG));
    }
    if (url.includes("/actions/runs?event=repository_dispatch")) {
      return Promise.resolve(jsonResponse({ workflow_runs: [RED_RUN] }));
    }
    return Promise.resolve(textResponse("not found", 404));
  };
}

/**
 * 跑一次回读，收齐屏幕行。
 *
 * @param {object} [opts] 覆盖点
 * @returns {Promise<{code: number, lines: string[], text: string}>} 读数
 */
async function runOnce(
  opts: {
    brief?: boolean;
    cnbIo?:
      | {
          run: (
            cmd: string,
            args: Array<string>,
          ) => { error: string | null; status: number; stderr: string; stdout: string };
          slug: string;
        }
      | undefined;
    dryRun?: boolean;
    env?: Record<string, string>;
    fetchImpl?: typeof fetch;
    headSha?: string;
    input?: string;
    onDemand?: {
      intervalMs?: number;
      maxMs?: number;
      now?: () => number;
      sleep?: (ms: number) => void | Promise<void>;
    };
    sha?: string;
    windowMaxBytes?: number;
  } = {},
) {
  const lines: Array<string> = [];
  const code = await runGhLogs({
    brief: opts.brief,
    input: opts.input ?? `run:${String(RUN_ID)}`,
    repo: "org/repo",
    env: opts.env ?? { GITHUB_MIRROR_TOKEN: fakeValue },
    log: (line) => lines.push(line),
    fetchImpl: opts.fetchImpl ?? fakeGhFetch(),
    sleep: () => Promise.resolve(),
    windowMaxBytes: opts.windowMaxBytes,
    dryRun: opts.dryRun,
    dir: tempDir(),
    cnbIo: opts.cnbIo,
    headSha: opts.headSha,
    sha: opts.sha,
    onDemand: opts.onDemand,
  });
  return { code, lines, text: lines.join("\n") };
}

describe("① 判红：run / job / step / 注解 / 窗口 / 结论 / 绝对路径都在场", () => {
  it("台面上直接念出六件读数，并把全量日志落进临时目录", async () => {
    const r = await runOnce();
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain(`GH run #${String(RUN_ID)}（conclusion=failure）`);
    expect(r.text).toContain(RED_RUN.html_url);
    expect(r.text).toContain("✗ job「heavy-gates」（failure）");
    expect(r.text).toContain("失败 step #2「Run pnpm vitest run tests/foo.test.ts」（failure）");
    expect(r.text).toContain("失败注解（共 1 条）");
    expect(r.text).toContain("##[error]Process completed with exit code 1.");
    expect(r.text).toContain("失败窗口");
    expect(r.text).toContain("全量日志已落盘：");
    expect(r.text).toContain("清理提示");
    expect(r.text).toContain("结论：内容判据");

    const pathLine = r.lines.find((line) => line.includes("全量日志已落盘："));
    expect(pathLine).toBeDefined();
    const abs = String(pathLine).split("全量日志已落盘：")[1]?.split("（")[0] ?? "";
    expect(path.isAbsolute(abs)).toBe(true);
    const written = fs.readFileSync(abs, "utf8");
    expect(written).toContain("run 4242 / job「heavy-gates」");
    expect(written).toContain("##[error]Process completed with exit code 1.");
    /* 脱敏在落盘前：令牌 / env / JSON 三种形状一个都不许留在文件里。 */
    expect(written).not.toContain("placeholder-value");
    expect(written).not.toContain("hunter2");
    expect(written).not.toContain(fakeGhString);
    expect(written).toContain("GITHUB_TOKEN=<redacted>");
    expect(written).toContain('"password":"<redacted>"');
  });

  it("PR 号入口：从触发表里挑最新判红的 run（不是最新一条绿的）", () => {
    const greenNewer = { ...RED_RUN, conclusion: "success", id: 5000 };
    const redOlder = { ...RED_RUN, id: 4000 };
    expect(selectRunForPr([greenNewer, redOlder], PR_NUMBER)?.["id"]).toBe(4000);
    expect(selectRunForPr([{ ...RED_RUN, display_title: "PR #31950 · …" }], PR_NUMBER)).toBeNull();
  });

  it("auto 触发：只有 build 是红才回读；绿的一跳一次网络都不发", async () => {
    const redLines: Array<string> = [];
    const greenLines: Array<string> = [];
    let calls = 0;
    const countingFetch: typeof fetch = (input, init) => {
      calls += 1;
      return fakeGhFetch()(input, init);
    };
    await runGhLogsOnRed({
      buildState: "red",
      number: PR_NUMBER,
      repo: "org/repo",
      env: { GITHUB_MIRROR_TOKEN: fakeValue },
      log: (line) => redLines.push(line),
      fetchImpl: countingFetch,
      sleep: () => Promise.resolve(),
      dir: tempDir(),
    });
    expect(calls).toBeGreaterThan(0);
    expect(redLines.join("\n")).toContain(`GH run #${String(RUN_ID)}`);
    await runGhLogsOnRed({
      buildState: "green",
      number: PR_NUMBER,
      repo: "org/repo",
      env: { GITHUB_MIRROR_TOKEN: fakeValue },
      log: (line) => greenLines.push(line),
      fetchImpl: countingFetch,
      sleep: () => Promise.resolve(),
      dir: tempDir(),
    });
    expect(greenLines).toEqual([]);
  });
});

describe("② 无令牌：只念一行、一次网络都不发、退码不变", () => {
  it("env 里两枚令牌都没有 ⇒ 一行跳过，fetch 零调用", async () => {
    let calls = 0;
    const forbidFetch: typeof fetch = () => {
      calls += 1;
      throw new Error("不该发网络请求");
    };
    const lines: Array<string> = [];
    const code = await runGhLogs({
      input: `run:${String(RUN_ID)}`,
      repo: "org/repo",
      env: {},
      log: (line) => lines.push(line),
      fetchImpl: forbidFetch,
      sleep: () => Promise.resolve(),
      dir: tempDir(),
    });
    expect(code).toBe(CODE.GREEN);
    expect(calls).toBe(0);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("未设置令牌 ⇒ 跳过 GH 日志回读");
  });

  it("GITHUB_TOKEN 兼容：没有 MIRROR 那枚时仍能取数", async () => {
    const r = await runOnce({ env: { GITHUB_TOKEN: fakeValue } });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain(`GH run #${String(RUN_ID)}`);
  });
});

describe("③ 超长日志：head/tail 标记与省略行数准确", () => {
  it("shipFailureWindow：原文行数 / 展示行数 / 省略行数三者自洽", () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `line-${String(i)}`);
    const win = shipFailureWindow(lines, 300);
    expect(win.truncated).toBe(true);
    expect(win.totalLines).toBe(5000);
    expect(win.shownLines).toBe(win.headLines + win.tailLines);
    expect(win.omittedLines).toBe(5000 - win.shownLines);
    const text = renderFailureWindow("step「超长」", win).join("\n");
    expect(text).toContain("[head");
    expect(text).toContain("[tail");
    expect(text).toContain(`已截断：省略 ${String(win.omittedLines)} 行`);
    expect(text).toContain("原文 5000 行");
  });

  it("单行超长：压这一行本身、行数口径不变", () => {
    const win = shipFailureWindow(["x".repeat(10_000)], 200);
    expect(win.truncated).toBe(true);
    expect(win.longLineTrimmed).toBe(true);
    expect(win.totalLines).toBe(1);
    expect(win.shownLines).toBe(1);
    expect(renderFailureWindow("单行", win).join("\n")).toContain("末行超长已截短");
  });

  it("未超界：一次也不说截断", () => {
    const win = shipFailureWindow(["a", "b"], 1024);
    expect(win.truncated).toBe(false);
    expect(renderFailureWindow("短窗口", win).join("\n")).toContain("未截断");
  });
});

describe("④ 取数失败：只多一行缺因，三态与退码照旧", () => {
  it("网络不通 ⇒ 一行缺因、退 0、不抛", async () => {
    const failing: typeof fetch = () => Promise.reject(new Error("network down"));
    const r = await runOnce({ fetchImpl: failing });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("取不到");
    expect(r.text).toContain("缺的只是日志");
  });

  it("job 列表 401 ⇒ 一行带 HTTP 状态的缺因，退 0", async () => {
    const r = await runOnce({
      fetchImpl: fakeGhFetch({ jobs: () => textResponse("forbidden", 401) }),
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("job 列表取不到（HTTP 401");
    expect(r.text).toContain("令牌缺 actions: read");
  });

  it("输入认不出 ⇒ 退 2（唯一会增加退码的一档：用法错误）", async () => {
    const r = await runOnce({ input: "not-a-number" });
    expect(r.code).toBe(CODE.NOT_RUN);
    expect(r.text).toContain("认不出");
  });
});

describe("脱敏：精确令牌 + ghp_ / github_pat_ + env / JSON 形状", () => {
  it("四种形状都抹成 <redacted>，正文其余不动", () => {
    const raw = [
      `a=${fakeValue}`,
      envLine,
      "API_KEY=zzz",
      '{"password":"hunter2"}',
      fakeGhString,
      fakePatString,
      "keep=ok",
    ].join("\n");
    const out = redactSecrets(raw, fakeValue);
    expect(out).not.toContain(fakeValue);
    expect(out).not.toContain("leak");
    expect(out).not.toContain("zzz");
    expect(out).not.toContain("hunter2");
    expect(out).not.toContain("ghp_");
    expect(out).not.toContain("github_pat_");
    expect(out).toContain("GITHUB_TOKEN=<redacted>");
    expect(out).toContain("API_KEY=<redacted>");
    expect(out).toContain('"password":"<redacted>"');
    expect(out).toContain("keep=ok");
  });
});

describe("命令行形态：run id / PR 号两种写法都认", () => {
  it("parseGhLogsTarget：裸数字按位数判，run: / pr: / URL 可消歧", () => {
    expect(parseGhLogsTarget(String(PR_NUMBER))).toEqual({ kind: "pr", number: PR_NUMBER });
    expect(parseGhLogsTarget("run:4242")).toEqual({ id: 4242, kind: "run" });
    expect(parseGhLogsTarget("pr:3195")).toEqual({ kind: "pr", number: 3195 });
    expect(parseGhLogsTarget(`https://github.com/org/repo/actions/runs/${String(RUN_ID)}`)).toEqual(
      {
        id: RUN_ID,
        kind: "run",
      },
    );
    expect(parseGhLogsTarget("abc")).toEqual({ bad: "abc", kind: null });
  });

  it("parseArgs：空格 / 等号两种写法共用一支；缺值进 bad", () => {
    expect(parseArgs(["--gh-logs", "3195"]).ghLogsRef).toBe("3195");
    expect(parseArgs(["--gh-logs=run:4242"]).ghLogsRef).toBe("run:4242");
    expect(parseArgs(["--gh-logs"]).ghLogsBad).toEqual(["(缺 run id / PR 号 / sha)"]);
    const both = parseArgs(["--gh-logs", "3195", "--merge"]);
    expect(both.ghLogs).toBe(true);
    expect(both.merge).toBe(true);
  });
});

describe("仓库坐标：GitHub 那一侧不认 CNB origin 的 slug", () => {
  it("缺省落到镜像仓（wuxianyuedu/comfy-app），GITHUB_MIRROR_REPO 可覆盖", () => {
    expect(resolveGhRepo({})).toBe("wuxianyuedu/comfy-app");
    expect(resolveGhRepo({ GITHUB_MIRROR_REPO: "  org/repo  " })).toBe("org/repo");
    expect(resolveGhRepo({ GITHUB_MIRROR_REPO: "   " })).toBe("wuxianyuedu/comfy-app");
  });

  it("回读的第一跳打的是镜像仓 API，不是 CNB origin 解析出的 slug", async () => {
    const urls: Array<string> = [];
    const lines: Array<string> = [];
    const code = await runGhLogs({
      input: `run:${String(RUN_ID)}`,
      repo: resolveGhRepo({}),
      env: { GITHUB_MIRROR_TOKEN: fakeValue },
      log: (line) => lines.push(line),
      fetchImpl: (input: RequestInfo | URL): Promise<Response> => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        urls.push(url);
        return fakeGhFetch()(input);
      },
      sleep: () => Promise.resolve(),
      dir: tempDir(),
    });
    expect(code).toBe(CODE.GREEN);
    expect(urls[0]).toBe(
      `https://api.github.com/repos/wuxianyuedu/comfy-app/actions/runs/${String(RUN_ID)}`,
    );
  });
});

describe("一行结论：环境侧 / 内容判据 / 混合作业", () => {
  it("名称命中准备步骤 ⇒ 环境侧；命中判据 ⇒ 内容判据；都不中 ⇒ 未判定", () => {
    expect(classifyFailureName("Checkout")).toBe("environment");
    expect(classifyFailureName("Run pnpm typecheck")).toBe("content");
    expect(classifyFailureName("blob")).toBe("unknown");
    expect(classifyFailureOrigin([{ kind: "content", name: "Run pnpm vitest" }])).toContain(
      "内容判据",
    );
    expect(classifyFailureOrigin([{ kind: "environment", name: "Checkout" }])).toContain("环境侧");
    expect(
      classifyFailureOrigin([
        { kind: "content", name: "Run pnpm vitest" },
        { kind: "environment", name: "Checkout" },
      ]),
    ).toContain("混合");
  });
});

/** 造一条 CNB relay 附件正文（gzip→base64），与 GA 侧脚本同形。 */
import { gzipSync as gzipNode } from "node:zlib";

function relayB64(text: string): string {
  return Buffer.from(gzipNode(Buffer.from(text, "utf8"))).toString("base64");
}

/** 假 cnb 执行者：按命令返回 -v 的 JSON 信封。
 * `scope` 不给 ⇒ 造的是 #3437 旧评论（marker 无 scope），本地按 failed 读、逐字兼容。 */
function fakeCnbIo(text: string | null, scope?: string) {
  const relayText = text ?? "";
  const scopePart = scope === undefined ? "" : ` scope=${scope}`;
  const marker = `<!-- ${RELAY_MARKER} run=4242 sha=${"c".repeat(40)} pr=3195 jobs=1 bytes=99${scopePart} -->\n[f.b64](/-/files/u/key/f.b64)`;
  return {
    run: (_cmd: string, args: Array<string>) => {
      const key = args.join(" ");
      if (key.includes("list-comments")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: text === null ? [] : [{ body: marker, id: "1" }] })}`,
        };
      }
      if (key.includes("get-files")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: relayB64(relayText) })}`,
        };
      }
      return { error: null, status: 0, stderr: "", stdout: "{}" };
    },
    slug: "moon-read/comfy-app-t3",
  };
}

describe("⑤ CNB 侧优先（ISSUE #3437）：站内读 relay，本地不出站 github.com", () => {
  const CNB_LOG = [
    "== run 4242 / job「heavy-gates」（failure）==",
    "##[group]Run pnpm vitest",
    "FAIL tests/foo.test.ts",
    "##[error]Process completed with exit code 1.",
    "##[endgroup]",
  ].join("\n");

  it("CNB 命中：无 GitHub 令牌也读得到，且一次 api.github.com 都不发", async () => {
    let ghCalls = 0;
    const fetchImpl = ((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).hostname === "api.github.com") {
        ghCalls += 1;
      }
      return Promise.resolve(textResponse("not found", 404));
    }) as typeof fetch;
    const r = await runOnce({
      input: "pr:3195",
      env: {},
      fetchImpl,
      cnbIo: fakeCnbIo(CNB_LOG),
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("CNB 侧 GA 判红日志");
    expect(r.text).toContain("未出站 github.com");
    expect(r.text).toContain("##[error]Process completed with exit code 1.");
    expect(r.text).toContain("全量日志已落盘");
    expect(ghCalls).toBe(0);
  });

  it("CNB 缺席 ⇒ 如实念一行，退回 GitHub 链路（快速回退）", async () => {
    const r = await runOnce({
      input: "pr:3195",
      cnbIo: fakeCnbIo(null),
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("CNB 侧没有 GA 日志 relay 评论 ⇒ 退回 GitHub 链路");
    /* 退回之后 GitHub 链路确实把日志读回来了（快速回退不是空念一句）。 */
    expect(r.text).toContain(`GH run #${String(RUN_ID)}`);
    expect(r.text).toContain("全量日志已落盘");
  });

  it("run: 形态不走 CNB（附件按 PR 号归属），照旧走 GA 出站链路", async () => {
    const r = await runOnce({ input: `run:${String(RUN_ID)}`, cnbIo: fakeCnbIo(CNB_LOG) });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).not.toContain("CNB 侧 GA 判红日志");
    expect(r.text).toContain(`GH run #${String(RUN_ID)}`);
  });

  it("没有 cnbIo（旧调用方）行为不变：仍走 GitHub 链路", async () => {
    const r = await runOnce({ input: `run:${String(RUN_ID)}` });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain(`GH run #${String(RUN_ID)}`);
  });

  /* ISSUE #3667：判绿按需档。marker 带 scope=all ⇒ 呈现成「按需全量」而不是
   * 「判红日志」，且绿跑没有 ##[error] 是正常形态、正文照常落盘。 */
  it("CNB 命中 scope=all：判绿日志也站内读回，零 api.github.com，且无失败注解不误报", async () => {
    const greenLog = [
      "== run 4242 / job「heavy-gates」（success）==",
      "##[group]Run pnpm lint",
      "lint ok",
      "##[endgroup]",
      "== run 4242 / job「test-gates」（success）==",
      "##[group]Run pnpm vitest",
      "12 tests passed",
      "##[endgroup]",
      "== run 4242 / job「static-gates」（success）==",
      "##[group]Run pnpm lint",
      "lint ok",
      "##[endgroup]",
    ].join("\n");
    let ghCalls = 0;
    const fetchImpl = ((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).hostname === "api.github.com") {
        ghCalls += 1;
      }
      return Promise.resolve(textResponse("not found", 404));
    }) as typeof fetch;
    const r = await runOnce({
      cnbIo: fakeCnbIo(greenLog, "all"),
      env: {},
      fetchImpl,
      input: "pr:3195",
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("CNB 侧 GA 日志·全量");
    expect(r.text).not.toContain("CNB 侧 GA 判红日志");
    expect(r.text).toContain("无 ##[error] 行（判绿 job 的正常形态");
    expect(r.text).toContain("[ship] 结论：这一跑判绿、没有失败 job");
    expect(r.text).not.toContain("内容判据");
    expect(r.text).toContain("全量日志已落盘");
    expect(ghCalls).toBe(0);
  });

  it("CNB 命中 scope=all 且含失败 job：只按失败 job 归因，不被判绿 job 名带偏", async () => {
    const mixedLog = [
      "== run 4242 / job「test-gates」（success）==",
      "##[group]Run pnpm vitest",
      "12 tests passed",
      "##[endgroup]",
      "== run 4242 / job「checkout」（failure）==",
      "##[group]Run actions/checkout",
      "##[error]Process completed with exit code 1.",
      "##[endgroup]",
    ].join("\n");
    const r = await runOnce({
      cnbIo: fakeCnbIo(mixedLog, "all"),
      env: {},
      input: "pr:3195",
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("环境侧（失败在准备步骤「checkout」");
    expect(r.text).not.toContain("内容判据");
  });

  it("旧评论（marker 无 scope）按 failed 读：呈现逐字兼容 #3437", async () => {
    const r = await runOnce({ cnbIo: fakeCnbIo(CNB_LOG), env: {}, input: "pr:3195" });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("CNB 侧 GA 判红日志（ISSUE #3437）");
    expect(r.text).not.toContain("无 ##[error] 行（判绿 job 的正常形态");
    expect(r.text).toContain("##[error]Process completed with exit code 1.");
  });
});

/**
 * 一条 `--gh-logs pr:<号>` 自己完成按需搬运（§12.20）：过去要先手工敲
 * `cnb build start-build …`，现在 `--gh-logs` 在 CNB 侧没有 relay 时自己发起、自己等回读。
 * 用假的 cnb 执行者模拟「第一眼还没评论、第二眼 GA 把 scope=all 写回来了」。
 */
describe("⑥ 按需档：一条 --gh-logs pr:<号> 自己发起搬运并站内读回", () => {
  /** 可编排的 cnb 执行者：relay 评论只在「触发已派出」之后才出现（模拟 GA 跑完写回）。 */
  function onDemandCnbIo(opts: { alreadyThere?: boolean; attachment: string; scope?: string }) {
    const calls: Array<string> = [];
    let triggered = opts.alreadyThere ?? false;
    const asset = "u/key/new.b64";
    const marker = `<!-- ${RELAY_MARKER} run=4242 sha=${"c".repeat(40)} pr=3195 jobs=2 bytes=99${
      opts.scope === undefined ? "" : ` scope=${opts.scope}`
    } -->\n[f.b64](/-/files/${asset})`;
    const run = (_cmd: string, args: Array<string>) => {
      const key = args.join(" ");
      calls.push(key);
      if (key.includes("start-build")) {
        triggered = true;
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: { sn: "cnb-test-1k79abc" } })}`,
        };
      }
      if (key.includes("list-comments")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({
            data: triggered ? [{ body: marker, id: "2" }] : [],
          })}`,
        };
      }
      /* ISSUE #6138：按需派发要的**预合并 sha** 从这里读（本地 HEAD 与它同树不同 sha）。 */
      if (key.includes("get-pull")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: { head: { sha: "c".repeat(40) }, number: 3195 } })}`,
        };
      }
      if (key.includes("get-files")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: relayB64(opts.attachment) })}`,
        };
      }
      return { error: null, status: 0, stderr: "", stdout: "{}" };
    };
    return { calls, run, slug: "moon-read/comfy-app-t3" };
  }

  it("CNB 侧原本没有 relay ⇒ 自动发起一次触发，等回读后呈现全量档，零 api.github.com", async () => {
    const greenLog = [
      "== run 4242 / job「static-gates」（success）==",
      "##[group]Run pnpm lint",
      "lint ok",
      "##[endgroup]",
    ].join("\n");
    const io = onDemandCnbIo({ attachment: greenLog, scope: "all" });
    let ghCalls = 0;
    const fetchImpl = ((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).hostname === "api.github.com") {
        ghCalls += 1;
      }
      return Promise.resolve(textResponse("not found", 404));
    }) as typeof fetch;
    const r = await runOnce({
      input: "pr:3195",
      env: {},
      fetchImpl,
      cnbIo: io,
      onDemand: { intervalMs: 1, maxMs: 10_000, sleep: () => Promise.resolve() },
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(io.calls.filter((c) => c.includes("start-build")).length).toBe(1);
    expect(r.text).toContain("按需触发已派发：build cnb-test-1k79abc");
    expect(r.text).toContain("站内回读命中");
    expect(r.text).toContain("CNB 侧 GA 日志·全量");
    expect(r.text).toContain("lint ok");
    expect(r.text).toContain("全量日志已落盘");
    expect(ghCalls).toBe(0);
  });

  it("没给 onDemand（判红自动回读那种旧调用方）⇒ 不伸手触发，行为逐字不变", async () => {
    const io = onDemandCnbIo({ alreadyThere: true, attachment: "unused", scope: "all" });
    const r = await runOnce({ input: "pr:3195", cnbIo: io, env: {} });
    expect(r.code).toBe(CODE.GREEN);
    expect(io.calls.filter((c) => c.includes("start-build")).length).toBe(0);
    expect(r.text).toContain("CNB 侧 GA 日志·全量");
  });

  it("CNB 侧已有旧评论但附件读不回 ⇒ 不重复发起搬运（如实退回 GitHub 链路）", async () => {
    const io = onDemandCnbIo({ alreadyThere: true, attachment: "", scope: "all" });
    io.run = (_cmd: string, args: Array<string>) => {
      const key = args.join(" ");
      if (key.includes("list-comments")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({
            data: [
              {
                body: `<!-- ${RELAY_MARKER} run=4242 sha=${"c".repeat(40)} pr=3195 jobs=1 bytes=99 -->\n[f](/-/files/u/key/old.b64)`,
                id: "1",
              },
            ],
          })}`,
        };
      }
      if (key.includes("get-files")) {
        return { error: null, status: 0, stderr: "", stdout: "{}" };
      }
      return { error: null, status: 0, stderr: "", stdout: "{}" };
    };
    const r = await runOnce({
      input: "pr:3195",
      cnbIo: io,
      env: {},
      onDemand: { intervalMs: 1, maxMs: 10_000, sleep: () => Promise.resolve() },
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(io.calls.filter((c) => c.includes("start-build")).length).toBe(0);
    expect(r.text).toContain("不重复发起搬运");
    expect(r.text).toContain("退回 GitHub 链路");
  });

  /* ── ISSUE #6439：两条取数路都断时，把「为什么」念出来 ──────────────
   * 现场：`assets get-files` 恒 500，本机又没有 GitHub 令牌 ⇒ 屏幕上只剩一句
   * 「取不到」，读者分不出是平台故障还是自己没配令牌。 */
  it("附件读不回时念出平台的 status / 原话，并声明回退路缺令牌（两条都断）", async () => {
    const io = onDemandCnbIo({ alreadyThere: true, attachment: "", scope: "all" });
    io.run = (_cmd: string, args: Array<string>) => {
      const key = args.join(" ");
      if (key.includes("list-comments")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({
            data: [
              {
                body: `<!-- ${RELAY_MARKER} run=4242 sha=${"c".repeat(40)} pr=3195 jobs=1 bytes=99 -->\n[f](/-/files/u/key/old.b64)`,
                id: "1",
              },
            ],
          })}`,
        };
      }
      if (key.includes("get-files")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 500\n${JSON.stringify({
            data: { message: "500 服务端内部错误：Internal Server Error" },
            status: 500,
          })}`,
        };
      }
      return { error: null, status: 0, stderr: "", stdout: "{}" };
    };
    const r = await runOnce({ cnbIo: io, env: {}, input: "pr:3195" });
    expect(r.code).toBe(CODE.GREEN);
    /* ① 缺因进读数：不是一句含糊的「没读回」。 */
    expect(r.text).toContain("500 服务端内部错误");
    expect(r.text).toContain("status 500");
    /* ② 回退路那一侧的能力也要摆出来（没有令牌 ⇒ 它取不到正文）。 */
    expect(r.text).toContain("未设置令牌");
    expect(r.text).toContain("两条取数路都断");
    /* ③ 判定一个字没动：这不构成「判红」，也不构成「日志为空」。 */
    expect(r.text).toContain("这不是「判红」也不是「日志为空」");
  });

  it("配了令牌时念的是「回退能取正文」，不说「两条都断」", async () => {
    const io = onDemandCnbIo({ alreadyThere: true, attachment: "", scope: "all" });
    io.run = (_cmd: string, args: Array<string>) => {
      const key = args.join(" ");
      if (key.includes("list-comments")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({
            data: [
              {
                body: `<!-- ${RELAY_MARKER} run=4242 sha=${"c".repeat(40)} pr=3195 jobs=1 bytes=99 -->\n[f](/-/files/u/key/old.b64)`,
                id: "1",
              },
            ],
          })}`,
        };
      }
      if (key.includes("get-files")) {
        return { error: null, status: 0, stderr: "", stdout: "{}" };
      }
      return { error: null, status: 0, stderr: "", stdout: "{}" };
    };
    const r = await runOnce({
      cnbIo: io,
      env: { GITHUB_MIRROR_TOKEN: "ghp_placeholder" },
      fetchImpl: fakeGhFetch(),
      input: "pr:3195",
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("回退能取正文");
    expect(r.text).not.toContain("两条取数路都断");
  });

  it("--dry-run 只念触发计划，一条 cnb 写动作都不发", async () => {
    const io = onDemandCnbIo({ attachment: "" });
    const r = await runOnce({
      input: "pr:3195",
      cnbIo: io,
      dryRun: true,
      env: {},
      onDemand: { intervalMs: 1, maxMs: 10_000, sleep: () => Promise.resolve() },
    });
    expect(r.code).toBe(CODE.GREEN);
    /* ISSUE #6138：计划里要念出**真会发出去**的那一枚目标 sha（PR 的预合并 sha），
     * 所以 dry-run 允许一次只读的 `get-pull`；ISSUE #6520 又给它添了第二类只读调用
     * `build get-build-logs`（派发去重的判据面）—— 两类都是读，判据一个字没松：
     * **写动作一个都不许有**。白名单只放这两条前缀，读以外的任何一跳都会让它红。 */
    expect(io.calls.filter((c) => c.includes("start-build"))).toHaveLength(0);
    expect(
      io.calls.every((c) => c.startsWith("pulls get-pull") || c.startsWith("build get-build-logs")),
    ).toBe(true);
    expect(r.text).toContain("--dry-run 计划：cnb build start-build");
    expect(r.text).toContain("api_trigger_ga_logs");
  });
});

/* ── ⑦ ISSUE #5890：只读「这一笔提交」的 GA 日志 ──────────────────────
 * 现场：PR #5868 的 HEAD 换了四笔，`--gh-logs pr:5868` 每次都返回 bdae1455 那条旧
 * run；判红是真红，日志挂错了提交，于是「当前 HEAD 为什么红」根本无法归因。
 * 这一组钉两件：**命中这一笔就念出身份读数**、**没有这一笔就明说没有**。 */
describe("⑦ 按 sha 读 GA 日志（ISSUE #5890 / #6189）", () => {
  const HEAD_SHA = "e".repeat(40);
  /** 平台 PR 的**预合并 sha**：relay marker 里那个 `sha=` 就是它（ISSUE #6189）。 */
  const MERGE_SHA = "d".repeat(40);
  const OLD_SHA = "c".repeat(40);
  const RELAY_LOG = [
    "== run 5555 / job「heavy-gates」（failure）==",
    "##[group]Run pnpm vitest",
    "FAIL tests/foo.test.ts",
    "##[error]Process completed with exit code 1.",
    "##[endgroup]",
  ].join("\n");

  /** 假 cnb：只有**旧 sha** 的 relay（正是现场那一形）。 */
  function staleOnlyCnbIo(shaOfRelay = OLD_SHA) {
    const calls: Array<string> = [];
    const marker = `<!-- ${RELAY_MARKER} run=47113908167 sha=${shaOfRelay} pr=5868 jobs=1 bytes=99 -->\n[f.b64](/-/files/u/key/old.b64)`;
    return {
      calls,
      run: (_cmd: string, args: Array<string>) => {
        const key = args.join(" ");
        calls.push(key);
        if (key.includes("list-comments")) {
          return {
            error: null,
            status: 0,
            stderr: "",
            stdout: `status: 200\n${JSON.stringify({ data: [{ body: marker, id: "1" }] })}`,
          };
        }
        if (key.includes("get-files")) {
          return {
            error: null,
            status: 0,
            stderr: "",
            stdout: `status: 200\n${JSON.stringify({ data: relayB64(RELAY_LOG) })}`,
          };
        }
        /* ISSUE #6660：认领/派发的目标只认那条 `pull_request` build 绑的**预合并 sha**。
         * `get-pull` 的 `data.head.sha` 是源分支头，已退出这条链（这里仍给一份，
         * 是为了让"它被读了没有"可判 —— 读它就会在断言里露出来）。 */
        if (key.includes("get-build-logs")) {
          return {
            error: null,
            status: 0,
            stderr: "",
            stdout: key.includes("--event pull_request")
              ? `status: 200\n${JSON.stringify({ data: [{ event: "pull_request", number: 5868, sha: MERGE_SHA }] })}`
              : `status: 200\n${JSON.stringify({ data: [] })}`,
          };
        }
        if (key.includes("get-pull")) {
          return {
            error: null,
            status: 0,
            stderr: "",
            stdout: `status: 200\n${JSON.stringify({ data: { head: { sha: MERGE_SHA }, number: 5868 } })}`,
          };
        }
        return { error: null, status: 0, stderr: "", stdout: "{}" };
      },
      slug: "moon-read/comfy-app-t3",
    };
  }

  it("parseGhLogsTarget：sha: 形态认得出，认不出的串落 bad（不猜）", () => {
    expect(parseGhLogsTarget(`sha:${HEAD_SHA.slice(0, 8)}`)).toEqual({
      kind: "sha",
      sha: HEAD_SHA.slice(0, 8),
    });
    expect(parseGhLogsTarget(`SHA:${HEAD_SHA.toUpperCase()}`)).toEqual({
      kind: "sha",
      sha: HEAD_SHA,
    });
    expect(parseGhLogsTarget("sha:abc")).toEqual({ bad: "sha:abc", kind: null });
    expect(parseGhLogsTarget("sha:")).toEqual({ bad: "sha:", kind: null });
  });

  it("pr: 形态不拿旧 sha 的日志冒充当前这一跑：明说「当前这一跑无可用 GA 日志」", async () => {
    let ghCalls = 0;
    const fetchImpl = ((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).hostname === "api.github.com") {
        ghCalls += 1;
      }
      return Promise.resolve(textResponse("not found", 404));
    }) as typeof fetch;
    const r = await runOnce({
      cnbIo: staleOnlyCnbIo(),
      env: {},
      fetchImpl,
      headSha: HEAD_SHA,
      input: "pr:5868",
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("当前这一跑无可用 GA 日志附件");
    expect(r.text).toContain(OLD_SHA.slice(0, 8));
    /* ISSUE #6189：认领目标是 PR 的预合并 sha，不是本地 HEAD —— 两者「同树不同 sha」。 */
    expect(r.text).toContain(`没有目标 sha ${MERGE_SHA.slice(0, 8)} 那一笔`);
    expect(r.text).toContain(`本地是 ${HEAD_SHA.slice(0, 8)}`);
    /* 不冒充：旧 sha 的正文一行都没念出来。 */
    expect(r.text).not.toContain("##[error]Process completed with exit code 1.");
    /* 也不拿 GitHub 链路去猜同一笔旧提交。 */
    expect(ghCalls).toBe(0);
  });

  it("sha 不匹配时按需搬运照常发起（有一笔旧 relay 不等于这一跑搬完了）", async () => {
    let triggered = false;
    const asset = "u/key/new.b64";
    const markerFor = (sha: string) =>
      `<!-- ${RELAY_MARKER} run=47113908167 sha=${sha} pr=5868 jobs=1 bytes=99 scope=all -->\n[f.b64](/-/files/${asset})`;
    const run = (_cmd: string, args: Array<string>) => {
      const key = args.join(" ");
      if (key.includes("start-build")) {
        triggered = true;
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: { sn: "cnb-test-1k90abc" } })}`,
        };
      }
      if (key.includes("get-build-logs")) {
        /* ISSUE #6660：认领/派发只认那条 `pull_request` build 的预合并 sha；
         * 去重那一读（`api_trigger_ga_logs`）照旧回空表。 */
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: key.includes("--event pull_request")
            ? `status: 200\n${JSON.stringify({ data: [{ event: "pull_request", number: 5868, sha: MERGE_SHA }] })}`
            : `status: 200\n${JSON.stringify({ data: [] })}`,
        };
      }
      if (key.includes("get-build-logs")) {
        /* ISSUE #6660：认领/派发的目标只认那条 `pull_request` build 的预合并 sha。 */
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: key.includes("--event pull_request")
            ? `status: 200\n${JSON.stringify({ data: [{ event: "pull_request", number: 5868, sha: MERGE_SHA }] })}`
            : `status: 200\n${JSON.stringify({ data: [] })}`,
        };
      }
      if (key.includes("get-pull")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: { head: { sha: MERGE_SHA }, number: 5868 } })}`,
        };
      }
      if (key.includes("list-comments")) {
        const sha = triggered ? MERGE_SHA : OLD_SHA;
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: [{ body: markerFor(sha), id: "1" }] })}`,
        };
      }
      if (key.includes("get-files")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: relayB64(RELAY_LOG) })}`,
        };
      }
      return { error: null, status: 0, stderr: "", stdout: "{}" };
    };
    const r = await runOnce({
      cnbIo: { run, slug: "moon-read/comfy-app-t3" },
      env: {},
      headSha: HEAD_SHA,
      input: "pr:5868",
      onDemand: { intervalMs: 1, maxMs: 10_000, sleep: () => Promise.resolve() },
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("不拿旧 sha 的日志冒充当前失败");
    expect(r.text).toContain("按需触发已派发");
    expect(r.text).toContain(`与目标 sha ${MERGE_SHA.slice(0, 8)} 一致`);
    expect(r.text).toContain("##[error]Process completed with exit code 1.");
  });

  it("pr: 形态命中预合并 sha：身份读数念出「属于哪一笔、是否一致」", async () => {
    const r = await runOnce({
      cnbIo: staleOnlyCnbIo(MERGE_SHA),
      env: {},
      headSha: HEAD_SHA,
      input: "pr:5868",
    });
    expect(r.code).toBe(CODE.GREEN);
    // oxfmt-ignore
    expect(r.text).toContain(`CNB 侧 relay 身份：run 47113908167 · marker sha=${MERGE_SHA.slice(0, 8)} · head_sha=n/a`);
    expect(r.text).toContain(`与目标 sha ${MERGE_SHA.slice(0, 8)} 一致（按 marker sha）`);
    expect(r.text).toContain("##[error]Process completed with exit code 1.");
  });
  it("平台也取不到预合并 sha 时如实念出来（读到的是最新一条 relay，未必属于这一跑）", async () => {
    /* 三跳都取不到：没有显式 sha、`get-pull` 没有 `head.sha`、也没有那条 build。 */
    const noShaCnb = staleOnlyCnbIo();
    const inner = noShaCnb.run;
    noShaCnb.run = (_cmd: string, args: Array<string>) => {
      const key = args.join(" ");
      if (key.includes("get-pull") || key.includes("get-build-logs")) {
        return { error: null, status: 0, stderr: "", stdout: "{}" };
      }
      return inner(_cmd, args);
    };
    const r = await runOnce({ cnbIo: noShaCnb, env: {}, input: "pr:5868" });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("本次没有 sha 判据");
  });

  /* ISSUE #6189 现场：`get-pull` 在本机读回的 `data.head.sha` 不是预合并 sha（平台把
   * 源分支头与它分开存），而 GA 侧 marker 里写的是预合并 sha ⇒ 第一笔判红 relay 恒判成
   * sha-mismatch。第二跳改取那条 `pull_request` build 绑的 sha（预合并 build 恒绑在
   * 预合并 sha 上），认领就命中了。 */
  it("`data.head.sha` 读不到预合并 sha ⇒ 退到那条 pull_request build 的 sha 去认领", async () => {
    const asset = "u/key/red.b64";
    const marker = `<!-- ${RELAY_MARKER} run=47650795330 sha=${MERGE_SHA} pr=5868 jobs=4 bytes=99 -->\n[f.b64](/-/files/${asset})`;
    const calls: Array<string> = [];
    const run = (_cmd: string, args: Array<string>) => {
      const key = args.join(" ");
      calls.push(key);
      /* 第一跳：`data.head.sha` 读不到（PR 详情那一口在本机可能缺这一键），
       * 于是认领要退到第二跳 —— `pull_request` build 的 sha（#6189 现场）。 */
      if (key.includes("get-pull")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: { number: 5868 } })}`,
        };
      }
      if (key.includes("get-build-logs")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({
            /* 平台回话新在前：最新那一条才是这次的预合并 build。 */
            data: [
              { event: "pull_request", number: 5868, sha: MERGE_SHA },
              { event: "pull_request", number: 5868, sha: OLD_SHA },
            ],
          })}`,
        };
      }
      if (key.includes("list-comments")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: [{ body: marker, id: "1" }] })}`,
        };
      }
      if (key.includes("get-files")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: relayB64(RELAY_LOG) })}`,
        };
      }
      return { error: null, status: 0, stderr: "", stdout: "{}" };
    };
    const r = await runOnce({
      cnbIo: { run, slug: "moon-read/comfy-app-t3" },
      env: {},
      headSha: HEAD_SHA,
      input: "pr:5868",
    });
    expect(r.code).toBe(CODE.GREEN);
    /* 念出了认的是哪一枚（读者要知道「这条日志归到哪一笔」）。 */
    expect(r.text).toContain("认领 sha：那条 `pull_request` build 绑的预合并 sha");
    expect(r.text).toContain(MERGE_SHA.slice(0, 8));
    expect(r.text).toContain(`与目标 sha ${MERGE_SHA.slice(0, 8)} 一致`);
    expect(r.text).toContain("##[error]Process completed with exit code 1.");
  });

  it("按需派发带出去的就是认领用的那一枚（`GA_LOG_MERGE_SHA` = 预合并 sha）", async () => {
    let triggeredArgs: Array<string> = [];
    const asset = "u/key/new.b64";
    const markerFor = (sha: string) =>
      `<!-- ${RELAY_MARKER} run=47651071911 sha=${sha} pr=5868 jobs=4 bytes=99 scope=all -->\n[f.b64](/-/files/${asset})`;
    const run = (_cmd: string, args: Array<string>) => {
      const key = args.join(" ");
      if (key.includes("start-build")) {
        triggeredArgs = args;
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: { sn: "cnb-test-1k91abc" } })}`,
        };
      }
      if (key.includes("get-build-logs")) {
        /* ISSUE #6660：认领/派发的目标只认那条 `pull_request` build 的预合并 sha。 */
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: key.includes("--event pull_request")
            ? `status: 200\n${JSON.stringify({ data: [{ event: "pull_request", number: 5868, sha: MERGE_SHA }] })}`
            : `status: 200\n${JSON.stringify({ data: [] })}`,
        };
      }
      if (key.includes("get-pull")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: { head: { sha: MERGE_SHA }, number: 5868 } })}`,
        };
      }
      if (key.includes("list-comments")) {
        const sha = triggeredArgs.length > 0 ? MERGE_SHA : OLD_SHA;
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: [{ body: markerFor(sha), id: "1" }] })}`,
        };
      }
      if (key.includes("get-files")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          stdout: `status: 200\n${JSON.stringify({ data: relayB64(RELAY_LOG) })}`,
        };
      }
      return { error: null, status: 0, stderr: "", stdout: "{}" };
    };
    const r = await runOnce({
      cnbIo: { run, slug: "moon-read/comfy-app-t3" },
      env: {},
      headSha: HEAD_SHA,
      input: "pr:5868",
      onDemand: { intervalMs: 1, maxMs: 10_000, sleep: () => Promise.resolve() },
    });
    expect(r.code).toBe(CODE.GREEN);
    /* 认领与派发同源：派发那一跳带的就是预合并 sha，不是本地 HEAD。 */
    expect(triggeredArgs).toContain(`GA_LOG_MERGE_SHA=${MERGE_SHA}`);
    expect(triggeredArgs).not.toContain(`GA_LOG_MERGE_SHA=${HEAD_SHA}`);
    expect(r.text).toContain("站内回读命中");
    expect(r.text).toContain(`与目标 sha ${MERGE_SHA.slice(0, 8)} 一致`);
  });

  it("sha: 形态：CNB 站内没有这一笔 ⇒ 不编造，报「当前提交无可用 GA 日志」", async () => {
    const r = await runOnce({
      cnbIo: staleOnlyCnbIo(),
      env: { GITHUB_MIRROR_TOKEN: fakeValue },
      input: `sha:${HEAD_SHA}`,
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("当前提交无可用 GA 日志");
    expect(r.text).not.toContain("##[error]Process completed with exit code 1.");
  });

  it("sha: 形态：CNB 站内命中这一笔 ⇒ 零 api.github.com 就拿到正文与结论", async () => {
    let ghCalls = 0;
    const fetchImpl = ((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url).hostname === "api.github.com") {
        ghCalls += 1;
      }
      return Promise.resolve(textResponse("not found", 404));
    }) as typeof fetch;
    const r = await runOnce({
      cnbIo: staleOnlyCnbIo(HEAD_SHA),
      env: {},
      fetchImpl,
      input: `sha:${HEAD_SHA}`,
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain("结论：");
    expect(r.text).toContain("##[error]Process completed with exit code 1.");
    expect(ghCalls).toBe(0);
  });

  it("sha: 形态：CNB 缺席时按 head_sha 在 GA 侧逐字比出这一笔的 run", async () => {
    const seen: Array<string> = [];
    const fetchImpl = ((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      seen.push(url);
      if (url.includes("/actions/runs?event=repository_dispatch")) {
        return Promise.resolve(
          jsonResponse({
            workflow_runs: [
              { ...RED_RUN, id: 999, head_sha: OLD_SHA },
              { ...RED_RUN, id: RUN_ID, head_sha: HEAD_SHA },
            ],
          }),
        );
      }
      if (url.includes(`/actions/runs/${String(RUN_ID)}/jobs`)) {
        return Promise.resolve(jsonResponse(RED_JOBS));
      }
      if (url.includes("/actions/jobs/101/logs")) {
        return Promise.resolve(textResponse(FAILED_LOG));
      }
      return Promise.resolve(textResponse("not found", 404));
    }) as typeof fetch;
    const r = await runOnce({
      env: { GITHUB_MIRROR_TOKEN: fakeValue },
      fetchImpl,
      input: `sha:${HEAD_SHA}`,
    });
    expect(r.code).toBe(CODE.GREEN);
    expect(r.text).toContain(`GH 按 sha 命中 run #${String(RUN_ID)}`);
    expect(r.text).toContain("##[error]Process completed with exit code 1.");
    /* 另一笔 sha 的 run（999）一次都没被读过。 */
    expect(seen.some((u) => u.includes("/actions/runs/999"))).toBe(false);
  });
});

describe("⑧ --brief：轻量直取失败点，不打印窗口、不落全量盘", () => {
  it("run: 形态只列文件/行号/错误行，并给出完整日志出口", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-gh-logs-brief-"));
    madeDirs.push(dir);
    const lines: Array<string> = [];
    const code = await runGhLogs({
      brief: true,
      dir,
      env: { GITHUB_MIRROR_TOKEN: fakeValue },
      fetchImpl: fakeGhFetch({
        log: () =>
          textResponse(
            "##[error]scripts/ship/demo.mjs(12,4): error TS18048: 'hit' is possibly 'undefined'.\n" +
              "##[error]Process completed with exit code 1.",
          ),
      }),
      input: `run:${String(RUN_ID)}`,
      log: (l) => lines.push(l),
      repo: "org/repo",
    });
    expect(code).toBe(CODE.GREEN);
    const text = lines.join("\n");
    expect(text).toContain("失败点（1 条）");
    expect(text).toContain("scripts/ship/demo.mjs(12,4) → error TS18048");
    expect(text).toContain("完整日志");
    expect(text).not.toContain("失败窗口");
    expect(text).not.toContain("Process completed with exit code");
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("CNB relay 形态也走同一份摘要（pr: 站内读，零出站）", async () => {
    const cnbIo = {
      run: fakeCnbIo(
        "== run 4242 / job「heavy-gates」（failure）==\n" +
          "##[error]scripts/ship/demo.mjs(9,2): error TS18048: 'hit' is possibly 'undefined'.",
      ).run,
      slug: "moon-read/comfy-app-t3",
    };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-gh-logs-brief-"));
    madeDirs.push(dir);
    const lines: Array<string> = [];
    const code = await runGhLogs({
      brief: true,
      cnbIo,
      dir,
      env: {},
      input: "pr:3195",
      log: (l) => lines.push(l),
      repo: "org/repo",
    });
    expect(code).toBe(CODE.GREEN);
    const text = lines.join("\n");
    expect(text).toContain("失败点（1 条）");
    expect(text).toContain("scripts/ship/demo.mjs(9,2) → error TS18048");
    expect(text).not.toContain("失败窗口");
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("vitest 判红时 --brief 直接点出失败文件、行号与断言原因", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ship-gh-logs-brief-"));
    madeDirs.push(dir);
    const lines: Array<string> = [];
    const code = await runGhLogs({
      brief: true,
      dir,
      env: { GITHUB_MIRROR_TOKEN: fakeValue },
      fetchImpl: fakeGhFetch({
        log: () =>
          textResponse(
            "FAIL   node  tests/demo.test.ts > 某条用例\n" +
              "AssertionError: expected 1 to be 2\n" +
              "  ❯ tests/demo.test.ts:42:9\n" +
              "##[error]Process completed with exit code 1.",
          ),
      }),
      input: `run:${String(RUN_ID)}`,
      log: (l) => lines.push(l),
      repo: "org/repo",
    });
    expect(code).toBe(CODE.GREEN);
    const text = lines.join("\n");
    expect(text).toContain("失败点（1 条）");
    expect(text).toContain(
      "tests/demo.test.ts(42,9) → 某条用例 → AssertionError: expected 1 to be 2",
    );
    expect(text).not.toContain("Process completed with exit code");
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});
