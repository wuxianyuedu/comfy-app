/**
 * 桌包默认执行形态：`COMFY_EXECUTOR` 未设即 host（起监督者与宿主），显式 inline 才回退。
 * 用例真起 standalone 入口（桩 server 立即退 0、桩宿主常驻），只看入口日志与是否拉起宿主。
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  BUILT_RUNTIME_SCRIPTS,
  RUNTIME_SCRIPTS,
  RUNTIME_SRC,
} from "../scripts/standalone-private-inputs.mjs";

const ROOT = process.cwd();
const tmpDirs: Array<string> = [];

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function stagePayload(): string {
  const root = mkdtempSync(path.join(tmpdir(), "standalone-host-"));
  tmpDirs.push(root);
  for (const name of RUNTIME_SCRIPTS) {
    if (BUILT_RUNTIME_SCRIPTS.includes(name)) {
      continue;
    }
    const src = path.join(ROOT, "scripts", name);
    if (!existsSync(src)) {
      continue;
    }
    const dest = path.join(root, "scripts", name);
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(src, dest);
  }
  for (const rel of RUNTIME_SRC) {
    const dest = path.join(root, "src", rel);
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(path.join(ROOT, "src", rel), dest);
  }
  writeFileSync(
    path.join(root, "schema.sql"),
    "CREATE TABLE IF NOT EXISTS probe_a (id text PRIMARY KEY NOT NULL);\n",
    "utf8",
  );
  writeFileSync(
    path.join(root, "scripts", "executor-host.mjs"),
    "setInterval(() => {}, 500);\n",
    "utf8",
  );
  writeFileSync(path.join(root, "server.js"), "process.exit(0);\n", "utf8");
  return root;
}

function runEntry(root: string, extraEnv: Record<string, string | undefined> = {}): string {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: "4260",
    COMFY_APP_DATA_DIR: path.join(root, "app-data"),
    ...extraEnv,
  };
  if (extraEnv["COMFY_EXECUTOR"] === undefined) {
    delete env["COMFY_EXECUTOR"];
  }
  const result = spawnSync(
    process.execPath,
    [path.join(root, "scripts", "standalone-runtime.mjs")],
    {
      encoding: "utf8",
      env,
      timeout: 60_000,
    },
  );
  const output = `${result.stdout}${result.stderr}`;
  expect(result.status, output).toBe(0);
  return output;
}

describe("桌包默认 host 档", () => {
  it("未设 COMFY_EXECUTOR ⇒ executor mode=host 并拉起宿主；显式 inline 回退且不起宿主", () => {
    const root = stagePayload();
    const byDefault = runEntry(root, { COMFY_EXECUTOR: undefined });
    expect(byDefault).toMatch(/executor mode=host/);
    expect(byDefault).toMatch(/host pid=\d+/);

    const inline = runEntry(root, { COMFY_EXECUTOR: "inline" });
    expect(inline).toMatch(/executor mode=inline/);
    expect(inline).not.toMatch(/host pid=/);
  });
});
