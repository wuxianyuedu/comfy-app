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
 *
 * 读数口径（复核结论，免得下次盘点再把差 2 当缺口）：判据输出的「带 @ts-nocheck N 份」是剔除
 * `SELF_FILES` 后的业务份数，恒等于台账条数；全仓直接数带指令文件会比它多 2 份 —— `SELF_FILES`
 * 里带该标记的判据自身 `scripts/gates/check-ts-nocheck-ledger.cjs` 与共享件
 * `scripts/gates/gate-scan-read.cjs`（`gate-root.cjs` 同列 SELF_FILES 但无该标记）。
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { defineGateRepo, describe, expectGateRan, type GateRepo } from "./helpers/gate-repo";
import { expect as vExpect, test as pureTest } from "vitest";
import { asRecord, isRecord } from "~/lib/is-record";

const SCRIPT_REL = "gates/check-ts-nocheck-ledger.cjs";
/** 判据的导出面（与 `module.exports` 对齐）。 */
type Verdict = {
  added: Array<string>;
  growth: Array<{ path: string; why: string }>;
  reasonless: Array<{ path: string; why: string }>;
  srcHits: Array<string>;
  stale: Array<string>;
};
type LedgerEntry = {
  kind?: string;
  movedFrom?: number;
  movedIssue?: string;
  reason: string;
};
type JudgeModule = {
  judge: (input: {
    baseline?: ReadonlyMap<string, unknown> | null;
    found: Map<string, string>;
    ledger: Map<string, LedgerEntry>;
  }) => Verdict;
  narrowToStaged: (verdict: Verdict, staged: Array<string> | null) => Verdict;
  parseNocheck: (text: string) => { hit: boolean; reason: string };
  reasonDefect: (reason: string) => string | null;
};

const REASON_OK = "提交门槛脚本：无类型消费方，tsc 面在 src/**";

/** `.cjs` 判据用 `createRequire` 拿；加载失败**抛**出去不吞（吞了就是把「判据没跑起来」读成「台账干净」）。 */
const loaded: unknown = createRequire(__filename)(join(process.cwd(), "scripts", SCRIPT_REL));
/** 判据模块必须有的四个出口（`JudgeModule` 的键）。 */
const EXPORT_NAMES = ["judge", "narrowToStaged", "parseNocheck", "reasonDefect"] as const;

/**
 * 「这四个出口都是函数」的**类型守卫**。
 *
 * 这是本条唯一需要新增的地基：`Function` 与 `JudgeModule["judge"]` 之间没有能写的
 * `as`（`no-unsafe-type-assertion` 会当场拦），但**守卫里的 `typeof` 收窄不算断言**
 * —— 那是 tsc 自己做的收窄。predicate 逐字段写出来，所以「判据改了导出名、少了一口」
 * 在调用处就是编译期红；运行期的「不是函数」是本函数的 `throw`。
 *
 * 此前这里是 `loaded as unknown as JudgeModule`（`#5551` 记的两处之一）：它既没核
 * 形状、也没核类型，判据改了名只会以 `TypeError: mod.judge is not a function` 的
 * 形式骂到用例层，归因跑到实现侧去。
 * @param {Record<string, unknown>} record 判据模块的出口面
 * @returns {record is JudgeModule} 四个出口都是函数时为真
 */
function isJudgeModule(record: Record<string, unknown>): record is JudgeModule {
  for (const key of EXPORT_NAMES) {
    if (typeof record[key] !== "function") {
      return false;
    }
  }
  return true;
}

/**
 * 把判据模块的出口核成 `JudgeModule`，核不过就抛（**不吞**：吞了就是把「判据没跑起来」
 * 读成「台账干净」，与本文件要钉的三条静默降级同族）。
 *
 * `isRecord` 那一半复用 `~/lib/is-record` 的唯一出口（§12.18）。
 * @param {unknown} value `createRequire` 拿回来的整个模块对象
 * @returns {JudgeModule} 已核过的出口面
 */
function takeJudgeModule(value: unknown): JudgeModule {
  if (!isRecord(value)) {
    throw new Error("判据模块的出口不是一个对象");
  }
  if (!isJudgeModule(value)) {
    const missing = EXPORT_NAMES.filter((key) => typeof value[key] !== "function");
    throw new Error(`判据模块缺出口：${missing.join(" / ")}`);
  }
  return value;
}

