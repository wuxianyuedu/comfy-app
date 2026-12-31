/**
 * 合并态复算的判据自测（ISSUE #5560）：`pnpm ship` 的阶段 0 在推送前，把
 * 「一处登记、人人改同一行」的那几份清单放到 `git merge-tree --write-tree <base> HEAD`
 * 合出来的那棵树上跑既有判据 —— #5548 的现场是「本地这棵树绿、平台合并态红」，
 * 而那一格只有平台回答得了。
 *
 * 防的错法（逐条都有用例）：
 *   ① **登记面漂**：`MERGE_STATE_GATES` 里点名的判据不存在了，或它根本不认 `--root`
 *      —— 那两种形态都会让这一格**静默退化成「读本检出」**，于是「合并态全绿」这句
 *      话就有了它拿不到的凭证；
 *   ② **假绿**：判据在真合并态上红了却念成绿（护栏②：用**真仓库 + 真树**跑一次，
 *      台账换成坏的那一版必须红）；
 *   ③ **不可测念成绿**：树造不出来 / 快照装配失败 ⇒ 必须是「没有结论」，不许退 0；
 *   ④ **不许冒充判定**：红不红只看判据自己的退出码（护栏③）。
 *
 * 真仓库那组用例只在 POSIX 上跑（造真树要 git ≥ 2.38、`tar` 在位）；
 * 形态与接线那两组用假执行者，哪台机器都跑。
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, TestRunner } from "vitest";

import {
  MERGE_STATE_GATES,
  decideMergeStateRecheck,
  formatMergeStateLine,
  mergeStateTree,
  parseRootArg,
  runMergeStateGates,
} from "../scripts/ship/ship-merge-state.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

/** 这一条用例这次**真跑了**吗（vitest 5 的 `-t` 不跳未命中用例体，见 ship.test.ts 文件头）。 */
function ranThisCase(): boolean {
  return TestRunner.getCurrentTest()?.result?.state !== "skip";
}

type FakeResult = {
  error: string | null;
  status: number;
  stderr: string;
  stdout: string;
};

const ok = (stdout: string): FakeResult => ({ status: 0, stdout, stderr: "", error: null });

describe("MERGE_STATE_GATES：登记面不许漂（护栏①）", () => {
  it("点名的判据都在盘上，而且都认 `--root`（否则这一格会静默读回本检出）", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(MERGE_STATE_GATES.length).toBeGreaterThan(0);
    for (const gate of MERGE_STATE_GATES) {
      const src = readFileSync(path.join(ROOT, gate.script), "utf8");
      expect(src).toContain("resolveGateRoot");
      expect(src).toContain("--root");
      /* 它读的清单得真在 HEAD 里 —— 否则这一格每轮都落「不可测」。 */
      expect(gate.reads.length).toBeGreaterThan(0);
      for (const rel of gate.reads) {
        const r = spawnSync("git", ["cat-file", "-e", `HEAD:${rel}`], { cwd: ROOT });
        expect(r.status).toBe(0);
      }
    }
  });

  it("只收「一处登记、人人改同一行」的清单判据：不是把全仓门禁都拉进来", () => {
    if (!ranThisCase()) {
      return;
    }
    const scripts = MERGE_STATE_GATES.map((g) => g.script);
    expect(scripts).toContain("scripts/gates/check-ts-nocheck-ledger.cjs");
    expect(scripts).toContain("scripts/gates/check-gate-thresholds.cjs");
    /* 重档（要起 vitest / 要 node_modules 的）不进这一格 —— 它每轮 ship 都要跑。 */
    for (const s of scripts) {
      expect(s.startsWith("scripts/gates/")).toBe(true);
      expect(s.endsWith(".cjs")).toBe(true);
    }
  });
});

describe("decideMergeStateRecheck / formatMergeStateLine：读数形状只有一处", () => {
  it("dry-run 与取不到基线 ⇒ 不跑，并说清为什么没有对象", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(decideMergeStateRecheck({ dryRun: true, baseRef: "origin/master" }).run).toBe(false);
    expect(decideMergeStateRecheck({ dryRun: true, baseRef: "origin/master" }).why).toContain(
      "--dry-run",
    );
    const noBase = decideMergeStateRecheck({ dryRun: false, baseRef: null });
    expect(noBase.run).toBe(false);
    expect(noBase.why).toContain("基线");
    expect(decideMergeStateRecheck({ dryRun: false, baseRef: "origin/master" })).toEqual({
      run: true,
      why: null,
    });
  });

  it("三形：没跑 / 不可测 / 全绿 / 红 —— 不可测绝不念成绿，红的下一动作点名合并", () => {
    if (!ranThisCase()) {
      return;
    }
    expect(
      formatMergeStateLine({
        failures: 0,
        total: 0,
        ms: 0,
        skippedLine: "旗标关",
        why: null,
        base: "origin/master",
      }),
    ).toContain("没跑（旗标关）");
    const unmeasurable = formatMergeStateLine({
      failures: 0,
      total: 0,
      ms: 0,
      skippedLine: null,
      why: "老 git",
      base: "origin/master",
    });
    expect(unmeasurable).toContain("不可测");
    expect(unmeasurable).toContain("没有结论");
    expect(unmeasurable).not.toContain("全绿");
    const green = formatMergeStateLine({
      failures: 0,
      total: 2,
      ms: 1200,
      skippedLine: null,
      why: null,
      base: "origin/master",
    });
    expect(green).toContain("2 条判据在 origin/master ⊕ HEAD 上全绿");
    const red = formatMergeStateLine({
      failures: 1,
      total: 2,
      ms: 1500,
      skippedLine: null,
      why: null,
      base: "origin/master",
    });
    expect(red).toContain("1/2 条红");
    expect(red).toContain("git merge origin/master");
  });
});

