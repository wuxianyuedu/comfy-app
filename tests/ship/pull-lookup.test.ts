// ship 的取数判据（原 `tests/ship.test.ts` 第四批分片，用例体逐行搬移、不重排）：PR 查询：分支 / 已合并 / 落地两档 / 缺键三态。
import { describe, expect, it } from "vitest";
import { classifyIsMerged, readPullVerdict } from "../../scripts/ship/ship-core.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";
import {
  findLandedPull,
  findMergedPullForBranch,
  findMergedPullForHeadSha,
} from "../../scripts/ship/ship-scan.mjs";
import { findMergedPullProofs } from "../../scripts/ship/ship-close.mjs";

const H = "#";

describe("findMergedPullForBranch：这条分支是不是已有已合并的历史 PR（那次改动）", () => {
  it("head.ref 同名且 is_merged 为真 ⇒ 命中那条 PR 号", () => {
    const closed = {
      data: [
        {
          number: 3640,
          state: "closed",
          is_merged: true,
          head: { ref: "refs/heads/fix/3632-io-panel", sha: "c5ced5fd" },
        },
      ],
    };
    expect(findMergedPullForBranch(closed, "fix/3632-io-panel")).toBe(3640);
  });

  it("三条反面各拦一种：关了没合 / 缺键 / 别的分支名都不算", () => {
    const closed = {
      data: [
        { number: 1, is_merged: false, head: { ref: "refs/heads/feat/x" } },
        { number: 2, state: "closed", head: { ref: "refs/heads/feat/x" } },
        { number: 3, is_merged: true, head: { ref: "refs/heads/feat/y" } },
      ],
    };
    expect(findMergedPullForBranch(closed, "feat/x")).toBeNull();
    expect(findMergedPullForBranch(closed, "feat/y")).toBe(3);
    expect(findMergedPullForBranch(closed, "feat/none")).toBeNull();
    expect(findMergedPullForBranch(closed, "")).toBeNull();
    expect(findMergedPullForBranch(null, "feat/x")).toBeNull();
  });
});

describe("findLandedPull：两档命中分开报 kind（sha 强证据 / ref 弱证据，那次改动）", () => {
  const okJson = (body: string): FakeResult => ({
    status: 0,
    stdout: body,
    stderr: "",
    error: null,
  });

  function scanIo(pages: Array<string>) {
    const calls: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): FakeResult => {
      calls.push(args.join(" "));
      const page = Number(/--page (?<page>\d+)/.exec(args.join(" "))?.groups?.["page"] ?? "1");
      return okJson(pages[page - 1] ?? '{"status":200,"data":[]}');
    };
    return { run, calls };
  }

  it("sha 命中 ⇒ kind=sha（比同页的 ref 命中优先）", () => {
    const f = scanIo([
      '{"status":200,"data":[{"number":7,"is_merged":true,"head":{"ref":"refs/heads/fix/a","sha":"dd16f7ec"}}]}',
    ]);
    const landed = findLandedPull({
      run: f.run,
      slug: "o/r",
      headSha: "dd16f7ec",
      branch: "fix/a",
    });
    expect(landed).toMatchObject({ prNumber: 7, kind: "sha", unknownPr: null, ran: true });
  });

  it("sha 对不上但同名分支有已合并历史 PR ⇒ kind=branch（那次改动 的那一形）", () => {
    const f = scanIo([
      '{"status":200,"data":[{"number":3640,"is_merged":true,"head":{"ref":"refs/heads/fix/a","sha":"c5ced5fd"}}]}',
    ]);
    const landed = findLandedPull({
      run: f.run,
      slug: "o/r",
      headSha: "3ea02903",
      branch: "fix/a",
    });
    expect(landed).toMatchObject({ prNumber: 3640, kind: "branch" });
  });

  it("closed 清单取不到 ⇒ ran=false（未判定，不撤销建 PR）", () => {
    const run = (_cmd: string, _args: Array<string>): FakeResult => ({
      status: 1,
      stdout: "boom",
      stderr: "",
      error: null,
    });
    const landed = findLandedPull({ run, slug: "o/r", headSha: "dd16f7ec", branch: "fix/a" });
    expect(landed).toMatchObject({ prNumber: null, kind: null, ran: false });
  });
});

