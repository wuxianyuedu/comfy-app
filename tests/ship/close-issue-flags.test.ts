// ship 的取数判据（原 `tests/ship.test.ts` 第二批分片，用例体逐行搬移、不重排）：--as-merged 凭据、--allow-staged 执行者、--close-issue 收号、两条通道、pullTitleBody、findMergedPullProofs。
import { describe, expect, it } from "vitest";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";
import { parseArgs, parseIssueNumberToken } from "../../scripts/ship/ship-args.mjs";
import {
  decideCloseIssue,
  fetchPullMergeProof,
  findMergedPullProofs,
  pullTitleBody,
} from "../../scripts/ship/ship-close.mjs";
import { main } from "../../scripts/ship/ship.mjs";

const H = "#";

describe("那次改动 --as-merged：凭据由人点名，合并与否仍由平台回读", () => {
  it("fetchPullMergeProof：三态之外还认得「标题尾数是 PR 号」那一坑", () => {
    const ok = (data: unknown): FakeResult => ({
      status: 0,
      stdout: JSON.stringify({ status: 200, data }),
      stderr: "",
      error: null,
    });
    const base = { run: () => ok({}), slug: "org/repo", prNumber: 2487 };
    expect(
      fetchPullMergeProof({
        ...base,
        run: () => ok({ is_merged: true, title: `fix(x): … (${H}2487)` }),
      }),
    ).toEqual({
      state: "merged",
      title: "fix(x): …",
      prNumber: 2487,
    });
    expect(fetchPullMergeProof({ ...base, run: () => ok({ is_merged: false }) }).state).toBe(
      "not-merged",
    );
    /* 「回读里没有 is_merged 那一格」不能读成 false：那是没有结论，不是前提被推翻。 */
    expect(fetchPullMergeProof({ ...base, run: () => ok({ title: "x" }) }).state).toBe(
      "unreadable",
    );
    expect(
      fetchPullMergeProof({
        ...base,
        run: () => ({ status: 0, stdout: "boom", stderr: "", error: null }),
      }).state,
    ).toBe("unreadable");
  });

  it("parseArgs：两种写法共用一处；不像号与重复都进 bad，不静默收下", () => {
    expect(parseArgs(["--as-merged", "2487"]).asMerged).toBe(2487);
    expect(parseArgs(["--as-merged=2487"]).asMerged).toBe(2487);
    expect(parseArgs(["--as-merged", `${H}2487`]).asMerged).toBe(2487);
    expect(parseArgs(["--as-merged", "标题粘错了"]).asMergedBad).toEqual(["标题粘错了"]);
    expect(parseArgs(["--as-merged"]).asMergedBad).toEqual(["(缺号)"]);
    /* 个位数不进（`parseIssueNumberToken` 的下限是 2 位）：把 `--as-merged 7` 读成
     * 「存在第 7 号 PR」比多问一句贵。*/
    expect(parseArgs(["--as-merged=7"]).asMergedBad).toEqual(["7"]);
    expect(parseArgs(["--as-merged=2487", "--as-merged=2489"]).asMergedBad).toEqual([
      `重复的 --as-merged（前一条 ${H}2487）`,
    ]);
    expect(parseArgs(["--as-merged=2487", "--as-merged=2489"]).asMerged).toBe(2487);
    expect(parseArgs([]).asMerged).toBeNull();
  });

  it("`--as-merged` 没带 `--close-issue` ⇒ 退 2：它没有执行者，不能留一句沉默", async () => {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "cnb" && args[0] === "--version") {
        return { status: 0, stdout: "1.15.25", stderr: "", error: null };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const code = await main({
      args: ["--as-merged", "2487"],
      env: {},
      run,
      log: (l: string) => log.push(l),
    });
    expect(code).toBe(CODE.NOT_RUN);
    expect(log.join("\n")).toContain("没有任何执行者");
    /* 这一格一次写动作都不该发：它连「要关哪张」都还没拿到。 */
    expect(calls.filter((c) => /update-issue|merge-pull|git push|git commit/.test(c))).toEqual([]);
  });
});

