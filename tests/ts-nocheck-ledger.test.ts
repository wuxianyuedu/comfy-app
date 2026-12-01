/**
 * `scripts/gates/check-ts-nocheck-ledger.cjs` 的契约用例（ISSUE #5445 / 规范 §13.5.14）。
 *
 * 钉的不是「`@ts-nocheck` 会不会被 tsc 吃掉」（那是 TypeScript 自己的事），而是这条判据
 * 自己在三个方向上的结论：①**清单外新增** ⇒ 红（豁免不许「写一行就生效」）；②**台账陈旧**
 * ⇒ 红（收紧一份却把条目留着，这张表就说假话了）；③**任一条目没有可读理由** ⇒ 红
 * （「历史遗留」不是理由）。另钉两条「不许静默降级」：输入读不出 ⇒ 退 2 而不是绿、
 * 「扫描面一份都没扫到」不许被读成「存量已经清零」。
 *
 * 三种跑法各有用例：纯判决 (`judge` / `reasonDefect` / `parseNocheck` 直喂)、
 * 真仓库 (`createGateRepo` 里的临时检出 + 真子进程)、真仓 (一条 `expectGateRan` 的正控)。
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";

import { defineGateRepo, describe, expectGateRan, type GateRepo } from "./helpers/gate-repo";
import { expect as vExpect, test as pureTest } from "vitest";
import { isRecord } from "~/lib/is-record";

const SCRIPT_REL = "gates/check-ts-nocheck-ledger.cjs";

/** 判据的导出面（与 `module.exports` 对齐）。 */
type Verdict = {
  added: Array<string>;
  reasonless: Array<{ path: string; why: string }>;
  stale: Array<string>;
};
type JudgeModule = {
  judge: (input: {
    found: Map<string, string>;
    ledger: Map<string, { kind?: string; reason: string }>;
  }) => Verdict;
  narrowToStaged: (verdict: Verdict, staged: Array<string> | null) => Verdict;
  parseNocheck: (text: string) => { hit: boolean; reason: string };
  reasonDefect: (reason: string) => string | null;
};

const REASON_OK = "提交门槛脚本：无类型消费方，tsc 面在 src/**";

/** 运行时收窄：判据模块导出了四个函数（不做 `as JudgeModule` 断言）。 */
function isJudgeModule(value: unknown): value is JudgeModule {
  return (
    isRecord(value) &&
    typeof value.judge === "function" &&
    typeof value.narrowToStaged === "function" &&
    typeof value.parseNocheck === "function" &&
    typeof value.reasonDefect === "function"
  );
}

/** `.cjs` 判据用 `createRequire` 拿；加载失败**抛**出去不吞（吞了就是把「判据没跑起来」读成「台账干净」）。 */
const loaded: unknown = createRequire(__filename)(join(process.cwd(), "scripts", SCRIPT_REL));
if (!isJudgeModule(loaded)) {
  throw new Error("判据模块的出口不是一个对象");
}
const mod = loaded;

