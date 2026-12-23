/**
 * `ship-exec.mjs` 的取数形状 —— 只钉 `buildSnFromOutput()`（ISSUE #2378）。「写动作成没成」只认回读到的
 * 对象：start-build 真起一跑时输出里必有 `sn`，而 403 / scope 不足那一族 cnb 照旧退 0 —— 只看退出码
 * 那条红就静默了。委托口与探针口都靠它。
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { buildSnFromOutput, makeRunner } from "../scripts/ship/ship-exec.mjs";

describe("buildSnFromOutput：start-build 的 sn 回读", () => {
  it("三种在场形状都读得回（无 -v 的紧凑输出 / JSON / key=value）", () => {
    expect(buildSnFromOutput('sn: "cnb-abc-1k5xyz"')).toBe("cnb-abc-1k5xyz");
    expect(buildSnFromOutput('{"sn":"cnb-abc-1k5xyz"}')).toBe("cnb-abc-1k5xyz");
    expect(buildSnFromOutput("sn=cnb-abc-1k5xyz")).toBe("cnb-abc-1k5xyz");
  });

  it("错误信封里没有 sn ⇒ null（403 / scope 不足那一族，退 0 也不许当「发出去了」）", () => {
    expect(buildSnFromOutput('{"status":403,"data":{"errcode":10023,"errmsg":"..."}}')).toBeNull();
    expect(buildSnFromOutput("The token's authorization scope does not match")).toBeNull();
    expect(buildSnFromOutput("")).toBeNull();
    expect(
      /* 故意喂非串（undefined）——判的就是「解析不出来要落 null」。
         类型层不让直说，就地豁免这一格（B5 清账：文件级豁免收到行级）。 */
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
      buildSnFromOutput(undefined as unknown as string),
    ).toBeNull();
  });

  it("sn 不在场时，别处出现的 cnb 字样不带偏（只认 sn 键的取值）", () => {
    /* 日志里有仓库名、链接等 cnb 字样，但没有 sn 键 ⇒ null。 */
    expect(buildSnFromOutput("repo: moon-read/comfy-app-t3 at https://cnb.cool/...")).toBeNull();
  });
});

describe("makeRunner：git commit 走受控执行器（#5579）", () => {
  it("成功提交 ⇒ status 0 + commitOutcome=committed（HEAD 前进）", () => {
    const dir = mkdtempSync(join(tmpdir(), "ship-runner-commit-"));
    try {
      execFileSync("git", ["-C", dir, "init", "-q"]);
      execFileSync("git", ["-C", dir, "config", "user.email", "test@example.com"]);
      execFileSync("git", ["-C", dir, "config", "user.name", "Test"]);
      execFileSync("git", ["-C", dir, "config", "core.autocrlf", "false"]);
      writeFileSync(join(dir, "a.txt"), "one\n", "utf8");
      execFileSync("git", ["-C", dir, "add", "a.txt"]);

      const result = makeRunner(dir)("git", ["commit", "--message=test: runner"], {
        timeoutMs: 20_000,
      });
      expect(result.commitOutcome).toBe("committed");
      expect(result.status).toBe(0);
      expect(result.headAfter).not.toBe(result.headBefore);
      expect(
        execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      ).toBe(result.headAfter);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("--allow-empty 原样透传到受控执行器：干净树上的空提交也真的落地（#6328）", () => {
    const dir = mkdtempSync(join(tmpdir(), "ship-runner-empty-"));
    try {
      execFileSync("git", ["-C", dir, "init", "-q"]);
      execFileSync("git", ["-C", dir, "config", "user.email", "test@example.com"]);
      execFileSync("git", ["-C", dir, "config", "user.name", "Test"]);
      execFileSync("git", ["-C", dir, "config", "core.autocrlf", "false"]);
      /* 干净工作树：不带 --allow-empty 的 `git commit` 必然退 1。 */
      execFileSync("git", ["-C", dir, "commit", "-q", "--allow-empty", "-m", "init"]);

      const result = makeRunner(dir)("git", ["commit", "--allow-empty", "--message=test: empty"], {
        timeoutMs: 20_000,
      });
      expect(result.commitOutcome).toBe("committed");
      expect(result.status).toBe(0);
      expect(result.headAfter).not.toBe(result.headBefore);
      expect(
        execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      ).toBe(result.headAfter);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
