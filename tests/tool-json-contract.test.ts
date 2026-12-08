/**
 * `--json` 入口的 stdout 纯度契约（ISSUE #6277）。
 *
 * 这不是「每个工具的内部输出都对」的判据 —— 它只钉一条容易被复制错的形态：
 * `pnpm --silent <入口> --json` 的 stdout 必须是一份可解析的 JSON 文档，不能先来一句
 * `>>> pnpm -v` / `>>> netstat …` 这类命令回显。#6272 的 doctor / license 与
 * `inspect:runtime` 都踩过同一条。
 *
 * 登记表只收**零参、只读、能离线跑**的入口；需要参数或有副作用的入口不在这里
 * （否则「机器读契约」会变成让 CI 改数据库 / 写文件）。`doctor:env` 的纯度已由
 * `tests/doctor.test.ts` 真实子进程用例覆盖（它一条就 20s+），不在这里重复；
 * `deps:triage` / 出勤类入口也因慢或依赖外部读数未列入。
 */
import { describe, expect, it } from "vitest";

import { runPnpmSync } from "../scripts/launcher-core/shell.mjs";

const ROOT = process.cwd();

type JsonEntry = {
  /** 入口自己只认的参数（不含 `--silent`）。 */
  args: Array<string>;
  /** 命令名（只写 `--silent` 之后的那一段；断言失败时用它点名）。 */
  name: string;
  why: string;
};

const JSON_ENTRIES: Array<JsonEntry> = [
  {
    name: "license:check",
    args: ["--json"],
    why: "不给 --in 时会跑 pnpm licenses list，回显曾混进 stdout（#6272）",
  },
  {
    name: "design:audit:json",
    args: ["--json"],
    why: "设计审计的机器读出口；此前只在 --silent 下才纯",
  },
  {
    name: "inspect:runtime",
    args: ["--json"],
    why: "端口/进程读数；scanPorts 会回显 netstat（本单当场发现并修复）",
  },
  {
    name: "env:preflight",
    args: ["--json"],
    why: "启动前环境预检的机器读出口",
  },
];

describe("--json 入口 stdout 纯度（#6277）", () => {
  for (const entry of JSON_ENTRIES) {
    it(`${entry.name} --json 的 stdout 是一份 JSON 文档（${entry.why}）`, () => {
      const got = runPnpmSync(["--silent", entry.name, ...entry.args], {
        cwd: ROOT,
        timeoutMs: 60_000,
      });
      expect(got.error).toBeNull();
      expect(got.stdout.trimStart().startsWith("{")).toBe(true);
      expect(got.stdout).not.toContain(">>>");
      expect(() => {
        JSON.parse(got.stdout);
      }).not.toThrow();
    }, 60_000);
  }
});