describe("那次改动 --allow-staged 没有 --add 时没有执行者：当场点名，不留一句沉默", () => {
  it("只给 --allow-staged ⇒ 退 2，且一条 git / cnb 写动作都不发", async () => {
    const calls: Array<string> = [];
    const log: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      calls.push([cmd, ...args].join(" "));
      if (cmd === "cnb" && args[0] === "--version") {
        return { status: 0, stdout: "1.15.25", stderr: "", error: null };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    const code = await main({
      args: ["--message-file", ".git/msg.txt", "--allow-staged"],
      env: {},
      run,
      log: (l: string) => log.push(l),
    });
    expect(code).toBe(CODE.NOT_RUN);
    const line = log.join("\n");
    expect(line).toContain("--allow-staged 是给 --add 那一格放行用的");
    /* 两条出口都要在话术里：点名该带的、或干脆不带这枚（那条路本来由调用方负责暂存面）。 */
    expect(line).toContain("--add <路径>");
    expect(calls.filter((c) => /git (?:commit|push|add)/.test(c))).toEqual([]);
  });
});

describe("那次改动 --close-issue 收号：三种写法都认，不像号的 token 当场点名", () => {
  it("裸旗标保持今天的行为：号从标题取，一个 token 都不收", () => {
    const o = parseArgs(["--close-issue"]);
    expect(o.closeIssue).toBe(true);
    expect(o.closeIssueNumbers).toEqual([]);
    expect(o.closeIssueBad).toEqual([]);
  });

  it("空格分隔：2179 / 那次改动 / 多个号；后面的旗标不被吞掉", () => {
    expect(parseArgs(["--close-issue", "2179"]).closeIssueNumbers).toEqual([2179]);
    expect(parseArgs(["--close-issue", `${H}2179`]).closeIssueNumbers).toEqual([2179]);
    const many = parseArgs(["--close-issue", "2179", "2186", "--clean-branch"]);
    expect(many.closeIssueNumbers).toEqual([2179, 2186]);
    expect(many.cleanBranch).toBe(true);
  });

  it("等号写法：逗号与空白都切开", () => {
    expect(parseArgs(["--close-issue=2179,2186"]).closeIssueNumbers).toEqual([2179, 2186]);
    expect(parseArgs([`--close-issue=${H}2179 2186`]).closeIssueNumbers).toEqual([2179, 2186]);
  });

  it("不像号 ⇒ 记进 bad 并**停手**，不吞后面的旗标", () => {
    const o = parseArgs(["--close-issue", "abc", "--merge"]);
    expect(o.closeIssueBad).toEqual(["abc"]);
    expect(o.closeIssueNumbers).toEqual([]);
    expect(o.merge).toBe(true);
  });

  it("负控制：单个数字不像号（那是打错，不是一张一号单子）", () => {
    expect(parseArgs(["--close-issue", "1"]).closeIssueBad).toEqual(["1"]);
    expect(parseIssueNumberToken("2179")).toBe(2179);
    expect(parseIssueNumberToken(`${H}2179`)).toBe(2179);
    expect(parseIssueNumberToken("#")).toBeNull();
  });
});

describe("那次改动 两条通道：前提不同，落地证明是同一条线", () => {
  it("本轮已验真 ⇒ 标题号 + 人点名的号并集去重，来源分开标", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: `fix(a): 一格 (${H}2070)`,
      explicit: [2070, 2179],
    });
    expect(d.act).toBe(true);
    expect(d.numbers).toEqual([2070, 2179]);
    expect(d.sources.get(2070)).toContain("本轮");
    expect(d.sources.get(2179)).toContain("人点名");
  });

  it("本轮没合并 + 查得到落地证明 ⇒ 只关查得到的那张", () => {
    const proofs = new Map([[2179, { prNumber: 2182, title: `fix(ci): 四条判据 (${H}2179)` }]]);
    const d = decideCloseIssue({
      requested: true,
      landedVerified: false,
      title: "",
      explicit: [2179, 2200],
      proofs,
      proofScanned: 12,
    });
    expect(d.act).toBe(true);
    expect(d.numbers).toEqual([2179]);
    expect(d.unproven).toEqual([2200]);
    expect(d.sources.get(2179)).toContain(`${H}2182`);
  });

  it("本轮没合并 + 查不到 ⇒ 2，话术是「不构成结论」，**不含「手动」**", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: false,
      title: "",
      explicit: [2179],
      proofs: new Map(),
      proofScanned: 40,
    });
    expect(d.act).toBe(false);
    expect(d.code).toBe(CODE.NOT_RUN);
    expect(d.unproven).toEqual([2179]);
    expect(d.reason).toContain("最近 40");
    expect(d.reason).not.toContain("手动");
  });

  it("取不到那份列表 ⇒ 2（不是 0），也不念成「查不到」", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: false,
      title: "",
      explicit: [2179],
      proofRan: false,
    });
    expect(d.code).toBe(CODE.NOT_RUN);
    expect(d.reason).toContain("没有结论");
    expect(d.reason).not.toContain("查不到");
  });
});

