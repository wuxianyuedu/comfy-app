// agent-film CLI `--json` 输出契约的离线单测：stdout 恒为单一 JSON 文档（成功 / 失败 / 用法错 / 各模式），
// 过程行只走 stderr；run.* 回 412 时区分「项目不存在」与「还没有生产数据」。
// 驱动方式同 driveFilmRun 的用例：给 main 注入假的 fetch 与内存流，不发真网络。
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { main } from "../scripts/platform/agent-film.mjs";
import { defaultBaseUrl } from "../scripts/platform/agent-film-lib.mjs";
import { isRecord } from "../src/lib/is-record";

/** 假 fetch 看到的一次请求（只记 main 真正发出去的那几样）。 */
type SentCall = { body: unknown; method: string; url: string };
type Responder = (call: SentCall) => Response | Promise<Response>;
type RunResult = { code: number; sent: Array<SentCall>; stderr: string; stdout: string };

const BASE = defaultBaseUrl();
const NO_PRODUCTION = "该项目还没有生产数据（先在工坊产出内容再启动）";

const jsonBody = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
/** tRPC 的 superjson 成功信封。 */
const envelope = (json: unknown) => ({ result: { data: { json } } });
/** tRPC 非 2xx 时的错误信封（message 在 error.json 里）。 */
const trpcError = (status: number, message: string): Response =>
  jsonBody(status, { error: { json: { message } } });

