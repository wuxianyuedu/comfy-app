// agent:codefilm CLI 单测：子命令解析 / 调用构造 / 退出码 / 帮助旗标对账。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { HELP } from "../scripts/platform/agent-codefilm.mjs";
import {
  buildCodeFilmStartCall,
  buildCodeFilmStatusCall,
  codeFilmExitCode,
  formatCodeFilmStatus,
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

describe("agent:codefilm 帮助旗标对账", () => {
  it("HELP 里的 `--旗标` 集合 === 解析器认识的旗标集合", () => {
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