const mod = takeJudgeModule(loaded);

/* 取出面那一层的护栏：真实模块上面被核过一次（`mod` 就是它），下面两条钉「核不过要
 * 抛」。没有这两条的话，`isJudgeModule` 判成什么都不影响任何用例 —— 一段没人读的守卫
 * 与没有守卫是一回事（§12.16 零消费导出的同一条道理）。 */
pureTest("取出面：缺一口 ⇒ 抛并点名缺的是哪个", () => {
  const { judge, narrowToStaged, parseNocheck } = mod;
  vExpect(() => takeJudgeModule({ judge, narrowToStaged, parseNocheck })).toThrow(
    /缺出口：reasonDefect/,
  );
});

pureTest("取出面：出口不是函数 / 整个模块不是对象 ⇒ 抛", () => {
  vExpect(() => takeJudgeModule({ ...mod, judge: "not-a-function" })).toThrow(/缺出口：judge/);
  vExpect(() => takeJudgeModule("not-an-object")).toThrow(/不是一个对象/);
});

describe("纯判决：三个方向 + 理由判据", () => {
  pureTest("台账与事实相符 ⇒ 三个方向都空", () => {
    const found = new Map([["scripts/a.cjs", REASON_OK]]);
    const ledger = new Map([["scripts/a.cjs", { kind: "判据执行者", reason: REASON_OK }]]);
    vExpect(mod.judge({ found, ledger })).toEqual({
      added: [],
      growth: [],
      reasonless: [],
      srcHits: [],
      stale: [],
    });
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
      growth: [{ path: "scripts/new.mjs", why: "未签字" }],
      reasonless: [{ path: "scripts/a.cjs", why: "光秃" }],
      srcHits: ["src/lib/x.ts"],
      stale: ["scripts/gone.mjs"],
    };
    const narrowed = mod.narrowToStaged(v, ["scripts/a.cjs"]);
    vExpect(narrowed.added).toEqual(["scripts/a.cjs"]);
    vExpect(narrowed.reasonless.map((r) => r.path)).toEqual(["scripts/a.cjs"]);
    /* 删掉源码的提交不带台账一起收敛，这张表从此就在说假话，而它不会再有下一次机会
     * 被发现 —— 所以这一向刻意不过滤。 */
    vExpect(narrowed.stale).toEqual(["scripts/gone.mjs"]);
    vExpect(narrowed.growth).toEqual(v.growth);
    vExpect(narrowed.srcHits).toEqual([]);
  });

  pureTest("暂存面为 null（不带 --staged）时原样放行", () => {
    const v: Verdict = {
      added: ["a"],
      growth: [],
      reasonless: [],
      srcHits: [],
      stale: ["b"],
    };
    vExpect(mod.narrowToStaged(v, null)).toEqual(v);
  });

  pureTest("src 下出现 @ts-nocheck ⇒ srcHits 点名（应用代码零容忍、台账也不认）", () => {
    const found = new Map([
      ["src/lib/a.ts", REASON_OK],
      ["scripts/a.cjs", REASON_OK],
    ]);
    const ledger = new Map([["scripts/a.cjs", { kind: "判据执行者", reason: REASON_OK }]]);
    const v = mod.judge({ found, ledger });
    vExpect(v.srcHits).toEqual(["src/lib/a.ts"]);
    const withLedgerSrc = mod.judge({
      found,
      ledger: new Map([...ledger, ["src/lib/a.ts", { kind: "判据执行者", reason: REASON_OK }]]),
    });
    vExpect(withLedgerSrc.srcHits).toEqual(["src/lib/a.ts"]);
  });

  pureTest("台账新增相对主干须签字：无签字红；movedFrom + movedIssue 匹配放行", () => {
    const found = new Map([
      ["scripts/a.cjs", REASON_OK],
      ["scripts/new.mjs", REASON_OK],
    ]);
    const baseLedger = new Map([["scripts/a.cjs", { kind: "判据执行者", reason: REASON_OK }]]);
    const baseline = new Map<string, unknown>([["scripts/a.cjs", true]]);
    const unsigned = new Map<string, LedgerEntry>([
      ...baseLedger,
      ["scripts/new.mjs", { kind: "未分类", reason: REASON_OK }],
    ]);
    const bad = mod.judge({ found, ledger: unsigned, baseline });
    vExpect(bad.growth).toHaveLength(1);
    vExpect(bad.growth[0]?.path).toBe("scripts/new.mjs");
    vExpect(bad.growth[0]?.why).toContain("movedFrom: 1");
    const signed = new Map<string, LedgerEntry>([
      ...baseLedger,
      [
        "scripts/new.mjs",
        { kind: "未分类", reason: REASON_OK, movedFrom: 1, movedIssue: "#" + "7110" },
      ],
    ]);
    vExpect(mod.judge({ found, ledger: signed, baseline }).growth).toEqual([]);
    const wrongIssue = new Map<string, LedgerEntry>([
      ...baseLedger,
      ["scripts/new.mjs", { kind: "未分类", reason: REASON_OK, movedFrom: 1, movedIssue: "7110" }],
    ]);
    vExpect(mod.judge({ found, ledger: wrongIssue, baseline }).growth).toHaveLength(1);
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
    /* 每个夹具都是**带版控的树**：判据区分「台账陈旧」与「这一棵树还没收到那份文件」
     * 看的是「索引里有没有它 + 磁盘上还在不在」（ISSUE #6069），没有仓库的目录里那个
     * 问题问不出来 —— 与生产（合并态快照自带 `git init`）不是同一条路。 */
    repo.git("init", "-q");
    repo.git("commit", "--allow-empty", "-m", "fixture");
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
   * 那一格先判「没结论」—— 两种红指的不是同一件事，夹具必须把它们分开。
   *
   * 夹具先 `git init` 再写下这一批文件：判据区分「台账陈旧」与「这一棵树还没收到
   * 那份文件」看的是「索引认不认这份路径 + 磁盘上还在不在」（ISSUE #6069），而
   * 台账里那条 `scripts/a.cjs` **从来没有被写出来过** —— 在带版控的树上看，它属于
   * 「索引里没有它」⇒ 缺席（不是陈旧）。要让这条用例判的是**陈旧**，就必须让它先真的
   * 存在过再被删：所以这里先把台账那份脚本写出来、`git add` 进索引、再删掉。 */
  repo.write("scripts/a.cjs", `#!/usr/bin/env node\n// @ts-nocheck -- ${REASON_OK}\n`);
  repo.write("tests/keep.test.ts", "export const a = 1;\n");
  repo.git("init", "--quiet");
  repo.git("add", "--all");
  repo.remove("scripts/a.cjs");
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

test("判据自己在扫描面上 ⇒ 不误报「一份都没扫到」", ({ repo }) => {
  /* 这一条守的是「没结论」那一支的**另一半**：`scripts/` 永远至少有判据自己那份脚本，
   * 所以真实夹具里 `scanned` 不会为 0 —— 反过来，只要它 >= 1 就**不许**念「一份文件都
   * 没扫到」（那种误报会把一次正常判决读成环境故障）。
   *
   * 为什么不能像早先那样「把判据也删掉去造 0 份」：删掉判据 = `MODULE_NOT_FOUND`，
   * status 1 读起来像判据红，测的已经不是 `scanned === 0` 那一支（ISSUE #6069 现场）。
   * 真正的 `scanned === 0` 只在「`scripts/` 与 `tests/` 两侧都被清空」时出现，而夹具
   * 必须把判据放进 `scripts/gates/` 才跑得起来 —— 这一档在夹具里**造不出来**，
   * 由 `analyze`/`main` 的静态读数与真仓正控一起守着。 */
  repo.write(
    "scripts/gates/.ts-nocheck-baseline.json",
    `${JSON.stringify({ why: "夹具台账", files: [] })}\n`,
  );
  const r = repo.run();
  /* 退 2 在这里是**台账形态**造成的（空 files 与扫描面不符要走别的支），与「扫到几份」
   * 无关 —— 这一条只钉一件事：读数里不许出现那句「一份文件都没扫到」。 */
  repoExpect(r.output).not.toContain("一份文件都没扫到");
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
  /* `JSON.parse` 返回 `any`；断言成 `{files: Array<{path:string}>}` 是「从 any 断言」
   * （2 处里第 2 处，ISSUE #5551）。改走 `asRecord()` 收窄 + 逐元素取 `path`：
   * 台账形状变了就是 `undefined[]`，下面两条断言当场红，归因留在本用例。 */
  const ledger = asRecord(JSON.parse(repo.read("scripts/gates/.ts-nocheck-baseline.json")));
  const ledgerFiles: Array<unknown> = Array.isArray(ledger?.["files"]) ? ledger["files"] : [];
  const ledgerPaths = ledgerFiles.map((entry) => asRecord(entry)?.["path"]);
  repoExpect(ledgerPaths).toContain("scripts/ok.mjs");
  repoExpect(ledgerPaths).not.toContain("scripts/bare.mjs");
});

test("src 下出现 @ts-nocheck ⇒ 退 1（应用代码零容忍）", ({ repo }) => {
  writeLedger(repo);
  repo.write(
    "scripts/a.cjs",
    `// @ts-nocheck -- ${REASON_OK}
`,
  );
  repo.mkdir("src/lib");
  repo.write(
    "src/lib/bad.ts",
    `// @ts-nocheck -- ${REASON_OK}
`,
  );
  const r = repo.run();
  expectGateRan(r);
  repoExpect(r.code).toBe(1);
  repoExpect(r.output).toContain("src 下出现 @ts-nocheck");
  repoExpect(r.output).toContain("src/lib/bad.ts");
});

test("台账相对主干新增条目：无签字退 1，带 movedFrom + movedIssue 退 0", ({ repo }) => {
  const baseLedger = {
    why: "夹具台账",
    files: [{ path: "scripts/a.cjs", kind: "判据执行者", reason: REASON_OK }],
  };
  repo.write(
    "scripts/gates/.ts-nocheck-baseline.json",
    `${JSON.stringify(baseLedger, null, 2)}
`,
  );
  repo.write(
    "scripts/a.cjs",
    `// @ts-nocheck -- ${REASON_OK}
`,
  );
  repo.git("add", "--all");
  repo.git("commit", "-m", "baseline ledger");
  repo.git("update-ref", "refs/remotes/origin/master", "HEAD");
  repo.write("scripts/new.mjs", "// @ts-nocheck -- 纯 Node 宿主：不在 Next 的模块图上\n");
  const unsigned = {
    ...baseLedger,
    files: [
      ...baseLedger.files,
      { path: "scripts/new.mjs", kind: "未分类", reason: "纯 Node 宿主：不在 Next 的模块图上" },
    ],
  };
  repo.write(
    "scripts/gates/.ts-nocheck-baseline.json",
    `${JSON.stringify(unsigned, null, 2)}
`,
  );
  const bad = repo.run();
  expectGateRan(bad);
  repoExpect(bad.code).toBe(1);
  repoExpect(bad.output).toContain("新增未签字");
  const signed = {
    ...baseLedger,
    files: [
      ...baseLedger.files,
      {
        path: "scripts/new.mjs",
        kind: "未分类",
        reason: "纯 Node 宿主：不在 Next 的模块图上",
        movedFrom: 1,
        movedIssue: "#" + "7110",
      },
    ],
  };
  repo.write(
    "scripts/gates/.ts-nocheck-baseline.json",
    `${JSON.stringify(signed, null, 2)}
`,
  );
  const ok = repo.run();
  expectGateRan(ok);
  repoExpect(ok.code).toBe(0);
  repoExpect(ok.output).toContain("台账与事实相符");
});

test("真仓正控：本仓库的台账与事实相符（这一档今天不该红）", () => {
  /* 与 `defineGateRepo` 的夹具仓不同，这一条跑的是**真仓库**：台账是入库产物，
   * 「它现在还能不能对上」必须有一条用例钉着 —— 只判夹具就永远看不见真仓漂移。 */
  const out = execFileSync(process.execPath, [join(process.cwd(), "scripts", SCRIPT_REL)], {
    cwd: process.cwd(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  repoExpect(/台账与事实相符|台账已清零/.test(out), "真仓台账应与事实相符（含清零态）").toBe(true);
  const counts = /带 @ts-nocheck (?<scanned>\d+) 份 · 台账 (?<ledger>\d+) 条/.exec(out)?.groups;
  repoExpect(counts?.["scanned"], "判据读数里带指令份数与台账条数应对得上").toBe(
    counts?.["ledger"],
  );
});