describe("mergeStateTree / runMergeStateGates：结论只来自判据自己的退出码（护栏③）", () => {
  const TREE = "a".repeat(40);

  it("干净合并 ⇒ 取首行 tree OID；冲突 ⇒ 不可测且点出冲突（不许当成「红」）", () => {
    if (!ranThisCase()) {
      return;
    }
    const clean = mergeStateTree(() => ok(`${TREE}\n`), { baseRef: "origin/master" });
    expect(clean).toEqual({ ok: true, tree: TREE });
    const conflict = mergeStateTree(
      () => ({ status: 1, stdout: `${TREE}\nsrc/a.ts\n`, stderr: "", error: null }),
      { baseRef: "origin/master" },
    );
    expect(conflict.ok).toBe(false);
    expect(conflict.ok === false ? conflict.why : "").toContain("冲突");
    const old = mergeStateTree(
      () => ({ status: 129, stdout: "", stderr: "unknown option", error: null }),
      { baseRef: "origin/master" },
    );
    expect(old.ok).toBe(false);
    expect(old.ok === false ? old.why : "").toContain("2.38");
  });

  it("红不短路：两条都跑，各自的原话都转发；退出码原样带出", () => {
    if (!ranThisCase()) {
      return;
    }
    const calls: Array<string> = [];
    const relayed: Array<string> = [];
    const logs: Array<string> = [];
    const statuses: Record<string, number> = {
      "scripts/gates/check-ts-nocheck-ledger.cjs": 1,
      "scripts/gates/check-gate-thresholds.cjs": 1,
    };
    const run = (cmd: string, args: Array<string>): FakeResult => {
      const key = [cmd, ...args].join(" ");
      calls.push(key);
      const script = args[0] ?? "";
      return {
        status: statuses[script] ?? 0,
        stdout: `${script} 的红读数`,
        stderr: "",
        error: null,
      };
    };
    const out = runMergeStateGates({
      gates: MERGE_STATE_GATES,
      dir: "/tmp/whatever",
      run,
      relay: (r) => relayed.push(r.stdout),
      log: (l) => logs.push(l),
      now: (() => {
        let t = 0;
        return () => (t += 700);
      })(),
    });
    expect(out.failures.length).toBe(2);
    expect(out.okCount).toBe(0);
    expect(calls.length).toBe(2);
    expect(relayed.length).toBe(2);
    /* `--root <dir>` 是唯一输入面：判据必须被指到那棵树上，一个字节都不是本检出。 */
    for (const c of calls) {
      expect(c).toContain(" --root /tmp/whatever");
    }
    expect(out.ms).toBeGreaterThan(0);
  });

  it("全绿 ⇒ 无失败、不转发输出（绿不刷屏）", () => {
    if (!ranThisCase()) {
      return;
    }
    const relayed: Array<string> = [];
    const out = runMergeStateGates({
      gates: MERGE_STATE_GATES,
      dir: "/tmp/whatever",
      run: () => ok(""),
      relay: (r) => relayed.push(r.stdout),
      /* 绿的那一跑不该有任何一行输出 —— 下面断言的就是这一点。 */
      log: () => undefined,
      now: () => 0,
    });
    expect(out.failures).toEqual([]);
    expect(out.okCount).toBe(MERGE_STATE_GATES.length);
    expect(relayed).toEqual([]);
  });
});

