// agent:codefilm CLI 单测：子命令解析 / 调用构造 / 退出码 / 帮助旗标对账。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { HELP, main } from "../scripts/platform/agent-codefilm.mjs";
import {
  buildCodeFilmCancelCall,
  buildCodeFilmGenerateCall,
  buildCodeFilmResultCall,
  buildCodeFilmStartCall,
  buildCodeFilmStatusCall,
  buildCodeFilmValidateCall,
  codeFilmExitCode,
  ensureFailureCode,
  formatCodeFilmCancel,
  formatCodeFilmResult,
  formatCodeFilmStart,
  formatCodeFilmStatus,
  formatCodeFilmValidate,
  parseCodeFilmArgs,
  validateCodeFilmArgs,
} from "../scripts/platform/agent-codefilm-lib.mjs";

describe("agent:codefilm 参数与调用", () => {
  it("start 读合同文件并构造 codeFilm.startRender 调用", () => {
    const opts = parseCodeFilmArgs([
      "start",
      "--contract-file",
      "contract.json",
      "--title",
      "样片",
      "--project",
      "proj_1",
      "--url",
      "http://127.0.0.1:4321/",
    ]);
    expect(validateCodeFilmArgs(opts)).toEqual([]);
    const call = buildCodeFilmStartCall(opts, { meta: { title: "样片" } });
    expect(call).toEqual({
      method: "POST",
      url: "http://127.0.0.1:4321/api/trpc/codeFilm.startRender",
      body: {
        json: {
          contract: { meta: { title: "样片" } },
          title: "样片",
          projectId: "proj_1",
        },
      },
    });
  });

  it("start 只给 --film 复跑已有成片；status 必须给 --film", () => {
    const rerun = parseCodeFilmArgs(["start", "--film", "film_1"]);
    expect(validateCodeFilmArgs(rerun)).toEqual([]);
    expect(buildCodeFilmStartCall(rerun, undefined).body.json).toEqual({
      contract: undefined,
      filmId: "film_1",
    });

    expect(validateCodeFilmArgs(parseCodeFilmArgs(["start"]))).not.toEqual([]);
    expect(validateCodeFilmArgs(parseCodeFilmArgs(["status"]))).not.toEqual([]);
  });

  it("status 默认查一次；--wait 传 wait；--wait-seconds 单独传有界等待", () => {
    const once = buildCodeFilmStatusCall(
      parseCodeFilmArgs(["status", "--film", "film_1"]),
      undefined,
    );
    expect(once.method).toBe("GET");
    expect(decodeURIComponent(once.url)).toContain('{"json":{"filmId":"film_1"}}');

    const wait = buildCodeFilmStatusCall(
      parseCodeFilmArgs(["status", "--film", "film_1", "--wait"]),
      { waitSeconds: 12 },
    );
    expect(decodeURIComponent(wait.url)).toContain(
      '{"json":{"filmId":"film_1","wait":true,"waitSeconds":12}}',
    );

    const bounded = buildCodeFilmStatusCall(
      parseCodeFilmArgs(["status", "--film", "film_1", "--wait-seconds", "7"]),
      undefined,
    );
    expect(decodeURIComponent(bounded.url)).toContain(
      '{"json":{"filmId":"film_1","waitSeconds":7}}',
    );
  });

  it("退出码按 outcome 区分成功 / 失败 / 待续 / 取消", () => {
    expect(codeFilmExitCode({ outcome: "succeeded", ok: true })).toBe(0);
    expect(codeFilmExitCode({ outcome: "failed", ok: false })).toBe(1);
    expect(codeFilmExitCode({ outcome: "pending", ok: true })).toBe(3);
    expect(codeFilmExitCode({ outcome: "cancelled", ok: true })).toBe(12);
  });

  it("人读状态带成片地址 / 路径与各镜采用版本", () => {
    const text = formatCodeFilmStatus({
      filmId: "film_1",
      finalVideo: "/api/generated/films/a.mp4",
      outcome: "succeeded",
      path: "/tmp/a.mp4",
      shots: [{ adopted: true, renderId: "r1", shotId: "s1", status: "succeeded" }],
    });
    expect(text).toContain("finalVideo=/api/generated/films/a.mp4");
    expect(text).toContain("path=/tmp/a.mp4");
    expect(text).toContain("s1=succeeded:r1*");
  });
});

