// agent:film CLI 项目入口纯逻辑单测（--list-projects / --new / --delete-project）。
// 从 tests/agent-film.test.ts 拆出：那份文件已贴着 R5 收缩棘轮（基线 512 行），
// 新用例落在这里，不再推高它的行数。
import { describe, expect, it } from "vitest";

import { isRecord } from "../src/lib/is-record";
import { defaultBaseUrl, parseArgs, validateArgs } from "../scripts/platform/agent-film-lib.mjs";
import {
  buildCreateSessionCall,
  buildDeleteProjectCall,
  buildListProjectsCall,
  formatProjectList,
  parseCreateSessionResult,
  parseDeleteProjectResult,
  parseProjectList,
} from "../scripts/platform/agent-film-project.mjs";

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

  it("parseProjectList 兼容 {items,total,hasMore} 与旧数组两种回包形状", () => {
    const row = { id: "p1", name: "山与海", updatedAt: "2026-01-02T03:04:05.000Z" };
    const envelope = (json: unknown) => ({ result: { data: { json } } });
    expect(parseProjectList(envelope({ items: [row], total: 1, hasMore: false }))).toEqual([row]);
    expect(parseProjectList(envelope([row]))).toEqual([row]);
    expect(parseProjectList(envelope({ items: "bad", total: 0, hasMore: false }))).toEqual([]);
  });

  it("buildCreateSessionCall：POST 应用内 MCP 的 tools/call，参数带标题与创意", () => {
    const c = buildCreateSessionCall(parseArgs(["--new", "一只猫"]));
    expect(c.method).toBe("POST");
    expect(c.url).toBe(`${defaultBaseUrl()}/api/mcp`);
    const body = c.body;
    if (!isRecord(body) || !isRecord(body["params"]) || !isRecord(body["params"]["arguments"])) {
      throw new Error("MCP 建会话调用体形状不符：缺 params.arguments");
    }
    expect(body["method"]).toBe("tools/call");
    expect(body["params"]["name"]).toBe("workshop_create_session");
    expect(body["params"]["arguments"]).toMatchObject({ title: "一只猫", idea: "一只猫" });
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
    if (!isRecord(body) || !isRecord(body["params"]) || !isRecord(body["params"]["arguments"])) {
      throw new Error("MCP 删项目调用体形状不符：缺 params.arguments");
    }
    expect(body["method"]).toBe("tools/call");
    expect(body["params"]["name"]).toBe("workshop_delete_project");
    expect(body["params"]["arguments"]).toMatchObject({ projectId: "proj_del" });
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