describe("纯判决：三个方向 + 理由判据", () => {
  pureTest("台账与事实相符 ⇒ 三个方向都空", () => {
    const found = new Map([["scripts/a.cjs", REASON_OK]]);
    const ledger = new Map([["scripts/a.cjs", { kind: "判据执行者", reason: REASON_OK }]]);
    vExpect(mod.judge({ found, ledger })).toEqual({ added: [], stale: [], reasonless: [] });
  });

  pureTest("清单外新增 ⇒ added 点名；台账里多出来的那份不被算进来", () => {
    const found = new Map([
      ["scripts/a.cjs", REASON_OK],
      ["scripts/new.mjs", "纯 Node 宿主：不在 Next 模块图上"],
    ]);
    const ledger = new Map([["scripts/a.cjs", { kind: "判据执行者", reason: REASON_OK }]]);
    const v = mod.judge({ found, ledger });
    vExpect(v.added).toEqual(["scripts/new.mjs"]);
    vExpect(v.stale).toEqual([]);
  });

  pureTest("台账里有、源码里没有 ⇒ stale 点名（收紧一份却把条目留着）", () => {
    const found = new Map<string, string>();
    const ledger = new Map([
      ["scripts/a.cjs", { kind: "判据执行者", reason: REASON_OK }],
      ["scripts/gone.mjs", { kind: "一次性工具", reason: REASON_OK }],
    ]);
    const v = mod.judge({ found, ledger });
    vExpect(v.stale).toEqual(["scripts/a.cjs", "scripts/gone.mjs"]);
  });

  pureTest("源码那一行光秃 ⇒ reasonless；台账里写着理由也救不回来", () => {
    const found = new Map([["scripts/a.cjs", ""]]);
    const ledger = new Map([["scripts/a.cjs", { kind: "判据执行者", reason: REASON_OK }]]);
    const v = mod.judge({ found, ledger });
    vExpect(v.reasonless).toHaveLength(1);
    vExpect(v.reasonless[0]?.path).toBe("scripts/a.cjs");
  });

  pureTest("占位说法（「历史遗留」）不算理由 —— 它说的是这件事还没有答案", () => {
    vExpect(mod.reasonDefect("历史遗留")).not.toBeNull();
    vExpect(mod.reasonDefect("暂不处理")).not.toBeNull();
    vExpect(mod.reasonDefect("TBD")).not.toBeNull();
    vExpect(mod.reasonDefect(REASON_OK)).toBeNull();
  });

  pureTest("过短的理由不算（12 字下限）", () => {
    vExpect(mod.reasonDefect("没时间")).not.toBeNull();
    vExpect(mod.reasonDefect("无")).not.toBeNull();
  });

  pureTest("`--staged` 只收窄消息面：新增与理由按暂存面过滤，陈旧**仍然全量判**", () => {
    const v: Verdict = {
      added: ["scripts/a.cjs", "scripts/b.mjs"],
      stale: ["scripts/gone.mjs"],
      reasonless: [{ path: "scripts/a.cjs", why: "光秃" }],
    };
    const narrowed = mod.narrowToStaged(v, ["scripts/a.cjs"]);
    vExpect(narrowed.added).toEqual(["scripts/a.cjs"]);
    vExpect(narrowed.reasonless.map((r) => r.path)).toEqual(["scripts/a.cjs"]);
    /* 删掉源码的提交不带台账一起收敛，这张表从此就在说假话，而它不会再有下一次机会
     * 被发现 —— 所以这一向刻意不过滤。 */
    vExpect(narrowed.stale).toEqual(["scripts/gone.mjs"]);
  });

  pureTest("暂存面为 null（不带 --staged）时原样放行", () => {
    const v: Verdict = { added: ["a"], stale: ["b"], reasonless: [] };
    vExpect(mod.narrowToStaged(v, null)).toEqual(v);
  });

  pureTest(
    "parseNocheck：只认行首（含块注释 `*` 前缀），`@ts-nocheck` 之外的 `@ts-expect-error` 不算",
    () => {
      vExpect(mod.parseNocheck("// @ts-nocheck -- 理由ABC")).toEqual({
        hit: true,
        reason: "理由ABC",
      });
      vExpect(mod.parseNocheck("/* @ts-nocheck -- 块注释理由 */").reason).toBe("块注释理由");
      vExpect(mod.parseNocheck(" * @ts-nocheck -- 星号行理由")).toEqual({
        hit: true,
        reason: "星号行理由",
      });
      vExpect(mod.parseNocheck("// @ts-nocheck").hit).toBe(true);
      vExpect(mod.parseNocheck("// @ts-expect-error -- x").hit).toBe(false);
      vExpect(mod.parseNocheck("const s = '@ts-nocheck';").hit).toBe(false);
    },
  );
});

const { test, expect: repoExpect } = defineGateRepo({
  script: SCRIPT_REL,
  workdir: "ts-nocheck-ledger",
  setup: (repo) => {
    repo.mkdir("scripts/gates");
    /* `tests` 是另一个扫描根：夹具里没它时判据不会红（根缺 ≠ 故障），但**摆着更接近真仓**，
     * 也让「扫描面一份都没扫到」那条用例能靠「没有源文件」而不是「没有目录」成立。 */
    repo.mkdir("tests");
    repo.git("init", "-q");
  },
});

/** 写一份最小台账（默认一条，与源码那条相符）。 */
function writeLedger(repo: GateRepo): void {
  repo.write(
    "scripts/gates/.ts-nocheck-baseline.json",
    `${JSON.stringify(
      {
        why: "夹具台账",
        files: [{ path: "scripts/a.cjs", kind: "判据执行者", reason: REASON_OK }],
      },
      null,
      2,
    )}\n`,
  );
}

test("相符的台账 ⇒ 退 0", ({ repo }) => {
  writeLedger(repo);
  repo.write("scripts/a.cjs", `#!/usr/bin/env node\n// @ts-nocheck -- ${REASON_OK}\n`);
  const r = repo.run();
  expectGateRan(r);
  repoExpect(r.code).toBe(0);
  repoExpect(r.output).toContain("台账与事实相符");
});