describe("agent:codefilm 新增动词", () => {
  it("validate 需要合同文件并构造 codeFilm.validate 查询", () => {
    const opts = parseCodeFilmArgs(["validate", "--contract-file", "c.json"]);
    expect(validateCodeFilmArgs(opts)).toEqual([]);
    const call = buildCodeFilmValidateCall(opts, { meta: { title: "t" }, shots: [] });
    expect(call.method).toBe("GET");
    expect(call.url).toContain("/api/trpc/codeFilm.validate?input=");
    expect(decodeURIComponent(call.url)).toContain('{"json":{"meta":{"title":"t"},"shots":[]}}');
  });

  it("generate 需要剧本文件并构造 codeFilm.generate 调用", () => {
    const opts = parseCodeFilmArgs([
      "generate",
      "--script-file",
      "s.md",
      "--title",
      "片名",
      "--tone",
      "冷峻",
      "--target-shots",
      "6",
    ]);
    expect(validateCodeFilmArgs(opts)).toEqual([]);
    const call = buildCodeFilmGenerateCall(opts, "剧本文本");
    const urlMatch: unknown = expect.stringContaining("/api/trpc/codeFilm.generate");
    expect(call).toEqual({
      method: "POST",
      url: urlMatch,
      body: {
        json: {
          scriptMarkdown: "剧本文本",
          meta: { title: "片名", tone: "冷峻" },
          targetShots: 6,
        },
      },
    });
  });

  it("cancel 支持按 film 或 render 取消，并拒绝同时给两者", () => {
    const byFilm = parseCodeFilmArgs(["cancel", "--film", "film_1"]);
    expect(validateCodeFilmArgs(byFilm)).toEqual([]);
    expect(buildCodeFilmCancelCall(byFilm).body.json).toEqual({ filmId: "film_1" });

    const byRender = parseCodeFilmArgs(["cancel", "--render", "r_1"]);
    expect(validateCodeFilmArgs(byRender)).toEqual([]);
    expect(buildCodeFilmCancelCall(byRender).body.json).toEqual({ renderId: "r_1" });

    expect(validateCodeFilmArgs(parseCodeFilmArgs(["cancel"]))).not.toEqual([]);
    expect(
      validateCodeFilmArgs(parseCodeFilmArgs(["cancel", "--film", "f", "--render", "r"])),
    ).not.toEqual([]);
  });

  it("result 构造 codeFilm.filmResult 查询", () => {
    const opts = parseCodeFilmArgs(["result", "--film", "film_1"]);
    expect(validateCodeFilmArgs(opts)).toEqual([]);
    const call = buildCodeFilmResultCall(opts);
    expect(call.method).toBe("GET");
    expect(decodeURIComponent(call.url)).toContain('{"json":{"filmId":"film_1"}}');
    expect(call.url).toContain("/api/trpc/codeFilm.filmResult?input=");
  });
});

