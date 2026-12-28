// agent-film CLI 的离线单测：纯逻辑 + 轮询状态机（注入假 request，不发真网络）。
// 被测模块是 @ts-nocheck 的 .mjs，但经 JSDoc 仍带类型，故测试里对 any 参数做窄标注。
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { resolveAppPort, resolveRepoRoot } from "../scripts/app-port.mjs";
import { isRecord } from "../src/lib/is-record";
import { stripComments } from "./helpers/strip-comments";
import { driveFilmRun } from "../scripts/platform/agent-film.mjs";
import {
  buildControlCall,
  buildStartCall,
  buildStatusCall,
  CONTROL_VERBS,
  controlVerbOf,
  defaultBaseUrl,
  describeConnectionFailure,
  EXIT_CODES,
  formatStep,
  formatStatus,
  nextCommandHint,
  parseArgs,
  parseSuperjsonEnvelope,
  resolveOutcome,
  validateArgs,
} from "../scripts/platform/agent-film-lib.mjs";
import {
  buildCreateSessionCall,
  buildDeleteProjectCall,
  buildListProjectsCall,
  formatProjectList,
  parseCreateSessionResult,
  parseDeleteProjectResult,
} from "../scripts/platform/agent-film-project.mjs";

const noopSleep = () => Promise.resolve(undefined);

/** mock.calls 的元素对 TS 是 any：统一经 isRecord 窄化取 url，不让 any 传播。 */
const callUrl = (call: unknown): string => (isRecord(call) ? String(call.url) : "");

describe("parseArgs", () => {
  it("默认值：approval=auto、url 来自 resolveAppPort（不再写死 3000）、dry-run=false", () => {
    const o = parseArgs([]);
    expect(o.approval).toBe("auto");
    expect(o.url).toBe(defaultBaseUrl());
    expect(new URL(o.url).port).toBe(String(resolveAppPort(resolveRepoRoot())));
    expect(o.dryRun).toBe(false);
  });
  it("--url 显式覆盖默认解析值", () => {
    expect(parseArgs(["--url", "http://127.0.0.1:3999"]).url).toBe("http://127.0.0.1:3999");
  });
  it("非法 approval 回落 auto；正常值透传", () => {
    expect(parseArgs(["--approval", "乱"]).approval).toBe("auto");
    expect(parseArgs(["--approval", "stage"]).approval).toBe("stage");
  });
  it("flags 解析", () => {
    const o = parseArgs(["--project", "p", "--idea", "i", "--dry-run", "--json"]);
    expect(o.project).toBe("p");
    expect(o.idea).toBe("i");
    expect(o.dryRun).toBe(true);
    expect(o.json).toBe(true);
  });
  it("--status 模式只查询不要求 idea", () => {
    const o = parseArgs(["--project", "p", "--status"]);
    expect(o.status).toBe(true);
    expect(o.project).toBe("p");
  });
});

describe("validateArgs", () => {
  it("缺 project/idea → 两条错误；齐全 → 空", () => {
    expect(validateArgs({ ...parseArgs([]), project: "", idea: "" })).toHaveLength(2);
    expect(validateArgs({ ...parseArgs([]), project: "p", idea: "i" })).toEqual([]);
  });
  it("status 模式只要求 project", () => {
    expect(validateArgs({ ...parseArgs(["--status"]), project: "p", idea: "" })).toEqual([]);
  });
  it("控制动词只要求 project；与 --idea / --status 互斥；四动词互斥", () => {
    expect(validateArgs({ ...parseArgs(["--pause"]), project: "p", idea: "" })).toEqual([]);
    expect(
      validateArgs({ ...parseArgs(["--approve", "--idea", "i"]), project: "p", idea: "i" }),
    ).toHaveLength(1);
    expect(
      validateArgs({ ...parseArgs(["--cancel", "--status"]), project: "p", idea: "" }),
    ).toHaveLength(1);
    expect(
      validateArgs({ ...parseArgs(["--pause", "--resume"]), project: "p", idea: "" }),
    ).toHaveLength(1);
  });
});