test("清单外新增一份带 @ts-nocheck 的脚本 ⇒ 退 1 并点名", ({ repo }) => {
  writeLedger(repo);
  repo.write("scripts/a.cjs", `// @ts-nocheck -- ${REASON_OK}\n`);
  repo.write("scripts/new.mjs", "// @ts-nocheck -- 顺手加的，没有理由也不该生效\n");
  const r = repo.run();
  expectGateRan(r);
  repoExpect(r.code).toBe(1);
  repoExpect(r.output).toContain("scripts/new.mjs");
  repoExpect(r.output).toContain("清单外新增");
});

test("删掉源码却没删台账 ⇒ 退 1（陈旧豁免）", ({ repo }) => {
  writeLedger(repo);
  /* 一份带豁免的脚本被删掉，台账那一条还留着。另一个扫描根要有文件，否则「面为空」
   * 那一格先判「没结论」—— 两种红指的不是同一件事，夹具必须把它们分开。 */
  repo.write("tests/keep.test.ts", "export const a = 1;\n");
  const r = repo.run();
  expectGateRan(r);
  repoExpect(r.code).toBe(1);
  repoExpect(r.output).toContain("陈旧豁免");
});

test("台账读不出（文件不在）⇒ 退 2，**不许**退 0", ({ repo }) => {
  repo.write("scripts/a.cjs", `// @ts-nocheck -- ${REASON_OK}\n`);
  const r = repo.run();
  expectGateRan(r);
  repoExpect(r.code).toBe(2);
  repoExpect(r.output).toContain("台账不存在");
});

test("台账不是合法 JSON ⇒ 退 2（解析失灵不许读成「没有豁免」）", ({ repo }) => {
  repo.write("scripts/gates/.ts-nocheck-baseline.json", "{ 这不是 JSON");
  repo.write("scripts/a.cjs", `// @ts-nocheck -- ${REASON_OK}\n`);
  const r = repo.run();
  expectGateRan(r);
  repoExpect(r.code).toBe(2);
  repoExpect(r.output).toContain("不是合法 JSON");
});

test("扫描面一份文件都没有 ⇒ 退 2（「没扫到」不是「存量清零」）", ({ repo }) => {
  /* 扫描根是 `scripts` + `tests`，写一份台账但一个源文件都不放 —— 这一跑不构成判决。 */
  repo.write(
    "scripts/gates/.ts-nocheck-baseline.json",
    `${JSON.stringify({ why: "夹具台账", files: [{ path: "scripts/a.cjs", reason: REASON_OK }] })}\n`,
  );
  const r = repo.run();
  expectGateRan(r);
  repoExpect(r.code).toBe(2);
  repoExpect(r.output).toContain("一份文件都没扫到");
});

test("--report 只念读数，不参与退码", ({ repo }) => {
  writeLedger(repo);
  repo.write("scripts/new.mjs", "// @ts-nocheck -- 另一份光秃的\n");
  const r = repo.run(["--report"]);
  expectGateRan(r);
  repoExpect(r.code).toBe(0);
  repoExpect(r.output).toContain("--report");
});

test("--update 只做加法：把**有理由**的新增收进台账，光秃的当场拒绝", ({ repo }) => {
  writeLedger(repo);
  repo.write("scripts/a.cjs", `// @ts-nocheck -- ${REASON_OK}\n`);
  repo.write("scripts/ok.mjs", "// @ts-nocheck -- 纯 Node 宿主：不在 Next 的模块图上\n");
  repo.write("scripts/bare.mjs", "// @ts-nocheck\n");
  const first = repo.run(["--update"]);
  expectGateRan(first);
  repoExpect(first.output).toContain("拒绝登记 scripts/bare.mjs");
  const ledgerRaw: unknown = JSON.parse(repo.read("scripts/gates/.ts-nocheck-baseline.json"));
  const files: Array<unknown> =
    isRecord(ledgerRaw) && Array.isArray(ledgerRaw.files) ? ledgerRaw.files : [];
  const paths = files
    .filter((f): f is { path: string } => isRecord(f) && typeof f.path === "string")
    .map((f) => f.path);
  repoExpect(paths).toContain("scripts/ok.mjs");
  repoExpect(paths).not.toContain("scripts/bare.mjs");
});

test("真仓正控：本仓库的台账与事实相符（这一档今天不该红）", () => {
  /* 与 `defineGateRepo` 的夹具仓不同，这一条跑的是**真仓库**：台账是入库产物，
   * 「它现在还能不能对上」必须有一条用例钉着 —— 只判夹具就永远看不见真仓漂移。 */
  const out = execFileSync(process.execPath, [join(process.cwd(), "scripts", SCRIPT_REL)], {
    cwd: process.cwd(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  repoExpect(out).toContain("台账与事实相符");
});
