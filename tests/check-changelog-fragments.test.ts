/**
 * CHANGELOG 碎片门禁自测（ISSUE #408「changelog 经常改动，总是冲突」）。太松 → 碎片写成什么都放行、发版并入
 * 才发现；太紧（如把 README.md 也当碎片校验）→ 成员直接删门禁。用「临时仓库 + 只放被测碎片」跑真脚本，
 * 断言「该拦的拦、不该误伤的放过」。规范：docs/standards/13-提交与-code-review.md §13.10.5
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { copyGateDeps } from "./helpers/gate-repo";

const SCRIPT = path.resolve(__dirname, "../scripts/gates/check-changelog-fragments.cjs");
const tempDirs: Array<string> = [];

/** execFileSync 抛出的失败对象：只认对象这一层，字段缺省由 `??` 兜底。 */
function isExecFailure(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/**
 * 造一个只含被测碎片的临时仓库（脚本按自身位置解析仓库根，故必须把脚本
 * 一起复制进去，否则扫的还是真实仓库 —— 那样用例会「总是通过」，等于没测）。
 */
function scanner(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), "changelog-"));
  tempDirs.push(root);
  mkdirSync(path.join(root, "scripts"), { recursive: true });
  mkdirSync(path.join(root, "scripts", "gates"), { recursive: true });
  copyFileSync(SCRIPT, path.join(root, "scripts", "gates", path.basename(SCRIPT)));
  /* 判据的结论行走 `require("./ci-log.mjs")` 的共用出口（ISSUE #2506）——
   * 临时仓库只放被测那一份时跑起来是 `Cannot find module './ci-log.mjs'`，
   * 那条红长得像「判据坏了」，实际是夹具少带一个文件。 */
  copyGateDeps(path.join(root, "scripts", "gates", path.basename(SCRIPT)));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  const run = (): { ok: boolean; output: string } => {
    try {
      return {
        ok: true,
        output: execFileSync(
          process.execPath,
          [path.join(root, "scripts", "gates", path.basename(SCRIPT))],
          { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
        ),
      };
    } catch (error) {
      const e: Record<string, unknown> = isExecFailure(error) ? error : {};
      const stdout = typeof e["stdout"] === "string" ? e["stdout"] : "";
      const stderr = typeof e["stderr"] === "string" ? e["stderr"] : "";
      return { ok: false, output: `${stdout}${stderr}` };
    }
  };
  return { root, run };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("check-changelog-fragments", () => {
  it("放过形态正确的碎片", () => {
    const { run } = scanner({
      "changelog.d/408-changelog-conflict-free.md": "## Changed\n\n- 条目正文。\n",
      "changelog.d/0-no-issue-fragment.md": "## Fixed\n\n- 条目正文。\n",
    });
    const res = run();
    expect(res.ok).toBe(true);
    expect(res.output).toContain("2 个碎片形态正确");
  });

  it("拦住只有段落标题、没有正文的空碎片", () => {
    const { run } = scanner({ "changelog.d/408-empty.md": "## Added\n" });
    const res = run();
    expect(res.ok).toBe(false);
    expect(res.output).toContain("没有条目正文");
  });

  it("拦住首行不是固定段落的碎片", () => {
    const { run } = scanner({
      "changelog.d/408-freeform.md": "# 我的改动\n\n- 条目。\n",
    });
    const res = run();
    expect(res.ok).toBe(false);
    expect(res.output).toContain("首行须是段落标题");
  });

  it("拦住文件名不带 issue 号与 slug 的碎片", () => {
    const { run } = scanner({
      "changelog.d/fix-bug.md": "## Fixed\n\n- 条目。\n",
    });
    const res = run();
    expect(res.ok).toBe(false);
    expect(res.output).toContain("<issue号>-<slug>.md");
  });

  it("不把 README.md 当碎片校验", () => {
    const { run } = scanner({
      "changelog.d/README.md": "# changelog.d\n\n说明性文档，没有段落标题。\n",
    });
    expect(run().ok).toBe(true);
  });

  it("未启用碎片目录时跳过而不是报错", () => {
    const { run } = scanner({ "CHANGELOG.md": "# 更新日志\n" });
    const res = run();
    expect(res.ok).toBe(true);
    expect(res.output).toContain("未启用碎片目录");
  });
});

describe("碎片挂号的语义边界（ISSUE #6183）", () => {
  /* 现场（PR #6137）：一份碎片挂着 `6133-…`，而它描述的修复早已由 #6124 / PR #6131
   * 在主干上落地 —— 那份文件自己在正文里写着「本分支让位那一版」。它之所以存在，
   * 是因为阶段 0 的「单子」读数被当成了「必须凑出一个号」的闸。
   *
   * 判据面不动（形态门禁只管文件名与段落，`0-` + Fixed 的出口归 `pnpm ship` 的读数）：
   * 这一格守的是**读数本身**——`0-` 是被读成 `anonymous`，不是被读成一个单号。 */
  it("`0-` 形态的碎片不产生单号，挂号的碎片才产生（#6137 那类凑号形态的读数边界）", async () => {
    const { ticketReading } = await import("../scripts/ship/ship-ticket.mjs");
    const root = mkdtempSync(path.join(tmpdir(), "ticket-reading-"));
    tempDirs.push(root);
    mkdirSync(path.join(root, "changelog.d"), { recursive: true });
    writeFileSync(
      path.join(root, "changelog.d/0-no-issue.md"),
      "## Changed\n\n- 纯说明性改动，没有诉求单。\n",
    );
    writeFileSync(path.join(root, "changelog.d/6124-relay.md"), "## Fixed\n\n- 条目。\n");
    const reading = ticketReading({
      root,
      fragments: ["changelog.d/0-no-issue.md", "changelog.d/6124-relay.md"],
    });
    expect(reading.numbers).toEqual([6124]);
    expect(reading.anonymous).toEqual(["0-no-issue.md"]);
    /* `## Changed` 不是 `## Fixed` ⇒ 不点「先立案」。纯说明性的改动正该走这条出口，
     * 而不是去占一张内容早已由别的单落地的号。 */
    expect(reading.anonymousFixed).toEqual([]);
  });
});