describe("agent:codefilm 失败展示与 --json 失败路径", () => {
  it("start 失败不再打印“已启动”，而是渲染错误", () => {
    const text = formatCodeFilmStart({ ok: false, filmId: "film_1", error: "爆了" });
    expect(text).toContain("启动失败");
    expect(text).toContain("爆了");
    expect(text).not.toContain("已启动");
  });

  it("--json 下 start 返回 ok:false 时输出带 code 且不含“已启动”", async () => {
    const out: Array<string> = [];
    const err: Array<string> = [];
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out.push(String(chunk));
      return true;
    });
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      err.push(String(chunk));
      return true;
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const requested =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (requested.endsWith("/api/schema")) {
        return Promise.resolve(
          new Response(JSON.stringify({ phase: "ready" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({ result: { data: { json: { ok: false, error: "合同坏了" } } } }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    });
    try {
      const code = await main([
        "start",
        "--film",
        "film_1",
        "--json",
        "--url",
        "http://127.0.0.1:9",
      ]);
      expect(code).toBe(1);
      expect(err.join("")).toBe("");
      const payload: unknown = JSON.parse(out.join(""));
      expect(payload).toMatchObject({ ok: false, code: "START_FAILED", error: "合同坏了" });
      expect(out.join("")).not.toContain("已启动");
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  it("validate / cancel / result 人读格式能表达失败", () => {
    expect(formatCodeFilmValidate({ ok: false, error: "坏合同", issues: [] })).toContain("坏合同");
    expect(formatCodeFilmCancel({ ok: false, error: "不能取消" })).toContain("不能取消");
    expect(formatCodeFilmResult({ ok: false, error: "没找到" })).toContain("没找到");
  });

  it("ensureFailureCode 为失败结果补 code", () => {
    expect(ensureFailureCode({ ok: false, error: "x" }, "status")).toEqual({
      ok: false,
      error: "x",
      code: "STATUS_FAILED",
    });
    expect(ensureFailureCode({ ok: false, error: "x", code: "KEEP" }, "status").code).toBe("KEEP");
  });

  it("--json 下文件读取失败输出 {ok:false,code,error} 到 stdout", async () => {
    const out: Array<string> = [];
    const err: Array<string> = [];
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out.push(String(chunk));
      return true;
    });
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      err.push(String(chunk));
      return true;
    });
    try {
      const code = await main(["start", "--contract-file", ".tmp/nope-7642.json", "--json"]);
      expect(code).toBe(2);
      expect(err.join("")).toBe("");
      const payload: unknown = JSON.parse(out.join(""));
      expect(payload).toMatchObject({ ok: false, code: "START_FAILED" });
      expect(JSON.stringify(payload)).toContain("读不到合同文件");
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });

  it("--json 下 HTTP 失败输出 {ok:false,code,error} 到 stdout", async () => {
    const out: Array<string> = [];
    const err: Array<string> = [];
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out.push(String(chunk));
      return true;
    });
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      err.push(String(chunk));
      return true;
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("代码成片不存在", { status: 404, statusText: "Not Found" }));
    try {
      const code = await main([
        "status",
        "--film",
        "film_nope",
        "--json",
        "--url",
        "http://127.0.0.1:9",
      ]);
      expect(code).toBe(1);
      expect(err.join("")).toBe("");
      const payload: unknown = JSON.parse(out.join(""));
      expect(payload).toMatchObject({ ok: false, code: "STATUS_FAILED" });
      expect(JSON.stringify(payload)).toContain("404");
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });

  it("--json 下参数错误输出 {ok:false,code,error} 到 stdout", async () => {
    const out: Array<string> = [];
    const err: Array<string> = [];
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out.push(String(chunk));
      return true;
    });
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      err.push(String(chunk));
      return true;
    });
    try {
      const code = await main(["status", "--json"]);
      expect(code).toBe(2);
      expect(err.join("")).toBe("");
      const payload: unknown = JSON.parse(out.join(""));
      const errMatch: unknown = expect.stringContaining("codefilm:status 需要 --film");
      expect(payload).toEqual({
        ok: false,
        code: "BAD_ARGS",
        error: errMatch,
      });
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });
});