describe("build*Call（superjson 编码）", () => {
  it("start body = {json:{...}}，仅在有工作流时带对应键", () => {
    const onlyBase = buildStartCall(parseArgs(["--project", "proj_1", "--idea", "x"]));
    expect(onlyBase.method).toBe("POST");
    expect(onlyBase.url).toBe(`${defaultBaseUrl()}/api/trpc/run.start`);
    expect(onlyBase.body).toEqual({
      json: { projectId: "proj_1", goal: "x", approvalMode: "auto", source: "cli" },
    });
    const withWf = buildStartCall(
      parseArgs([
        "--project",
        "proj_1",
        "--idea",
        "x",
        "--image-workflow",
        "img",
        "--video-workflow",
        "vid",
      ]),
    );
    expect(withWf.body!.json).toMatchObject({
      imageWorkflowId: "img",
      videoWorkflowId: "vid",
    });
  });
  it("status 走 GET，input 为 encodeURIComponent({json:{projectId}})", () => {
    const c = buildStatusCall(parseArgs(["--project", "proj_9"]));
    expect(c.method).toBe("GET");
    expect(c.url).toContain("/api/trpc/run.status?input=");
    expect(decodeURIComponent(c.url.split("input=")[1]!)).toBe(
      JSON.stringify({ json: { projectId: "proj_9" } }),
    );
  });
  it.for(CONTROL_VERBS)("控制动词 %s → POST run.<动词>，body 只带 projectId", (verb) => {
    const c = buildControlCall(verb, parseArgs(["--project", "proj_5", `--${verb}`]));
    expect(c.method).toBe("POST");
    expect(c.url).toBe(`${defaultBaseUrl()}/api/trpc/run.${verb}`);
    expect(c.body).toEqual({ json: { projectId: "proj_5" } });
  });
});

describe("controlVerbOf / 退码表 / 下一步命令提示", () => {
  it("controlVerbOf：单动词命中、多动词=null、无动词=null", () => {
    expect(controlVerbOf(parseArgs(["--pause"]))).toBe("pause");
    expect(controlVerbOf(parseArgs(["--resume", "--cancel"]))).toBe(null);
    expect(controlVerbOf(parseArgs([]))).toBe(null);
  });
  it("退码表：done=0 failed=1 awaiting_approval=10 paused=11 cancelled=12 timeout=3", () => {
    expect(resolveOutcome({ run: { status: "done" } }, false)).toEqual({
      code: 0,
      outcome: "done",
    });
    expect(resolveOutcome({ run: { status: "failed" } }, false)).toEqual({
      code: 1,
      outcome: "failed",
    });
    expect(resolveOutcome({ run: { status: "awaiting_approval" } }, false)).toEqual({
      code: 10,
      outcome: "awaiting_approval",
    });
    expect(resolveOutcome({ run: { status: "paused" } }, false)).toEqual({
      code: 11,
      outcome: "paused",
    });
    expect(resolveOutcome({ run: { status: "cancelled" } }, false)).toEqual({
      code: 12,
      outcome: "cancelled",
    });
    expect(resolveOutcome({ run: { status: "running" } }, true)).toEqual({
      code: 3,
      outcome: "timeout",
    });
    expect(resolveOutcome({}, false)).toEqual({ code: 1, outcome: "unknown" });
    expect(EXIT_CODES.done).toBe(0);
  });
  it("停点给下一步命令；非停点返回 null", () => {
    expect(nextCommandHint({ run: { status: "awaiting_approval" } }, "proj_1")).toContain(
      "pnpm agent:film --project proj_1 --approve",
    );
    expect(nextCommandHint({ run: { status: "paused" } }, "proj_1")).toContain(
      "pnpm agent:film --project proj_1 --resume",
    );
    expect(nextCommandHint({ run: { status: "done" } }, "proj_1")).toBe(null);
    expect(nextCommandHint(null, "proj_1")).toBe(null);
  });
  it("引擎已有动作全部念得出名字（不再落 default「空闲」）", () => {
    const cases = [
      ["revise_script", "改剧本"],
      ["review_script", "评审剧本"],
      ["redo_character", "重出角色卡"],
      ["render_character_refs", "定妆参考"],
      ["render_character_three_views", "三视图"],
      ["review_shots", "评审镜头"],
      ["render_videos", "生视频"],
    ] as const;
    for (const [kind, expectText] of cases) {
      expect(formatStep({ run: { status: "running" }, action: { kind } })).toContain(expectText);
    }
  });
});

