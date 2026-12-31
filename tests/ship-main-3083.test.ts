import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { fake, overrideRun, proofRoot, type MainFakeResult } from "./helpers/ship-main-fixtures";
import { CODE } from "../scripts/ship/ship-core.mjs";
import { conflictFiles, reportStage } from "../scripts/ship/ship-stage.mjs";
import { main } from "../scripts/ship/ship.mjs";

describe("main()：用注入的假执行者钉住「哪些命令真的会被跑」", () => {
  describe("ISSUE \u00233083：阶段化进度输出 —— 「走到哪了」每一格都有身份", () => {
    /* 进度（▶ 走到哪）与退码（结论：exit N 是哪一类）是两套信息：这一组钉的是
     * 前者 —— 每一格至少一条「阶段名 + 关键身份」的结构化行，且身份取自**平台回读**
     * （PR 标题、合并 sha、issue state），不是本地推的。形状唯一出处 `ship-stage.mjs`。 */
    const GET_PULL_TITLED =
      '{"status":200,"data":{"number":777,"title":"fix(ship): 阶段进度 (\u00233083)","state":"open","mergeable_state":"mergeable","is_merged":true}}';
    const ISSUE_CLOSED =
      '{"status":200,"data":{"state":"closed","state_reason":"completed","closed_at":"2026-11-03T01:02:03.000Z","body":"x"}}';

    it("整链：预检 → 推送 → 复用 PR → 等 CI → 合并 → 关单 → 清分支，每格一条带身份的阶段行", async () => {
      const { tmpRoot, gitDir } = proofRoot("stages-chain");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true, branchSubjects: ["fix(ship): 阶段进度 (\u00233083)"] });
        const run = overrideRun(base, {
          "get-pull": GET_PULL_TITLED,
          "update-issue": '{"status":200,"data":{}}',
          "get-issue": ISSUE_CLOSED,
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--merge", "--clean-branch", "--close-issue"],
        });
        expect(code).toBe(CODE.GREEN);
        const all = heard.join("\n");
        expect(all).toContain(
          "[ship] ▶ 预检通过 | branch=feat/x | sha=d02ec963 | repo=moon-read/comfy-app-t3 | 碎片=1 份",
        );
        expect(all).toContain("[ship] ▶ 分支推送 | branch=feat/x | remote=cnb | sha=d02ec963");
        /* 标题是**平台回读**的（get-pull 那份），不是 branch-first 本地推导的。 */
        expect(all).toContain(
          "[ship] ▶ 复用 PR | pr=777 | title=fix(ship): 阶段进度 (\u00233083) | state=open",
        );
        expect(all).toContain("[ship] ▶ 等 CI | build=cnb-267-1k5h0qvib | sha=d02ec963 | pr=777");
        expect(all).toContain(
          "[ship] ▶ 合并 | pr=777 | form=squash | sha=906bce4c | target=master",
        );
        expect(all).toContain(
          "[ship] ▶ 关单 | issue=3083 | state=closed | state_reason=completed | closed_at=2026-11-03T01:02:03.000Z",
        );
        expect(all).toContain("[ship] ▶ 清分支 | branch=feat/x | remote=已删 | local=已删");
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("新建 PR 那一格同样报「新建 PR」与平台回读的标题", async () => {
      const { tmpRoot, gitDir } = proofRoot("stages-create");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true });
        const run = overrideRun(base, {
          "--state open": '{"status":200,"data":[]}',
          "post-pull": '{"status":201,"data":{"number":3001}}',
          "get-pull":
            '{"status":200,"data":{"number":3001,"title":"新建的 PR 标题","state":"open","mergeable_state":"mergeable","is_merged":false}}',
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--no-wait"],
        });
        expect(code).toBe(CODE.GREEN);
        expect(heard.join("\n")).toContain(
          "[ship] ▶ 新建 PR | pr=3001 | title=新建的 PR 标题 | state=open",
        );
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("冲突中断：退 3，报 PR 号 + 冲突面文件（merge-tree 只读探测）+「平台不会跑 CI」", async () => {
      const { tmpRoot, gitDir } = proofRoot("stages-conflict");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true });
        const run = (cmd: string, args: Array<string>): MainFakeResult => {
          const key = args.join(" ");
          if (cmd === "cnb" && key.includes("get-pull")) {
            return {
              status: 0,
              stdout:
                '{"status":200,"data":{"number":777,"title":"冲突的那条 PR","state":"open","mergeable_state":"conflict","blocked_on":"code_conflict","is_merged":false}}',
              stderr: "",
              error: null,
            };
          }
          if (cmd === "git" && key.includes("merge-tree")) {
            /* 两个调用点问的是**同一个命令的两种形态**，答的却是两件事：
             *   · 合并态复算（ISSUE ＃5560）：`merge-tree --write-tree <基线> HEAD` ——
             *     它问「合并态那棵树造不造得出」；这里答「造得出」；
             *   · 冲突面探测（`ship-stage.mjs`）：同一个命令 + `--name-only`（还带
             *     `-c core.quotePath=false`）—— 它问「哪些文件在打架」；这里答 2 个。
             * 真实形状：退 1 = 有冲突；stdout = tree OID + 逐行文件名 + 空行 + informational。 */
            return args[0] === "merge-tree"
              ? {
                  status: 0,
                  stdout: `${"c".repeat(40)}\n`,
                  stderr: "",
                  error: null,
                }
              : {
                  status: 1,
                  stdout:
                    "a6348597d63a8c5d94c0f1b98f20da0aebce55c6\nsrc/a.ts\nsrc/b.ts\n\nAuto-merging src/a.ts\nCONFLICT (content): Merge conflict in src/a.ts\n",
                  stderr: "",
                  error: null,
                };
          }
          return base.run(cmd, args);
        };
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: [],
        });
        expect(code).toBe(CODE.CONFLICT);
        const all = heard.join("\n");
        expect(all).toContain("[ship] ▶ 复用 PR | pr=777 | title=冲突的那条 PR | state=open");
        expect(all).toContain(
          "[ship] ▶ 冲突 | pr=777 | base=cnb/master | blocked_on=code_conflict | files=2 个",
        );
        /* 冲突面逐文件一行、不截断 —— 解冲突的人按这份清单逐个开文件。 */
        expect(all).toContain("[ship]   冲突文件：src/a.ts");
        expect(all).toContain("[ship]   冲突文件：src/b.ts");
        expect(all).toContain("平台不会为这条 PR 派生 CI");
        expect(all).toContain("git fetch cnb && git merge cnb/master");
        /* 冲突当场收口：build 列表一眼都不该再拉。 */
        expect(base.calls.some((c) => c.includes("get-build-logs"))).toBe(false);
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("关单失败分支：回读 state 不是 closed ⇒ 红，阶段行照实报 state=open", async () => {
      const { tmpRoot, gitDir } = proofRoot("stages-close-red");
      try {
        const heard: Array<string> = [];
        const base = fake({ chain: true, branchSubjects: ["fix(ship): 阶段进度 (\u00233083)"] });
        const run = overrideRun(base, {
          "get-pull": GET_PULL_TITLED,
          "update-issue": '{"status":200,"data":{}}',
          "get-issue": '{"status":200,"data":{"state":"open"}}',
        });
        const code = await main({
          root: tmpRoot,
          run,
          log: (s: string) => heard.push(s),
          probeCnb: () => true,
          resolveGitDir: () => gitDir,
          env: {},
          args: ["--merge", "--close-issue"],
        });
        expect(code).toBe(CODE.RED);
        const all = heard.join("\n");
        expect(all).toContain("[ship] ▶ 关单 | issue=3083 | state=open | state_reason=(无)");
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });

    it("reportStage：空值不落（不许出现 `title=` 这种占位冒充读数）", () => {
      const lines: Array<string> = [];
      reportStage((s: string) => lines.push(s), "阶段", {
        a: 1,
        b: "",
        c: null,
        d: undefined,
        e: "x",
      });
      expect(lines).toEqual(["[ship] ▶ 阶段 | a=1 | e=x"]);
    });

    it("conflictFiles：按真实形状三段分型 —— 退 1 取名字段、退 0 是干净合并、其余才是探测不到", () => {
      expect(
        conflictFiles({
          run: (_cmd: string, _args: Array<string>): MainFakeResult => {
            throw new Error("基线缺时不许发这一问");
          },
          baseRef: null,
        }),
      ).toBeNull();
      /* 老 git 没有 --write-tree / 基线缺：退 128/129 才是「探测不到」（退 1 是冲突本身）。 */
      expect(
        conflictFiles({
          run: () => ({ status: 129, stdout: "", stderr: "老 git 没有 --write-tree", error: null }),
          baseRef: "cnb/master",
        }),
      ).toBeNull();
      /* 冲突的真实形状：首行 tree OID 不是文件名，名字段到空行为止（空行后是 Auto-merging 那段）。 */
      expect(
        conflictFiles({
          run: () => ({
            status: 1,
            stdout:
              "a6348597d63a8c5d94c0f1b98f20da0aebce55c6\na.ts\nb.ts\n\nAuto-merging a.ts\nCONFLICT (content): Merge conflict in a.ts\n",
            stderr: "",
            error: null,
          }),
          baseRef: "cnb/master",
        }),
      ).toEqual(["a.ts", "b.ts"]);
      /* 退 0 = 干净合并，stdout 只有 OID —— 把 OID 当冲突文件念出来就是「冲突文件：a634…」（实测踩到）。 */
      expect(
        conflictFiles({
          run: () => ({
            status: 0,
            stdout: "1c1314c5e4d742ffb86dfc50e8fe7742e6282ae9\n",
            stderr: "",
            error: null,
          }),
          baseRef: "cnb/master",
        }),
      ).toEqual([]);
      /* 退 1 而 stdout 空：形状对不上，不猜。 */
      expect(
        conflictFiles({
          run: () => ({ status: 1, stdout: "", stderr: "", error: null }),
          baseRef: "cnb/master",
        }),
      ).toBeNull();
    });
  });
});
