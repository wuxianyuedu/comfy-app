/**
 * 回归护栏：**`.env` 里的行尾注释**（`KEY="值" # 我的注释` 那一形）。
 *
 * 现场：`pnpm env:init` 判空另写了一条正则（`^KEY="?[^"\r\n]+"?\s*$`），引号后还有
 * ` # 注释` 的行不匹配 ⇒ 被计入待补键，`fill()` 的 `^KEY=.*$` 又把整行连注释一起换成
 * 新随机值 —— 已配置的 secret 被改写，而预检 `checkEnvFile` 对同一行读出非空判通过，
 * 两边口径分叉。钉三条契约：判空读 `parseEnvFile` 的解析值、已有值的行绝不改写、
 * 真要补值时只换值且留住注释。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkEnvFile, parseEnvFile } from "../scripts/devtools/env-preflight.mjs";
import { readEnvFileValue } from "../scripts/app-port.mjs";
import { runEnvInitIn } from "./helpers/env-bootstrap";

const ROOT = process.cwd();
const EXAMPLE = path.join(ROOT, ".env.example");

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "env-init-comment-"));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("pnpm env:init 与行尾注释", () => {
  it(".env 单值解析两侧共用一份口径：引号 + 行尾注释 / 值里含 # 读数逐字相同", () => {
    const cases: Array<[string, string]> = [
      ['COMFYAPP_PORT="3100" # 固定端口', "3100"],
      ["COMFYAPP_PORT='3100' # 固定端口", "3100"],
      ["COMFYAPP_PORT=3100   # 固定端口", "3100"],
      ["COMFYAPP_PORT=abc#def", "abc#def"],
      ['COMFYAPP_PORT="a#b"', "a#b"],
      ['COMFYAPP_PORT="3100"', "3100"],
    ];
    for (const [line, expected] of cases) {
      const text = `${line}\n`;
      expect(readEnvFileValue(text, "COMFYAPP_PORT"), line).toBe(expected);
      expect(parseEnvFile(text).get("COMFYAPP_PORT"), line).toBe(expected);
    }
  });

  it("双引号必填值带行尾注释 ⇒ 判为已有值，.env 逐字不变（不再被随机值顶掉）", () => {
    const example = fs.readFileSync(EXAMPLE, "utf8");
    // 用户把注释写在同一行是很常见的形态（`KEY="值" # 我的注释`）。判空若另写正则
    // （引号后还要求行尾）就会把这一行读成「缺」，接着整行覆盖成新随机密钥。
    const filled = example
      .replace(
        /^BETTER_AUTH_SECRET=.*$/m,
        `BETTER_AUTH_SECRET="${"a".repeat(64)}" # 我的注释：不要覆盖我`,
      )
      .replace(
        /^BETTER_AUTH_GITHUB_CLIENT_ID=.*$/m,
        'BETTER_AUTH_GITHUB_CLIENT_ID="mine" # 行尾注释',
      )
      .replace(
        /^BETTER_AUTH_GITHUB_CLIENT_SECRET=.*$/m,
        "BETTER_AUTH_GITHUB_CLIENT_SECRET='mine' # 单引号 + 行尾注释",
      );
    const r = runEnvInitIn(tmp, { ".env.example": example, ".env": filled });
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
    expect(fs.readFileSync(path.join(tmp, ".env"), "utf8"), ".env 必须逐字不变").toBe(filled);
    expect(checkEnvFile(tmp, {})).toBeNull();
  });

  it("值确实为空时才补，且行尾注释原样保留（只换值、不动用户写的注释）", () => {
    const example = fs.readFileSync(EXAMPLE, "utf8");
    const mine = example
      .replace(/^BETTER_AUTH_SECRET=.*$/m, 'BETTER_AUTH_SECRET="" # 我的注释')
      .replace(
        /^BETTER_AUTH_GITHUB_CLIENT_ID=.*$/m,
        'BETTER_AUTH_GITHUB_CLIENT_ID="mine" # 已经填了，别动',
      )
      .replace(
        /^BETTER_AUTH_GITHUB_CLIENT_SECRET=.*$/m,
        'BETTER_AUTH_GITHUB_CLIENT_SECRET="" # 这一项也空',
      );
    const r = runEnvInitIn(tmp, { ".env.example": example, ".env": mine });
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
    const after = fs.readFileSync(path.join(tmp, ".env"), "utf8");
    const parsed = parseEnvFile(after);
    // 空值那一项被补上（值非空），注释还在原处。
    expect(parsed.get("BETTER_AUTH_SECRET")!.length).toBeGreaterThanOrEqual(32);
    expect(after).toMatch(/^BETTER_AUTH_SECRET="[0-9a-f]{64}" # 我的注释$/m);
    expect(after).toMatch(/^BETTER_AUTH_GITHUB_CLIENT_SECRET="[^"]+" # 这一项也空$/m);
    // 已经有值的那一行一字不动（连注释一起）。
    expect(after).toMatch(/^BETTER_AUTH_GITHUB_CLIENT_ID="mine" # 已经填了，别动$/m);
    expect(checkEnvFile(tmp, {})).toBeNull();
  });
});