describe("agent:codefilm 参数校验（子命令旗标与数值参数）", () => {
  it("数值解析失败进入 errors（不静默吞掉）", () => {
    expect(
      validateCodeFilmArgs(parseCodeFilmArgs(["status", "--film", "f1", "--wait-seconds", "abc"])),
    ).toEqual([expect.stringContaining("--wait-seconds 必须是 1–60 的整数")]);
    expect(
      validateCodeFilmArgs(parseCodeFilmArgs(["status", "--film", "f1", "--timeout", "abc"])),
    ).toEqual([expect.stringContaining("--timeout 必须是正数毫秒")]);
    expect(
      validateCodeFilmArgs(
        parseCodeFilmArgs(["generate", "--script-file", "s.md", "--target-shots", "abc"]),
      ),
    ).toEqual([expect.stringContaining("--target-shots 必须是正整数")]);
  });

  it("按子命令拒绝不相关旗标", () => {
    expect(
      validateCodeFilmArgs(
        parseCodeFilmArgs(["status", "--film", "f1", "--contract-file", "c.json"]),
      ),
    ).toEqual([expect.stringContaining("codefilm:status 不支持参数 --contract-file")]);
    expect(validateCodeFilmArgs(parseCodeFilmArgs(["start", "--film", "f1", "--wait"]))).toEqual([
      expect.stringContaining("codefilm:start 不支持参数 --wait"),
    ]);
    expect(
      validateCodeFilmArgs(parseCodeFilmArgs(["start", "--film", "f1", "--wait-seconds", "5"])),
    ).toEqual([expect.stringContaining("codefilm:start 不支持参数 --wait-seconds")]);
    expect(
      validateCodeFilmArgs(parseCodeFilmArgs(["start", "--film", "f1", "--timeout", "5000"])),
    ).toEqual([expect.stringContaining("codefilm:start 不支持参数 --timeout")]);
  });

  it("--json 下数值解析失败走 BAD_ARGS/exit2", async () => {
    const out: Array<string> = [];
    const err: Array<string> = [];
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out.push(String(chunk));
      return true;
    });
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      err.push(String(chunk));
      return true;
    });
    try {
      const code = await main(["status", "--film", "f1", "--wait-seconds", "abc", "--json"]);
      expect(code).toBe(2);
      expect(err.join("")).toBe("");
      const payload = JSON.parse(out.join("")) as Record<string, unknown>;
      expect(payload).toMatchObject({ ok: false, code: "BAD_ARGS" });
      expect(String(payload["error"])).toContain("--wait-seconds 必须是 1–60 的整数");
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
    }
  });

  it("--json 下 HTTP 失败保留 tRPC 错误码", async () => {
    const out: Array<string> = [];
    const err: Array<string> = [];
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out.push(String(chunk));
      return true;
    });
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      err.push(String(chunk));
      return true;
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(
          JSON.stringify({ error: { json: { message: "代码成片不存在", code: "NOT_FOUND" } } }),
          { status: 404, statusText: "Not Found", headers: { "content-type": "application/json" } },
        ),
      );
    try {
      const code = await main([
        "status",
        "--film",
        "film_nope",
        "--json",
        "--url",
        "http://127.0.0.1:9",
      ]);
      expect(code).toBe(1);
      expect(err.join("")).toBe("");
      const payload = JSON.parse(out.join("")) as Record<string, unknown>;
      expect(payload).toMatchObject({ ok: false, code: "STATUS_FAILED", trpcCode: "NOT_FOUND" });
      expect(String(payload["error"])).toContain("404");
      expect(String(payload["error"])).toContain("代码成片不存在");
    } finally {
      stdoutSpy.mockRestore();
      stderrSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });
});

describe("agent:codefilm 帮助旗标对账", () => {
  it("HELP 里的 --旗标 集合 === 解析器认识的旗标集合", () => {
    const src = readFileSync(
      path.resolve(import.meta.dirname, "../scripts/platform/agent-codefilm-lib.mjs"),
      "utf8",
    );
    const parser = [
      ...new Set(
        [...src.matchAll(/case\s+["'](?<flag>--[a-z0-9-]+)["']/g)].map((m) => m.groups?.["flag"]),
      ),
    ].sort();
    const help = [
      ...new Set([...HELP.matchAll(/(?<![\w-])--[a-z][a-z0-9-]*/g)].map((match) => match[0])),
    ].sort();
    expect(help).toEqual(parser);
  });
});
