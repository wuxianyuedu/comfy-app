/**
 * `pnpm gates:which --json` 的机器可读契约：stdout 只输出单个 JSON 文档，
 * 成功面带四问事实与 nextAction，失败面错误走 stderr 且 ok=false。
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import { parseArgs } from "../scripts/gates/gates-which.mjs";
import { isRecord, isUnknownArray } from "~/lib/is-record";

const SCRIPT = join(process.cwd(), "scripts", "gates", "gates-which.mjs");

/** 拆开 stdout / stderr 的 CLI 读数（`--json` 契约只认 stdout 是单个 JSON 文档）。 */
function runSplit(args: Array<string> = []) {
  const child = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 120_000,
  });
  return {
    code: child.status ?? 1,
    stdout: String(child.stdout),
    stderr: String(child.stderr),
  };
}

/** 解析成对象；非对象直接抛（失败时给得出用例名而不是一串 any 访问）。 */
function parseObject(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) {
    throw new Error("`--json` 的 stdout 不是对象");
  }
  return parsed;
}

describe("gates:which —— --json 契约", () => {
  test("`--json` 单独识别（与文本模式互不串台）", () => {
    expect(parseArgs(["--changed", "a.ts", "--json"])).toEqual({
      changed: ["a.ts"],
      help: false,
      unknown: [],
      fullList: false,
      json: true,
    });
  });

  test("`--json` ⇒ stdout 是单个 JSON 文档，四问事实与下一步都在，stderr 不夹带散文", () => {
    const { code, stdout, stderr } = runSplit(["--changed", "src/lib/endpoints.ts", "--json"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    const doc = parseObject(stdout);
    expect(doc).toMatchObject({
      ok: true,
      code: 0,
      stage: "gates:which",
      nextAction: "run-verify-changed",
    });
    expect(isUnknownArray(doc["files"]) && doc["files"].includes("src/lib/endpoints.ts")).toBe(
      true,
    );
    expect(typeof doc["via"]).toBe("string");
    expect(isRecord(doc["gates"])).toBe(true);
    expect(doc["gates"]).toHaveProperty("qualityGate");
    expect(doc["gates"]).toHaveProperty("incremental");
    const tests = doc["tests"];
    expect(isRecord(tests)).toBe(true);
    expect(tests).toHaveProperty("mode");
    expect(isRecord(tests) && isUnknownArray(tests["tests"])).toBe(true);
    const testList = isRecord(tests) && isUnknownArray(tests["tests"]) ? tests["tests"] : [];
    expect(testList.length).toBeGreaterThan(0);
    const docs = doc["docs"];
    expect(
      isRecord(docs) &&
        isUnknownArray(docs["matched"]) &&
        docs["matched"].some((x) => isRecord(x) && x["scope"] === "lib 层边界与门禁"),
    ).toBe(true);
    expect(doc["e2e"]).toHaveProperty("specs");
  }, 120_000);

  test("失败路径 `--json`：错误写 stderr，stdout 仍只有一个 JSON 文档且 ok=false", () => {
    const { code, stdout, stderr } = runSplit(["--changd", "src/lib/x.ts", "--json"]);
    expect(code).toBe(2);
    expect(stderr).toContain("--changd");
    const doc = parseObject(stdout);
    expect(doc).toMatchObject({
      ok: false,
      code: 2,
      stage: "gates:which",
      nextAction: "fix-invocation-or-baseline",
    });
    expect(isUnknownArray(doc["problems"]) && doc["problems"].join("\n").includes("--changd")).toBe(
      true,
    );
  });
});