async function runCli(argv: Array<string>, respond: Responder): Promise<RunResult> {
  let stdout = "";
  let stderr = "";
  const sent: Array<SentCall> = [];
  const fetchFake = async (url: string, init: RequestInit): Promise<Response> => {
    /* 发起前预检是独立只读调用；这组用例验证的是其余 tRPC 输出契约。 */
    if (url.endsWith("/api/schema")) {
      return jsonBody(200, { phase: "ready" });
    }
    const call: SentCall = {
      url,
      method: init.method ?? "GET",
      body: typeof init.body === "string" ? JSON.parse(init.body) : null,
    };
    sent.push(call);
    return respond(call);
  };
  const code = await main(argv, {
    fetch: fetchFake,
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { code, stdout, stderr, sent };
}

/** stdout 必须恰好是一份 JSON 文档：JSON.parse 本身就拒绝「一个值之后还有非空白字符」。 */
function oneJson(stdout: string): Record<string, unknown> {
  expect(stdout.startsWith("{")).toBe(true);
  const parsed: unknown = JSON.parse(stdout);
  if (!isRecord(parsed)) {
    throw new Error("stdout 不是一份 JSON 对象");
  }
  return parsed;
}

/** 按 URL 末段路由的应答器：`run.start` / `run.status` / … 各给一份回包。 */
function route(routes: Record<string, () => Response>): Responder {
  return (call) => {
    const name = call.url.split("/api/trpc/")[1]?.split("?")[0] ?? "";
    const handler = routes[name];
    if (handler === undefined) {
      throw new Error(`用例没给这条调用准备回包：${call.url}`);
    }
    return handler();
  };
}

describe("--list-projects --json", () => {
  it("成功：stdout 恰为 {ok:true, projects:[{id,name,updatedAt}]}，不发别的输出", async () => {
    const rows = [
      { id: "proj_a", name: "甲", updatedAt: "2026-01-02T03:04:05.000Z" },
      { id: "proj_b", name: "乙", updatedAt: 1_767_225_600_000 },
    ];
    const run = await runCli(["--list-projects", "--json"], () => jsonBody(200, envelope(rows)));
    expect(run.code).toBe(0);
    expect(oneJson(run.stdout)).toEqual({ ok: true, projects: rows });
    expect(run.stderr).toBe("");
    expect(run.sent.map((call) => call.url)).toEqual([`${BASE}/api/trpc/project.list`]);
  });

  it("应用没起：退 1，stdout 是失败信封 error.code=APP_UNREACHABLE", async () => {
    const run = await runCli(["--list-projects", "--json"], () => {
      throw new TypeError("fetch failed");
    });
    expect(run.code).toBe(1);
    const doc = oneJson(run.stdout);
    expect(doc["ok"]).toBe(false);
    expect(doc["outcome"]).toBe("failed");
    expect(isRecord(doc["error"]) && doc["error"]["code"]).toBe("APP_UNREACHABLE");
    expect(isRecord(doc["error"]) && String(doc["error"]["message"])).toContain("应用未在");
    expect(run.stderr).toBe("");
  });

  it("应用回 500：error.code=HTTP_500", async () => {
    const run = await runCli(["--list-projects", "--json"], () => trpcError(500, "数据库炸了"));
    expect(run.code).toBe(1);
    expect(oneJson(run.stdout)).toMatchObject({
      ok: false,
      outcome: "failed",
      error: { code: "HTTP_500", message: "HTTP 500: 数据库炸了" },
    });
  });

  it("人读模式照旧输出「id  名称  日期」文本行", async () => {
    const run = await runCli(["--list-projects"], () =>
      jsonBody(
        200,
        envelope([{ id: "proj_a", name: "甲", updatedAt: "2026-01-02T03:04:05.000Z" }]),
      ),
    );
    expect(run.code).toBe(0);
    expect(run.stdout).toBe("proj_a  甲  2026-01-02\n");
    expect(run.stderr).toBe("");
  });
});

describe("用法错误的 --json", () => {
  it("退 2：{ok:false, outcome:usage, error.code:USAGE, errors:[…]}；不发请求、不往 stderr 倒 HELP", async () => {
    const run = await runCli(
      ["--project", "p", "--idea", "x", "--approval", "shto", "--json"],
      () => jsonBody(200, "{}"),
    );
    expect(run.code).toBe(2);
    expect(run.sent).toEqual([]);
    expect(run.stderr).toBe("");
    const doc = oneJson(run.stdout);
    expect(doc["ok"]).toBe(false);
    expect(doc["outcome"]).toBe("usage");
    expect(isRecord(doc["error"]) && doc["error"]["code"]).toBe("USAGE");
    expect(doc["errors"]).toEqual([expect.stringContaining("auto|stage|shot")]);
  });

  it("文件读不到：error.code=FILE_UNREADABLE，同样退 2", async () => {
    const missing = path.join(tmpdir(), `agent-film-不存在的剧本-${process.pid}.md`);
    const run = await runCli(["--project", "p", "--script-file", missing, "--json"], () =>
      jsonBody(200, "{}"),
    );
    expect(run.code).toBe(2);
    const doc = oneJson(run.stdout);
    expect(doc["outcome"]).toBe("usage");
    expect(isRecord(doc["error"]) && doc["error"]["code"]).toBe("FILE_UNREADABLE");
    expect(doc["errors"]).toEqual([expect.stringContaining("读不到剧本文件")]);
  });
});

describe("--status --json", () => {
  const snapshot = { run: { status: "done", source: "cli" }, action: { kind: "done" } };

  it("成功：快照字段平铺在顶层，带 ok:true 与 outcome；退码 0", async () => {
    const run = await runCli(["--project", "proj_1", "--status", "--json"], () =>
      jsonBody(200, envelope(snapshot)),
    );
    expect(run.code).toBe(0);
    expect(oneJson(run.stdout)).toEqual({ ...snapshot, ok: true, outcome: "done" });
    expect(run.stderr).toBe("");
    expect(run.sent.map((call) => call.method)).toEqual(["GET"]);
  });

  it("回 412 且项目不在列表 → PROJECT_NOT_FOUND，并补查了一次 project.list", async () => {
    const run = await runCli(["--project", "proj_ghost", "--status", "--json"], (call) =>
      call.url.includes("project.list")
        ? jsonBody(200, envelope([{ id: "proj_other", name: "别的项目", updatedAt: null }]))
        : trpcError(412, NO_PRODUCTION),
    );
    expect(run.code).toBe(1);
    expect(oneJson(run.stdout)).toEqual({
      ok: false,
      outcome: "failed",
      error: {
        code: "PROJECT_NOT_FOUND",
        message: "项目不存在：proj_ghost（不在项目列表里，用 --list-projects 核对 id）",
      },
    });
    expect(run.sent.map((call) => call.url)).toEqual([
      `${BASE}/api/trpc/run.status?input=${encodeURIComponent(JSON.stringify({ json: { projectId: "proj_ghost" } }))}`,
      `${BASE}/api/trpc/project.list`,
    ]);
  });
});

describe("发起 / 观察 --json", () => {
  const step1 = { ts: 1, ok: true, kind: "generate_script", detail: "已生成剧本（7 字）" };
  const runningSnapshot = {
    run: { status: "running", log: [step1] },
    action: { kind: "plan_storyboard" },
  };
  const doneSnapshot = { run: { status: "done", log: [step1] }, action: { kind: "done" } };
  const running = envelope(runningSnapshot);
  const done = envelope(doneSnapshot);

  it("进度行与运行日志只走 stderr；stdout 只有最终那一份文档", async () => {
    let polls = 0;
    const run = await runCli(
      ["--project", "proj_1", "--idea", "x", "--json", "--poll", "1"],
      (call) => {
        if (call.url.includes("run.start")) {
          return jsonBody(200, running);
        }
        polls += 1;
        return jsonBody(200, done);
      },
    );
    expect(run.code).toBe(0);
    expect(polls).toBeGreaterThanOrEqual(1);
    expect(oneJson(run.stdout)).toEqual({ ...doneSnapshot, ok: true, outcome: "done" });
    /* 快照本身带 run.log（detail 里也有「已生成剧本」），所以盯的是「过程行的形状」：
     * 进度行 `status=…` 与日志行 `  ✓ [kind] detail` 在 stdout 上一次都不许出现。 */
    expect(run.stdout).not.toContain("status=running");
    expect(run.stdout).not.toContain("✓ [generate_script]");
    expect(run.stderr).toContain("status=running");
    expect(run.stderr).toContain("  ✓ [generate_script] 已生成剧本（7 字）");
  });

  it("停在审批停点：outcome=awaiting_approval、退码 10，stdout 不混入下一步提示", async () => {
    const awaiting = envelope({
      run: { status: "awaiting_approval" },
      action: { kind: "await_approval" },
    });
    const run = await runCli(
      ["--project", "proj_1", "--idea", "x", "--json", "--poll", "1"],
      (call) => (call.url.includes("run.start") ? jsonBody(200, running) : jsonBody(200, awaiting)),
    );
    expect(run.code).toBe(10);
    const doc = oneJson(run.stdout);
    expect(doc["ok"]).toBe(true);
    expect(doc["outcome"]).toBe("awaiting_approval");
    expect(run.stdout).not.toContain("--approve");
  });

  it("--auto-approve 的「停点自动批准」提示走 stderr", async () => {
    const awaiting = envelope({
      run: { status: "awaiting_approval" },
      action: { kind: "await_approval" },
    });
    const run = await runCli(
      ["--project", "proj_1", "--idea", "x", "--json", "--poll", "1", "--auto-approve"],
      route({
        "run.start": () => jsonBody(200, running),
        "run.status": () => jsonBody(200, awaiting),
        "run.approve": () => jsonBody(200, done),
      }),
    );
    expect(run.code).toBe(0);
    expect(oneJson(run.stdout)).toMatchObject({ ok: true, outcome: "done" });
    expect(run.stderr).toContain("停点自动批准");
    expect(run.sent.map((call) => call.url)).toContain(`${BASE}/api/trpc/run.approve`);
  });

  it("--new：建出的项目 / 会话 id 进最终文档，过渡语改走 stderr", async () => {
    const created = { sessionId: "sess_9", projectId: "proj_new" };
    const run = await runCli(["--new", "一只猫的冒险", "--json", "--poll", "1"], (call) =>
      call.url.endsWith("/api/mcp")
        ? jsonBody(200, { result: { content: [{ type: "text", text: JSON.stringify(created) }] } })
        : jsonBody(200, done),
    );
    expect(run.code).toBe(0);
    const doc = oneJson(run.stdout);
    expect(doc["createdProjectId"]).toBe("proj_new");
    expect(doc["sessionId"]).toBe("sess_9");
    expect(doc["ok"]).toBe(true);
    expect(doc["outcome"]).toBe("done");
    expect(run.stdout).not.toContain("已建项目");
    expect(run.stderr).toContain("已建项目 proj_new（会话 sess_9），开始成片：");
    const start = run.sent.find((call) => call.url.includes("run.start"));
    expect(start?.body).toMatchObject({ json: { projectId: "proj_new" } });
  });

  it("run.start 回 412 且项目不在列表 → PROJECT_NOT_FOUND（补查一次 project.list）", async () => {
    const run = await runCli(
      ["--project", "proj_does_not_exist", "--idea", "测试", "--json"],
      (call) =>
        call.url.includes("project.list")
          ? jsonBody(200, envelope([{ id: "proj_1", name: "真项目", updatedAt: null }]))
          : trpcError(412, NO_PRODUCTION),
    );
    expect(run.code).toBe(1);
    const doc = oneJson(run.stdout);
    expect(doc).toMatchObject({
      ok: false,
      outcome: "failed",
      error: { code: "PROJECT_NOT_FOUND" },
    });
    const error = isRecord(doc["error"]) ? doc["error"] : {};
    expect(error["message"]).toEqual(expect.stringContaining("项目不存在：proj_does_not_exist"));
    expect(run.sent.map((call) => call.url.split("/api/trpc/")[1]?.split("?")[0])).toEqual([
      "run.start",
      "project.list",
    ]);
  });

  it("run.start 回 412 且项目在列表 → NO_PRODUCTION，保留服务端那句", async () => {
    const run = await runCli(["--project", "proj_1", "--idea", "测试", "--json"], (call) =>
      call.url.includes("project.list")
        ? jsonBody(200, envelope([{ id: "proj_1", name: "真项目", updatedAt: null }]))
        : trpcError(412, NO_PRODUCTION),
    );
    expect(run.code).toBe(1);
    expect(oneJson(run.stdout)).toEqual({
      ok: false,
      outcome: "failed",
      error: { code: "NO_PRODUCTION", message: `HTTP 412: ${NO_PRODUCTION}` },
    });
  });

  it("控制动词回 412 同样细分", async () => {
    const run = await runCli(["--project", "proj_ghost", "--pause", "--json"], (call) =>
      call.url.includes("project.list")
        ? jsonBody(200, envelope([]))
        : trpcError(412, NO_PRODUCTION),
    );
    expect(run.code).toBe(1);
    expect(oneJson(run.stdout)).toMatchObject({
      error: { code: "PROJECT_NOT_FOUND" },
    });
  });

  it("补查项目列表自己也失败 → 保留 HTTP_412 并带上补查失败的原因", async () => {
    const run = await runCli(["--project", "proj_ghost", "--idea", "测试", "--json"], (call) =>
      call.url.includes("project.list")
        ? trpcError(500, "列表也挂了")
        : trpcError(412, NO_PRODUCTION),
    );
    expect(run.code).toBe(1);
    const doc = oneJson(run.stdout);
    expect(doc).toMatchObject({ error: { code: "HTTP_412" } });
    const error = isRecord(doc["error"]) ? doc["error"] : {};
    expect(error["message"]).toEqual(expect.stringContaining("补查失败：HTTP 500: 列表也挂了"));
  });

  it("评审动作回 412 不补查：它不是 run.* 调用", async () => {
    const run = await runCli(["--review-script", "--session", "s1", "--json"], () =>
      trpcError(412, "缺前置条件"),
    );
    expect(run.code).toBe(1);
    expect(oneJson(run.stdout)).toMatchObject({ error: { code: "HTTP_412" } });
    expect(run.sent).toHaveLength(1);
  });

  it("连不上应用 → APP_UNREACHABLE、退 1", async () => {
    const run = await runCli(["--project", "proj_1", "--idea", "x", "--json"], () => {
      throw new TypeError("fetch failed");
    });
    expect(run.code).toBe(1);
    expect(oneJson(run.stdout)).toMatchObject({
      ok: false,
      outcome: "failed",
      error: { code: "APP_UNREACHABLE" },
    });
  });
});

describe("人读模式的 412 归因（不加 --json）", () => {
  it("项目不存在：念「项目不存在」而不是「还没有生产数据」", async () => {
    const run = await runCli(["--project", "proj_ghost", "--idea", "测试"], (call) =>
      call.url.includes("project.list")
        ? jsonBody(200, envelope([]))
        : trpcError(412, NO_PRODUCTION),
    );
    expect(run.code).toBe(1);
    expect(run.stderr).toContain(
      "项目不存在：proj_ghost（不在项目列表里，用 --list-projects 核对 id）",
    );
    expect(run.stderr).not.toContain("还没有生产数据");
    expect(run.stdout).toBe("");
  });

  it("项目在列表：保留服务端那句「还没有生产数据」", async () => {
    const run = await runCli(["--project", "proj_1", "--idea", "测试"], (call) =>
      call.url.includes("project.list")
        ? jsonBody(200, envelope([{ id: "proj_1", name: "真项目", updatedAt: null }]))
        : trpcError(412, NO_PRODUCTION),
    );
    expect(run.code).toBe(1);
    expect(run.stderr).toContain(NO_PRODUCTION);
    expect(run.stderr).not.toContain("项目不存在");
  });
});

describe("评审动作的输出", () => {
  const revisions = envelope({ revisions: [{ id: "rev_1", markdown: "# 剧本" }] });

  it("--json：{ok:true, result} 一份文档", async () => {
    const run = await runCli(["--script-revisions", "--session", "s1", "--json"], () =>
      jsonBody(200, revisions),
    );
    expect(run.code).toBe(0);
    expect(oneJson(run.stdout)).toEqual({
      ok: true,
      result: { revisions: [{ id: "rev_1", markdown: "# 剧本" }] },
    });
    expect(run.stderr).toBe("");
  });

  it("不加 --json：仍是 result 本身一份 JSON 文档", async () => {
    const run = await runCli(["--script-revisions", "--session", "s1"], () =>
      jsonBody(200, revisions),
    );
    expect(run.code).toBe(0);
    const parsed: unknown = JSON.parse(run.stdout);
    expect(parsed).toEqual({ revisions: [{ id: "rev_1", markdown: "# 剧本" }] });
  });

  it("评审失败：退 1，失败信封带 HTTP 状态码", async () => {
    const run = await runCli(["--review-script", "--session", "s1", "--json"], () =>
      trpcError(404, "会话不存在"),
    );
    expect(run.code).toBe(1);
    expect(oneJson(run.stdout)).toMatchObject({
      ok: false,
      outcome: "failed",
      error: { code: "HTTP_404", message: "HTTP 404: 会话不存在" },
    });
  });
});

describe("--delete-project 输出", () => {
  const mcpEnvelope = (value: unknown) => ({
    result: { content: [{ type: "text", text: JSON.stringify(value) }] },
  });

  it("--json 成功：stdout 恰为单一带 ok / outcome 的文档，调用 workshop_delete_project", async () => {
    const run = await runCli(["--delete-project", "proj_del", "--json"], () =>
      jsonBody(200, mcpEnvelope({ deleted: true, projectId: "proj_del" })),
    );
    expect(run.code).toBe(0);
    expect(oneJson(run.stdout)).toEqual({
      ok: true,
      outcome: "done",
      deleted: true,
      projectId: "proj_del",
    });
    expect(run.stderr).toBe("");
    expect(run.sent).toHaveLength(1);
    expect(run.sent[0]?.method).toBe("POST");
    expect(run.sent[0]?.url).toBe(`${BASE}/api/mcp`);
    const body = run.sent[0]?.body;
    expect(isRecord(body) && isRecord(body["params"]) && body["params"]["name"]).toBe(
      "workshop_delete_project",
    );
  });

  it("--json 未删除：退 1、DELETE_FAILED 失败信封，stderr 不重复", async () => {
    const run = await runCli(["--delete-project", "proj_del", "--json"], () =>
      jsonBody(200, mcpEnvelope({ deleted: false, projectId: "proj_del" })),
    );
    expect(run.code).toBe(1);
    expect(oneJson(run.stdout)).toEqual({
      ok: false,
      outcome: "failed",
      error: { code: "DELETE_FAILED", message: "项目不存在或未删除：proj_del" },
    });
    expect(run.stderr).toBe("");
  });

  it("人读模式：成功打印已删除项目，不产生 JSON", async () => {
    const run = await runCli(["--delete-project", "proj_del"], () =>
      jsonBody(200, mcpEnvelope({ deleted: true, projectId: "proj_del" })),
    );
    expect(run.code).toBe(0);
    expect(run.stdout).toBe("已删除项目 proj_del\n");
    expect(run.stderr).toBe("");
  });
});

describe("--help 与 --json", () => {
  it("--json --help：{ok:true, help} 一份文档", async () => {
    const run = await runCli(["--json", "--help"], () => jsonBody(200, "{}"));
    expect(run.code).toBe(0);
    const doc = oneJson(run.stdout);
    expect(doc["ok"]).toBe(true);
    expect(String(doc["help"])).toContain("用法:");
    expect(run.sent).toEqual([]);
  });
});
