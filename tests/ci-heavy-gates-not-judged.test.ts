/**
 * 平台聚合档的「判据没跑」必须红：`scripts/ci/ci-heavy-gates.mjs` 的两类形态。
 *   · 无判决面的步骤（`notJudged`：拿不到基线 / 判据自己没输出）与
 *   · 判据自报跳过（`noJudgement`：退 0 但输出命中 `looksSkipped` 说法，典型是剥离
 *     旗标后回落到暂存区取改动面）—— 都必须退 1（红），不能走「没判」折叠成非红。
 * 另钉 `storybook-check --changed` 在平台形态换发 `--all`（它没有暂存区可读）。
 */
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { heavyGateArgv, main } from "../scripts/ci/ci-heavy-gates.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const HOOK = path.join(ROOT, ".githooks", "pre-commit");
const temps: Array<string> = [];

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function dirWithHook(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "heavy-gates-not-judged-"));
  temps.push(dir);
  mkdirSync(path.join(dir, ".githooks"), { recursive: true });
  copyFileSync(HOOK, path.join(dir, ".githooks", "pre-commit"));
  return dir;
}

describe("平台聚合档 —— 判据没跑必须红", () => {
  it("storybook-check --changed ⇒ 换发 --all（平台无暂存区，不能回落空面自报跳过）", () => {
    const got = heavyGateArgv(["node", "scripts/devtools/storybook-check.mjs", "--changed"]);
    expect(got.ok).toBe(true);
    if (!got.ok) {
      return;
    }
    expect(got.argv).toEqual(["node", "scripts/devtools/storybook-check.mjs", "--all"]);
    expect(got.via).toContain("全量");
  });

  it("负控：带 --staged 却回落到暂存区自报跳过的假判据 ⇒ 平台形态退 1 红", () => {
    const dir = dirWithHook();
    writeFileSync(
      path.join(dir, "fake-staged-only.mjs"),
      'console.log("[fake] 暂存区是空的 —— 这一轮没有要判的东西");\nprocess.exit(0);\n',
      "utf8",
    );
    appendFileSync(
      path.join(dir, ".githooks", "pre-commit"),
      '  run "假自报跳过" node fake-staged-only.mjs --staged\n',
      "utf8",
    );
    const lines: Array<string> = [];
    const code = main({
      cwd: dir,
      argv: ["--only=假自报跳过"],
      env: {},
      log: (line: string) => lines.push(line),
      changedFiles: null,
    });
    expect(code).toBe(1);
    const all = lines.join("\n");
    expect(all).toContain("假自报跳过");
    expect(all).toContain("判据没跑");
    expect(all).not.toContain("[重档] 结论：没判");
  });
});