describe("parseSuperjsonEnvelope / formatStep", () => {
  it("解 .result.data.json；无信封原样返回", () => {
    expect(parseSuperjsonEnvelope({ result: { data: { json: { a: 1 } } } })).toEqual({ a: 1 });
    expect(parseSuperjsonEnvelope({ run: { status: "idle" } })).toEqual({
      run: { status: "idle" },
    });
  });
  it("render_images 步显示镜头数", () => {
    expect(
      formatStep({
        run: { status: "running" },
        action: { kind: "render_images", shotIds: ["a", "b"] },
      }),
    ).toContain("逐镜生图(2)");
  });

  it("formatStatus 显示 source/currentStep/liveActivity", () => {
    expect(
      formatStatus({
        run: {
          status: "running",
          source: "cli",
          currentStep: { kind: "render_images", label: "逐镜生图", detail: "第 1/3 镜" },
        },
        action: { kind: "render_images", shotIds: ["a"] },
      }),
    ).toContain("source=cli");
    expect(
      formatStatus({
        run: {
          status: "idle",
          source: "mcp",
          liveActivity: {
            source: "mcp",
            currentStep: { kind: "generate_script", label: "正在生成剧本" },
          },
        },
        action: { kind: "idle" },
      }),
    ).toContain("[MCP] 正在生成剧本");
  });
});