describe("readPullVerdict：字段缺省时不抛，缺键走 unknown 三态（那次改动）", () => {
  it("缺 data / 缺字段都归一到安全默认", () => {
    expect(readPullVerdict(null)).toEqual({
      number: null,
      mergeableState: "unknown",
      blockedOn: "",
      isMerged: false,
      isMergedTri: "unknown",
      state: "unknown",
      /* squash 标题那一格（那次改动）要读的字段：缺省同样是安全默认（空串 ⇒
       * 推导退回 branch-first），不是 undefined 漏到标题里。 */
      title: "",
      /* 标题与 diffstat 的区间基线（那次改动）：`base.ref` 缺键给空串 ——
       * 调用方按「目标分支取不到」退回 upstream，不猜成主干。 */
      baseBranch: "",
      /* 源分支头的 sha（那次改动，--status 按 sha 归属 build 用）：缺键同样
       * 给空串 —— 调用方按「归属不了」处理，不猜 HEAD。 */
      headSha: "",
      /* 源分支名（--status 清单截断时按它核对落盘读数那条 PR）：缺键给空串。 */
      headBranch: "",
      /* 目标分支头的 sha（那次改动，「这枚 PR 还有没有内容」要拿它取 base 侧内容）：
       * 缺键给空串 ⇒ 调用方按「没有 base 读数」收，不猜 HEAD。 */
      baseSha: "",
      /* 平台「是否在 PR 详情里带了文件差异片段」：缺键按 false —— 差异不在手上时
       * 那格只能落 unknown，不冒充「零内容」。 */
      hasPatches: false,
    });
    expect(
      readPullVerdict({
        data: { number: 2027, is_merged: true, mergeable_state: "mergeable" },
      }).isMerged,
    ).toBe(true);
  });
});

describe("那次改动：is_merged / state 缺键三态分型（缺键 ≠ false）", () => {
  /* 平台应答间歇缺 is_merged / state 键：`=== true` 会把「没取到」读成「未合并 /
   * 没关成」。四种夹具：缺键、null、两键都在但值不同、确认真假值 —— 分型只有
   * merged / not_merged / unknown 三档，缺键一律 unknown 并给退 5 READOUT_MISSING。 */
  it("classifyIsMerged：true / false 确认值；缺键、null、非布尔 ⇒ unknown（不按 false）", () => {
    expect(classifyIsMerged(true)).toBe("merged");
    expect(classifyIsMerged(false)).toBe("not_merged");
    expect(classifyIsMerged(undefined)).toBe("unknown");
    expect(classifyIsMerged(null)).toBe("unknown");
    expect(classifyIsMerged("yes")).toBe("unknown");
    /* 两者都在但值不同：判读只认 is_merged 原值，不认状态词。 */
    expect(readPullVerdict({ data: { is_merged: true, state: "open" } }).isMergedTri).toBe(
      "merged",
    );
    expect(readPullVerdict({ data: { is_merged: false, state: "closed" } }).isMergedTri).toBe(
      "not_merged",
    );
    expect(readPullVerdict({ data: { state: "closed" } }).isMergedTri).toBe("unknown");
  });

  /* 走 main() 整链的三格（落地守卫 / 合并后回读 / 关单回读）依赖 fake + proofRoot，
   * 嵌在下方 main() 那一组里（同名 describe「那次改动 …走 main() 整链的三格」）。 */
  it("关单证明扫描：标题点名目标单子而那条 PR 的 is_merged 为 null ⇒ unknown 出口指到那条 PR", () => {
    /* 纯函数层：findMergedPullProofs 的 unknown 出口（缺键不是「没证明」）。 */
    const run = () => ({
      status: 0,
      stdout: `{"status":200,"data":[{"number":3101,"is_merged":null,"title":"fix(x): 那笔 (${H}3059)"}]}`,
      stderr: "",
      error: null,
    });
    const out = findMergedPullProofs({ run, slug: "a/b", numbers: [3059], pages: 1 });
    expect(out.proofs.size).toBe(0);
    expect(out.unknown.get(3059)).toEqual({ prNumber: 3101 });
    /* 确认假值照旧只是「没证明」，不进 unknown。 */
    const runFalse = () => ({
      status: 0,
      stdout:
        '{"status":200,"data":[{"number":3101,"is_merged":false,"title":`fix(x): 那笔 (${H}3059)`}]}',
      stderr: "",
      error: null,
    });
    const outFalse = findMergedPullProofs({
      run: runFalse,
      slug: "a/b",
      numbers: [3059],
      pages: 1,
    });
    expect(outFalse.proofs.size).toBe(0);
    expect(outFalse.unknown.size).toBe(0);
  });

  it("findMergedPullForHeadSha：sha 相同而 is_merged 缺键 ⇒ 不命中、经 sink 报 unknownPr", () => {
    const sink: { unknownPr?: number | null } = {};
    expect(
      findMergedPullForHeadSha({ data: [{ number: 55, head: { sha: "aaa" } }] }, "aaa", sink),
    ).toBeNull();
    expect(sink.unknownPr).toBe(55);
    /* null 同型；确认 false 则不报 unknown（那是确凿的「没合」）。 */
    const sink2: { unknownPr?: number | null } = {};
    expect(
      findMergedPullForHeadSha(
        { data: [{ number: 56, is_merged: null, head: { sha: "aaa" } }] },
        "aaa",
        sink2,
      ),
    ).toBeNull();
    expect(sink2.unknownPr).toBe(56);
    const sink3: { unknownPr?: number | null } = {};
    expect(
      findMergedPullForHeadSha(
        { data: [{ number: 57, is_merged: false, head: { sha: "aaa" } }] },
        "aaa",
        sink3,
      ),
    ).toBeNull();
    expect(sink3.unknownPr).toBeUndefined();
  });
});