describe("--root 的解析：缺值不许猜一个根出来", () => {
  it("给了就用、没给就还原样、缺值 / 下一位是旗标 ⇒ 退 2（拿拼错的旗标跑判据 = 假绿）", () => {
    if (!ranThisCase()) {
      return;
    }
    const script = path.join(ROOT, "scripts/gates/check-ts-nocheck-ledger.cjs");
    const missing = spawnSync(process.execPath, [script, "--root"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(missing.status).toBe(2);
    const nextFlag = spawnSync(process.execPath, [script, "--root", "--report"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(nextFlag.status).toBe(2);
    /* `--help` 那一档不存在，这里只判「缺值被拦下」这一格；解析器本身也钉一遍。 */
    expect(parseRootArg(["--root", "/tmp/x"])).toBe("/tmp/x");
    expect(parseRootArg(["--report"])).toBe(null);
    expect(parseRootArg(["--root", "--report"])).toBe("");
  });
});

/* 真仓库 + 真合并态：这一组是这一格**唯一**能证伪「假绿」的证据（护栏②）。
 * POSIX only：`git merge-tree --write-tree` 要 ≥ 2.38、`tar` 要在位，Windows
 * 节点上这两样都可能不在（与 `gate-repo` 的 `SANDBOX_POSIX_ONLY` 同一条口径）。 */
describe.skipIf(process.platform === "win32")("真合并态：绿要真绿、红要真红（护栏②）", () => {
  const base = spawnSync("git", ["rev-parse", "--verify", "--quiet", "origin/master"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  const hasBase = base.status === 0 && base.stdout.trim() !== "";
  /* 这一格的自证是「快照里叠加了本次改动过的文件」。**主干上（HEAD 与基线同一个
   * 提交）根本不存在『本次改动』** —— 那份 diff 是空的，叠加面无从验起。此时它
   * 没有对象，按本仓三态口径落「没有结论」（跳过 + 说明），而不是报一条「应有改动
   * 文件」的红 —— 那条红指的是用例的输入面不成立，不是台账或阈值账有问题。 */
  const branchDiff = spawnSync("git", ["diff", "--name-only", "origin/master", "HEAD"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  const hasBranchDiff = branchDiff.status === 0 && (branchDiff.stdout || "").trim() !== "";

  it.skipIf(!hasBase || !hasBranchDiff)(
    "真树全绿：台账与阈值账在 origin/master ⊕ HEAD 上成立",
    async () => {
      if (!ranThisCase()) {
        return;
      }
      const { makeRunner } = await import("../scripts/ship/ship-exec.mjs");
      const { materializeMergeSnapshot } = await import("../scripts/ship/ship-merge-state.mjs");
      const { rmSync, writeFileSync, existsSync } = await import("node:fs");
      const run = makeRunner(ROOT);
      const tree = mergeStateTree(run, { baseRef: "origin/master" });
      expect(tree.ok).toBe(true);
      const treeSha = tree.ok ? tree.tree : "";
      const snapshot = materializeMergeSnapshot(run, {
        baseRef: "origin/master",
        tree: treeSha,
        gates: MERGE_STATE_GATES,
      });
      expect(snapshot.ok).toBe(true);
      if (!snapshot.ok) {
        return;
      }
      try {
        const green = runMergeStateGates({
          gates: MERGE_STATE_GATES,
          dir: snapshot.dir,
          run,
          relay: () => undefined,
          log: () => undefined,
        });
        expect(green.failures).toEqual([]);
        /* 锁 #6511 修复：本次改动过的**源码**文件（不只账本）必须以合并态版本进快照 ——
         * 否则判据读到「基线源码 + 合并账本」会假红（给门禁加新常量并入账的 PR 必踩）。 */
        const changedDiff = run("git", ["diff", "--name-only", "origin/master", treeSha], {
          encoding: "utf8",
        });
        const changed = (changedDiff.stdout || "").split(/\r?\n/).filter(Boolean);
        expect(changed.length, "本次相对基线应有改动文件").toBeGreaterThan(0);
        let checkedOverlay = 0;
        for (const rel of changed) {
          const blob = run("git", ["cat-file", "blob", `${treeSha}:${rel}`], {
            encoding: "buffer",
          });
          if (blob.status !== 0) {
            continue; /* 合并态删了它 */
          }
          const snapFile = path.join(snapshot.dir, rel);
          if (!existsSync(snapFile)) {
            continue;
          }
          const want = Buffer.from(blob.stdoutBytes ?? blob.stdout);
          expect(readFileSync(snapFile).equals(want), `快照里 ${rel} 应是合并态版本`).toBe(true);
          checkedOverlay += 1;
        }
        expect(checkedOverlay, "至少应校验到一个被叠加的改动文件").toBeGreaterThan(0);
        /* 负控：把合并态里的台账换成一版「陈旧豁免」⇒ 同一条判据必须红。
         * 这一条是「这一格真的在判那棵树」的唯一证据 —— 少了它，全绿可以来自任何地方。 */
        writeFileSync(
          path.join(snapshot.dir, "scripts/gates/.ts-nocheck-baseline.json"),
          `${JSON.stringify(
            {
              why: "负控夹具",
              whyNotCount: "负控夹具",
              files: [{ path: "scripts/gates/check-format.cjs", reason: "这条豁免早就不在了" }],
            },
            null,
            2,
          )}\n`,
        );
        const red = runMergeStateGates({
          gates: MERGE_STATE_GATES,
          dir: snapshot.dir,
          run,
          relay: () => undefined,
          log: () => undefined,
        });
        expect(red.failures.map((f) => f.label)).toContain("`@ts-nocheck` 台账");
        expect(red.failures[0]?.status).toBe(1);
      } finally {
        rmSync(snapshot.dir, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