describe("那次改动 pullTitleBody：先剥掉平台追加的 PR 尾数，再提号", () => {
  it("只剥末尾那个 (#PR号)，中间的 (#单号) 原样留着", () => {
    expect(pullTitleBody(`fix(a): 一格 (${H}2070) (${H}2182)`, 2182)).toBe(
      `fix(a): 一格 (${H}2070)`,
    );
    expect(pullTitleBody(`fix(a): 一格 (${H}2070)`, 2182)).toBe(`fix(a): 一格 (${H}2070)`);
  });

  it("负控制：PR 号不是纯数字 ⇒ 原样返回（不拿别人的输入去构造正则）", () => {
    expect(pullTitleBody(`x (${H}1)`, "1)(.*")).toBe(`x (${H}1)`);
  });
});

describe("那次改动 findMergedPullProofs：只认 is_merged，先剥尾数再找号", () => {
  function io(pages: Array<Array<unknown>>, opts: { fail?: boolean } = {}) {
    const calls: Array<string> = [];
    const run = (_c: string, args: Array<string>): FakeResult => {
      calls.push(args.join(" "));
      if (opts.fail === true) {
        return { status: 9, stdout: "", stderr: "", error: null };
      }
      const page = Number(args[args.indexOf("--page") + 1]);
      const data = pages[page - 1] ?? [];
      return {
        status: 0,
        stdout: JSON.stringify({ status: 200, data }),
        stderr: "",
        error: null,
      };
    };
    return { run, calls };
  }

  it("命中：那条已合并 PR 的标题本体里真有这个号", () => {
    const f = io([
      [
        {
          number: 2182,
          is_merged: true,
          title: `fix(ci): 四条判据 (${H}2179) (${H}2182)`,
        },
        { number: 2170, is_merged: false, title: `没合的 PR (${H}2199)` },
      ],
    ]);
    const r = findMergedPullProofs({
      run: f.run,
      slug: "o/r",
      numbers: [2179],
    });
    expect(r.ran).toBe(true);
    expect(r.scanned).toBe(1);
    expect(r.proofs.get(2179)).toEqual({
      prNumber: 2182,
      title: `fix(ci): 四条判据 (${H}2179)`,
    });
  });

  it("负控制：PR 自己的号不能被当成单子号", () => {
    const f = io([[{ number: 2179, is_merged: true, title: `chore(x): 没有单子 (${H}2179)` }]]);
    expect(findMergedPullProofs({ run: f.run, slug: "o/r", numbers: [2179] }).proofs.size).toBe(0);
  });

  it("命中：标题本体是全角括号认领也算（那次改动 的 --close-issue <n> 补关通道）", () => {
    const f = io([
      [
        {
          number: 3335,
          is_merged: true,
          title: `fix(gates): aborted 话术按成因分三态，runPnpmSync 带出 signal（${H}3332） (${H}3335)`,
        },
      ],
    ]);
    const r = findMergedPullProofs({ run: f.run, slug: "o/r", numbers: [3332] });
    expect(r.ran).toBe(true);
    // 剥掉平台拼的半角 PR 尾数后，标题本体的全角认领（那次改动）被认出。
    expect(r.proofs.get(3332)).toEqual({
      prNumber: 3335,
      title: `fix(gates): aborted 话术按成因分三态，runPnpmSync 带出 signal（${H}3332）`,
    });
  });

  it("负控制：没合并的那条即便标题里有号也不算证明", () => {
    const f = io([[{ number: 2170, is_merged: false, title: `fix(a): 一格 (${H}2179)` }]]);
    expect(findMergedPullProofs({ run: f.run, slug: "o/r", numbers: [2179] }).proofs.size).toBe(0);
  });

  it("负控制：标题里**裸写**那个号不算落地证明（认领形态才算，那次改动）", () => {
    /* 「那条 PR 顺手修了 那次改动 的邻居」是描述，不是「它把 那次改动 做完了」的声明。
     * 这一格与 `decideCloseIssue` 那条同源，但它是**另一条通道**（按标题反查证明），
     * 只钉住关单那一刀会留下这条：推定来源还在，只是没人用它关过。 */
    const f = io([[{ number: 2184, is_merged: true, title: `fix(ci): 顺带修 ${H}2179 的邻居` }]]);
    const r = findMergedPullProofs({
      run: f.run,
      slug: "o/r",
      numbers: [2179],
    });
    expect(r.proofs.has(2179)).toBe(false);
    /* 扫过与否是另一件事：这一条**跑到过**平台、也数到了那条已合并 PR，
     * 只是它不构成证明（「没证明」与「没查」在两处出口里各说各的话）。 */
    expect(r.ran).toBe(true);
    expect(r.scanned).toBe(1);
  });

  it("cnb 取不到 ⇒ ran=false（不构成结论），且不往下翻页", () => {
    const f = io([[]], { fail: true });
    const r = findMergedPullProofs({
      run: f.run,
      slug: "o/r",
      numbers: [2179],
    });
    expect(r.ran).toBe(false);
    expect(f.calls.length).toBe(1);
  });
});