describe("driveFilmRun（假 request 驱动轮询状态机）", () => {
  const snap = (status: string, action: unknown = { kind: "idle" }) => ({
    run: { status },
    action,
  });
  const envelope = (s: unknown) => ({ result: { data: { json: s } } });
  const opts = (over: Record<string, unknown>) => ({ ...parseArgs([]), ...over });

  it("start=running → 轮询到 done 停", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(envelope(snap("running", { kind: "generate_script" })))
      .mockResolvedValue(envelope(snap("done", { kind: "done" })));
    const { snapshot, timedOut, polls } = await driveFilmRun(
      opts({ project: "p", idea: "i", pollMs: 1, timeoutMs: 1000 }),
      { request, doSleep: noopSleep },
    );
    expect(snapshot?.run?.status).toBe("done");
    expect(timedOut).toBe(false);
    expect(polls).toBeGreaterThanOrEqual(1);
  });

  it("start 直接落 failed → 不轮询", async () => {
    const request = vi.fn().mockResolvedValue(envelope(snap("failed")));
    const { snapshot, polls } = await driveFilmRun(
      opts({ project: "p", idea: "i", pollMs: 1, timeoutMs: 1000 }),
      { request, doSleep: noopSleep },
    );
    expect(snapshot?.run?.status).toBe("failed");
    expect(polls).toBe(0);
  });

  it("一直 running 且超时 → timedOut", async () => {
    const request = vi
      .fn()
      .mockResolvedValue(envelope(snap("running", { kind: "generate_script" })));
    const { timedOut } = await driveFilmRun(
      opts({ project: "p", idea: "i", pollMs: 1, timeoutMs: 0 }),
      { request, doSleep: noopSleep },
    );
    expect(timedOut).toBe(true);
    expect(request.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it("轮询到 awaiting_approval → 停下返回（默认不自动批准）", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(envelope(snap("running", { kind: "plan_storyboard" })))
      .mockResolvedValue(envelope(snap("awaiting_approval", { kind: "await_approval" })));
    const { snapshot } = await driveFilmRun(
      opts({ project: "p", idea: "i", pollMs: 1, timeoutMs: 1000 }),
      { request, doSleep: noopSleep },
    );
    expect(snapshot?.run?.status).toBe("awaiting_approval");
    expect(
      request.mock.calls.some(([c]) => isRecord(c) && String(c.url).includes("run.approve")),
    ).toBe(false);
  });

  it("--auto-approve：停点自动发 approve 并继续观察到 done", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(envelope(snap("running", { kind: "plan_storyboard" })))
      .mockResolvedValueOnce(envelope(snap("awaiting_approval", { kind: "await_approval" })))
      .mockResolvedValueOnce(envelope(snap("running", { kind: "render_images" })))
      .mockResolvedValue(envelope(snap("done", { kind: "done" })));
    const lines: Array<string> = [];
    const { snapshot, timedOut } = await driveFilmRun(
      opts({ project: "p", idea: "i", pollMs: 1, timeoutMs: 10_000, autoApprove: true }),
      { request, doSleep: noopSleep, log: (s: string) => lines.push(s) },
    );
    expect(snapshot?.run?.status).toBe("done");
    expect(timedOut).toBe(false);
    expect(
      request.mock.calls.some(([c]) => isRecord(c) && String(c.url).includes("run.approve")),
    ).toBe(true);
    expect(lines.some((l) => l.includes("自动批准"))).toBe(true);
  });

  it.for(["approve", "resume"] as const)(
    "%s 动词：先发控制调用，再观察到下一个终态",
    async (verb) => {
      const request = vi
        .fn()
        .mockResolvedValueOnce(envelope(snap("running", { kind: "idle" })))
        .mockResolvedValue(envelope(snap("done", { kind: "done" })));
      const { snapshot, polls } = await driveFilmRun(
        opts({ project: "p", pollMs: 1, timeoutMs: 1000, [verb]: true }),
        { request, doSleep: noopSleep },
      );
      expect(snapshot?.run?.status).toBe("done");
      expect(callUrl(request.mock.calls[0]?.[0])).toContain(`run.${verb}`);
      expect(polls).toBeGreaterThanOrEqual(1);
    },
  );

  it.for(["pause", "cancel"] as const)("%s 动词：发完即回，不轮询", async (verb) => {
    const request = vi
      .fn()
      .mockResolvedValue(
        envelope(snap(verb === "pause" ? "paused" : "cancelled", { kind: "idle" })),
      );
    const { snapshot, polls, timedOut } = await driveFilmRun(
      opts({ project: "p", pollMs: 1, timeoutMs: 1000, [verb]: true }),
      { request, doSleep: noopSleep },
    );
    expect(polls).toBe(0);
    expect(timedOut).toBe(false);
    expect(snapshot?.run?.status).toBe(verb === "pause" ? "paused" : "cancelled");
    expect(request.mock.calls).toHaveLength(1);
  });

  it("打印引擎执行日志（run.log 新增条目，去重）", async () => {
    type Step = {
      detail: string;
      kind: string;
      ok: boolean;
      ts: string;
    };
    const withLog = (status: string, log: Array<Step>) => ({
      run: { status, log },
      action: { kind: "idle" },
    });
    const step1 = {
      ts: "t1",
      kind: "generate_script",
      ok: true,
      detail: "已生成剧本（7 字）",
    };
    const step2 = {
      ts: "t2",
      kind: "done",
      ok: true,
      detail: "全流程完成，已出片",
    };
    const request = vi
      .fn()
      .mockResolvedValueOnce(envelope(withLog("running", [step1])))
      .mockResolvedValue(envelope(withLog("done", [step1, step2])));
    const lines: Array<string> = [];
    await driveFilmRun(opts({ project: "p", idea: "i", pollMs: 1, timeoutMs: 1000 }), {
      request,
      doSleep: noopSleep,
      log: (s: string) => lines.push(s),
    });
    expect(lines.some((l) => l.includes("已生成剧本（7 字）"))).toBe(true);
    expect(lines.some((l) => l.includes("全流程完成，已出片"))).toBe(true);
    // step1 只在 start 打印一次，轮询不重复
    expect(lines.filter((l) => l.includes("已生成剧本（7 字）"))).toHaveLength(1);
  });
});

describe("默认地址与端口解析链", () => {
  it("设了 COMFYAPP_PORT 后默认地址跟着变", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "agent-film-port-"));
    try {
      writeFileSync(path.join(dir, ".env"), "COMFYAPP_PORT=3999\n");
      expect(new URL(defaultBaseUrl(dir)).port).toBe("3999");
      writeFileSync(path.join(dir, ".env"), "COMFYAPP_PORT=3211\n");
      expect(new URL(defaultBaseUrl(dir)).port).toBe("3211");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("连接类失败念出端口与覆盖办法，非连接错误原样透传", () => {
    const url = defaultBaseUrl();
    const text = describeConnectionFailure(url, new Error("fetch failed"));
    expect(text).toContain(url);
    expect(text).toContain("--url");
    expect(text).toContain("pnpm dev");
    expect(text).toContain(new URL(url).port);
    expect(describeConnectionFailure(url, new Error("HTTP 500"))).toBe("HTTP 500");
  });
});

describe("项目入口：--list-projects / --new / --delete-project 的纯逻辑", () => {
  it("parseArgs 认得三种模式旗标", () => {
    const list = parseArgs(["--list-projects"]);
    expect(list.listProjects).toBe(true);
    expect(list.newProject).toBe("");
    const make = parseArgs(["--new", "一只猫的冒险"]);
    expect(make.newProject).toBe("一只猫的冒险");
    expect(make.listProjects).toBe(false);
    const remove = parseArgs(["--delete-project", "proj_del"]);
    expect(remove.deleteProject).toBe("proj_del");
    expect(remove.newProject).toBe("");
  });

  it("validateArgs：列项目/新建/删项目都不要 --project 与 --idea；三种模式互斥", () => {
    expect(validateArgs(parseArgs(["--list-projects"]))).toEqual([]);
    expect(validateArgs(parseArgs(["--new", "创意"]))).toEqual([]);
    expect(validateArgs(parseArgs(["--delete-project", "proj_del"]))).toEqual([]);
    expect(validateArgs(parseArgs(["--list-projects", "--new", "创意"])).length).toBeGreaterThan(0);
    expect(
      validateArgs(parseArgs(["--new", "创意", "--project", "proj_1"])).length,
    ).toBeGreaterThan(0);
    expect(
      validateArgs(parseArgs(["--delete-project", "proj_del", "--project", "proj_1"])).length,
    ).toBeGreaterThan(0);
    expect(
      validateArgs(parseArgs(["--delete-project", "proj_del", "--new", "创意"])).length,
    ).toBeGreaterThan(0);
  });

  it("buildListProjectsCall：GET 项目路由的 list 过程，无 body", () => {
    const c = buildListProjectsCall(parseArgs(["--list-projects"]));
    expect(c.method).toBe("GET");
    expect(c.url).toBe(`${defaultBaseUrl()}/api/trpc/project.list`);
    expect(c.body).toBeUndefined();
  });

  it("buildCreateSessionCall：POST 应用内 MCP 的 tools/call，参数带标题与创意", () => {
    const c = buildCreateSessionCall(parseArgs(["--new", "一只猫"]));
    expect(c.method).toBe("POST");
    expect(c.url).toBe(`${defaultBaseUrl()}/api/mcp`);
    const body = c.body;
    if (!isRecord(body) || !isRecord(body.params) || !isRecord(body.params.arguments)) {
      throw new Error("MCP 建会话调用体形状不符：缺 params.arguments");
    }
    expect(body.method).toBe("tools/call");
    expect(body.params.name).toBe("workshop_create_session");
    expect(body.params.arguments).toMatchObject({ title: "一只猫", idea: "一只猫" });
  });

  it("parseCreateSessionResult：取回真实 projectId，缺号/错误信封都报错", () => {
    const envelope = (projectId: unknown) => ({
      result: {
        content: [{ type: "text", text: JSON.stringify({ sessionId: "s1", projectId }) }],
      },
    });
    expect(parseCreateSessionResult(envelope("proj_new"))).toEqual({
      sessionId: "s1",
      projectId: "proj_new",
    });
    expect(() => parseCreateSessionResult(envelope(null))).toThrow(/projectId/);
    expect(() => parseCreateSessionResult({ error: { message: "工具没注册" } })).toThrow(
      /工具没注册/,
    );
    expect(() =>
      parseCreateSessionResult({
        result: { isError: true, content: [{ type: "text", text: "建库失败" }] },
      }),
    ).toThrow(/建库失败/);
  });

  it("buildDeleteProjectCall：POST 应用内 MCP 的 tools/call，参数带 projectId", () => {
    const c = buildDeleteProjectCall(parseArgs(["--delete-project", "proj_del"]));
    expect(c.method).toBe("POST");
    expect(c.url).toBe(`${defaultBaseUrl()}/api/mcp`);
    const body = c.body;
    if (!isRecord(body) || !isRecord(body.params) || !isRecord(body.params.arguments)) {
      throw new Error("MCP 删项目调用体形状不符：缺 params.arguments");
    }
    expect(body.method).toBe("tools/call");
    expect(body.params.name).toBe("workshop_delete_project");
    expect(body.params.arguments).toMatchObject({ projectId: "proj_del" });
  });

  it("parseDeleteProjectResult：取回 deleted / projectId，缺号/错误信封都报错", () => {
    const envelope = (value: unknown) => ({
      result: {
        content: [{ type: "text", text: JSON.stringify(value) }],
      },
    });
    expect(parseDeleteProjectResult(envelope({ deleted: true, projectId: "proj_del" }))).toEqual({
      deleted: true,
      projectId: "proj_del",
    });
    expect(() => parseDeleteProjectResult(envelope({ projectId: "proj_del" }))).toThrow(/deleted/);
    expect(() => parseDeleteProjectResult({ error: { message: "工具没注册" } })).toThrow(
      /工具没注册/,
    );
    expect(() =>
      parseDeleteProjectResult({
        result: { isError: true, content: [{ type: "text", text: "删库失败" }] },
      }),
    ).toThrow(/删库失败/);
  });

  it("formatProjectList：superjson 回包排成 id / 名称 / 更新日期", () => {
    const text = formatProjectList({
      result: {
        data: {
          json: [
            { id: "proj_a", name: "甲", updatedAt: "2026-12-20T10:00:00.000Z" },
            { id: "proj_b", name: "乙", updatedAt: "2026-12-01T10:00:00.000Z" },
          ],
        },
      },
    });
    expect(text).toContain("proj_a  甲  2026-12-20");
    expect(text).toContain("proj_b  乙  2026-12-01");
    expect(formatProjectList({ result: { data: { json: null } } })).toBe("");
  });
});

describe("CLI 不再自带默认应用端口", () => {
  it("scripts/platform 下的 CLI 不得写死 127.0.0.1:<端口> 字面量", () => {
    const root = path.resolve(import.meta.dirname, "../scripts/platform");
    const files: Array<string> = [];
    const walk = (dir: string): void => {
      for (const item of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) {
          walk(full);
        } else if (full.endsWith(".mjs")) {
          files.push(full);
        }
      }
    };
    walk(root);
    /* 只守 CLI 面：其它脚本合法写死非本应用的端口（如 ComfyUI 的 8188），
     * 不该被这条「连应用」的契约误伤。 */
    const offenders = files.filter((file) =>
      /127\.0\.0\.1:\d+/.test(stripComments(readFileSync(file, "utf8"))),
    );
    expect(offenders.map((f) => path.relative(root, f))).toEqual([]);
  });
});
