/**
 * `pnpm gates:roi`（`scripts/gates/gate-roi.mjs`）的读数口径 —— 规范 §13.5.46。
 *
 * 这一族判的是**读数从哪来、缺读数长什么样**，不是「哪条门禁该删」：
 *   · 排序按维护热度升 + 行数降（低热度先读）—— 这是「候选」的顺序，不是判决；
 *   · 没有耗时账本时那一栏是空的，**不折成 0**（0ms 与「没量到」在排序里长得一样）；
 *   · 读不到门禁清单 ⇒ 退 2（没有结论，不是「没有门禁」）；
 *   · 参数拼错 ⇒ 退 2 并念出认识的形态（不静默回落到「全表」）。
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  ROI_NO_AUTO_REFRESH_ENV,
  argsOf,
  buildRows,
  churnMap,
  fragmentMentions,
  parseArgs,
  scriptOf,
  sortByCost,
  sortForReview,
  stepTimings,
  testWeight,
  timingNote,
} from "../scripts/gates/gate-roi.mjs";
import {
  mergeSamples,
  platformSamples,
  precommitSamples,
  premergeSamples,
  samplesToTimings,
} from "../scripts/gates/precommit-timing-parts.mjs";

const ROOT = process.cwd();
const SCRIPT = path.join(ROOT, "scripts", "gates", "gate-roi.mjs");

type Row = Record<string, unknown>;

/** 造一张最小的假读数表（`buildRows` 的入参形状）。 */
function fakeRows(over: Array<Partial<Row>> = []): Array<Row> {
  const steps = over.map((_, i) => ({
    label: `标签 ${i}`,
    argv: ["node", `scripts/gates/x${i}.cjs`],
  }));
  return buildRows({
    steps,
    d0: new Set<string>(),
    timings: new Map(),
    tests: new Map(),
    fragments: new Map(),
    churn: new Map(over.map((_, i) => [`scripts/gates/x${i}.cjs`, 3])),
  }).map((r, i) => ({ ...r, ...over[i] }));
}

describe("gates:roi —— 参数解析", () => {
  it("`--top N` / `--last N` 收成数；不认识的旗标单列", () => {
    expect(parseArgs(["--top", "5", "--last", "30"])).toEqual({
      json: false,
      top: 5,
      last: 30,
      sort: "review",
      heavyJson: null,
      autoRefresh: true,
      unknown: [],
    });
    expect(parseArgs(["--no-auto-refresh"]).autoRefresh).toBe(false);
    expect(parseArgs(["--bogus"]).unknown).toEqual(["--bogus"]);
  });

  it("`--top` 缺正数 ⇒ 记进 unknown（不静默回落到全表）", () => {
    expect(parseArgs(["--top"]).unknown).toEqual(["--top 缺一个正数"]);
    expect(parseArgs(["--top", "0"]).unknown).toEqual(["--top 缺一个正数"]);
    expect(parseArgs(["--last", "abc"]).unknown).toEqual(["--last 缺一个正数"]);
  });

  it("参数拼错 ⇒ CLI 退 2 并念出认识的形态", () => {
    const got = runCli(["--bogus"]);
    expect(got.code).toBe(2);
    expect(got.output).toContain("--top N");
  });
});

describe("gates:roi —— 步骤 → 脚本", () => {
  it("从 argv 里认出 `scripts/**` 的 .cjs / .mjs（带域子目录也要认）", () => {
    expect(scriptOf(["node", "scripts/gates/check-x.cjs", "--staged"])).toBe(
      "scripts/gates/check-x.cjs",
    );
    expect(scriptOf(["node", String.raw`C:\repo\scripts\gates\check-y.mjs`])).toBe(
      "scripts/gates/check-y.mjs",
    );
  });

  it("`pnpm run lint` / `tsc` 这类不是脚本判据 ⇒ null（不编一行出来）", () => {
    expect(scriptOf(["pnpm", "run", "lint"])).toBeNull();
    expect(scriptOf(["pnpm", "exec", "tsc", "--noEmit"])).toBeNull();
  });
});

describe("gates:roi —— 耗时那一栏", () => {
  it("按**标签**配对、取最近 N 次的中位数（不是平均）", () => {
    const runs = [
      { steps: [{ name: "标签 A", ms: 10 }] },
      { steps: [{ name: "标签 A", ms: 20 }] },
      { steps: [{ name: "标签 A", ms: 4000 }] },
    ];
    const t = stepTimings(runs, 10);
    expect(t.get("标签 A")).toEqual({ medianMs: 20, samples: 3 });
  });

  it("`--last` 只取最近 N 次（老读数不进中位数）", () => {
    const runs = [
      { steps: [{ name: "标签 A", ms: 4000 }] },
      { steps: [{ name: "标签 A", ms: 10 }] },
      { steps: [{ name: "标签 A", ms: 12 }] },
    ];
    expect(stepTimings(runs, 2).get("标签 A")).toEqual({ medianMs: 11, samples: 2 });
  });

  it("**没有账本时那一栏是空的、不折成 0**：提示里明说没有账本", () => {
    const note = timingNote([], 10);
    expect(note).toContain("没有");
    expect(note).toContain("入");
    /* 空表时每条步骤的 ms 必须是 null（不是 0）—— 「0ms」会被读成「这条便宜」。 */
    const rows = fakeRows([{}, {}]);
    expect(rows.every((r) => r["ms"] === null)).toBe(true);
    expect(rows.every((r) => r["samples"] === 0)).toBe(true);
  });

  it("有账本时提示念出「取最近几次的中位数」", () => {
    expect(timingNote([{ steps: [] }, { steps: [] }], 10)).toContain("中位数");
  });
});

describe("gates:roi —— 重档样本来源（premerge 逐格账 / 平台 --json）", () => {
  it("premerge 逐格账只取「本检出:」那一侧，并剥掉前缀对齐钩子标签", () => {
    const runs = [
      {
        entries: [
          { label: "本检出:重档甲", ms: 800 },
          { label: "快照:重档甲", ms: 9999 },
        ],
      },
      { entries: [{ label: "本检出:重档甲", ms: 900 }] },
    ];
    const s = premergeSamples(runs, 10);
    expect(s.get("重档甲")).toEqual([800, 900]);
    expect(s.has("快照:重档甲")).toBe(false);
  });

  it("平台 `--json`（`{ms:[{label,ms}]}`）能读；形状不对 ⇒ 报原因回空表，不静默", () => {
    const got = platformSamples(
      JSON.stringify({
        ms: [
          { label: "重档甲", ms: 1234 },
          { label: "", ms: 1 },
        ],
      }),
    );
    expect(got.error).toBeNull();
    expect(got.samples.get("重档甲")).toEqual([1234]);
    expect(got.samples.size).toBe(1);

    expect(platformSamples("不是 JSON").error).toContain("JSON");
    expect(platformSamples(JSON.stringify({ total: 1 })).error).toContain("ms[]");
  });

  it("三份来源按标签并起来再取中位数（样本跨来源算，不各算各的）", () => {
    const merged = mergeSamples(
      precommitSamples([{ steps: [{ name: "标签 A", ms: 10 }] }], 10),
      premergeSamples([{ entries: [{ label: "本检出:标签 A", ms: 30 }] }], 10),
      new Map([["标签 A", [20]]]),
    );
    expect(merged.get("标签 A")).toEqual([10, 30, 20]);
    expect(samplesToTimings(merged).get("标签 A")).toEqual({ medianMs: 20, samples: 3 });
  });

  it("空列表不进表（空读数不是 0ms）", () => {
    expect(samplesToTimings(new Map([["标签 A", []]])).size).toBe(0);
  });

  it("「无样本」与「未测量」是两个态：有来源但没这条标签 ⇒ no-sample；没来源 ⇒ unmeasured", () => {
    const steps = [{ label: "重档甲", argv: ["node", "scripts/gates/x.cjs"] }];
    const base = {
      steps,
      d0: new Set<string>(),
      timings: new Map(),
      tests: new Map(),
      fragments: new Map(),
      churn: new Map(),
    };
    const unmeasured = buildRows({
      ...base,
      timingSources: { precommit: 0, premerge: 0, platform: 0 },
    });
    expect(unmeasured[0]?.["timing"]).toBe("unmeasured");
    const noSample = buildRows({
      ...base,
      timingSources: { precommit: 3, premerge: 2, platform: 0 },
    });
    expect(noSample[0]?.["timing"]).toBe("no-sample");
    /* 带 `--staged` 的步骤只可能来自 pre-commit 账本：premerge / 平台那两面上它永不出现
     * ⇒ 只有那两面的样本时按「未测量」念，不谎报「量过但这轮没跑」。 */
    const staged = buildRows({
      ...base,
      steps: [{ label: "暂存面", argv: ["node", "scripts/gates/x.cjs", "--staged"] }],
      timingSources: { precommit: 0, premerge: 2, platform: 0 },
    });
    expect(staged[0]?.["timing"]).toBe("unmeasured");
    const measured = buildRows({
      ...base,
      timings: new Map([["重档甲", { medianMs: 42, samples: 1 }]]),
      timingSources: { precommit: 3, premerge: 2, platform: 0 },
    });
    expect(measured[0]?.["timing"]).toBe("measured");
  });

  it("没有来源时提示念出「三份都没有」，缺重档来源时点名重档那批没样本", () => {
    expect(timingNote(0, 10, { premerge: 0, platform: 0 })).toContain("三份耗时账都没有读数");
    const note = timingNote(5, 10, { premerge: 0, platform: 0 });
    expect(note).toContain("重档");
    expect(note).toContain("premerge");
  });
});

describe("gates:roi —— 参数面与按成本排序", () => {
  it("`argsOf` 取脚本之后那几个 token：同一执行者的两个参数面不再像重复登记", () => {
    expect(argsOf(["node", "scripts/gates/check-x.cjs", "--staged"])).toBe("--staged");
    expect(argsOf(["node", "scripts/gates/check-x.cjs"])).toBe("");
    expect(argsOf(["pnpm", "run", "lint"])).toBeNull();
  });

  it("同一份脚本的两条步骤在表里带各自的参数面", () => {
    const rows = buildRows({
      steps: [
        { label: "暂存面", argv: ["node", "scripts/gates/check-x.cjs", "--staged"] },
        { label: "全仓", argv: ["node", "scripts/gates/check-x.mjs"] },
      ],
      d0: new Set<string>(),
      timings: new Map(),
      tests: new Map(),
      fragments: new Map(),
      churn: new Map(),
    });
    expect(rows.map((r) => r["args"])).toEqual(["--staged", ""]);
  });

  it("`--sort ms` 按实测耗时降序，没样本的排最后（null 不是 0ms）", () => {
    const rows = fakeRows([{ ms: null }, { ms: 12 }, { ms: 4000 }, { ms: null, loc: 999 }]);
    expect(sortByCost(rows).map((r) => r["ms"])).toEqual([4000, 12, null, null]);
  });

  it("`--sort` 拼错 / `--heavy-json` 缺文件 ⇒ 进 unknown（不静默回落到 review）", () => {
    expect(parseArgs(["--sort", "bogus"]).unknown[0]).toContain("--sort");
    expect(parseArgs(["--heavy-json"]).unknown).toEqual(["--heavy-json 缺一个文件路径"]);
    expect(parseArgs(["--sort", "ms"]).sort).toBe("ms");
  });

  it("`--sort ms` 与 `--heavy-json` 走通 CLI（读不到那份文件只念一句，不让整表崩）", () => {
    const got = runCli(["--sort", "ms", "--heavy-json", ".tmp/不存在的一份读数.json"]);
    expect(got.code).toBe(0);
    expect(got.output).toContain("只读读数");
  });
});

describe("gates:roi —— 拖着多少用例行", () => {
  it("按 basename / 去扩展名的 stem 点名（子进程起的用例追 import 图追不到）", () => {
    expect(
      testWeight(
        new Map([["tests/x.test.ts", { loc: 100, text: "与它无关的一份用例" }]]),
        "scripts/gates/check-dim.cjs",
      ),
    ).toEqual({ files: 0, lines: 0 });
    expect(
      testWeight(
        new Map([["tests/y.test.ts", { loc: 40, text: "跑 node scripts/gates/check-dim.cjs" }]]),
        "scripts/gates/check-dim.cjs",
      ),
    ).toEqual({ files: 1, lines: 40 });
    expect(
      testWeight(
        new Map([["tests/z.test.ts", { loc: 7, text: "去扩展名写法 check-dim 也算" }]]),
        "scripts/gates/check-dim.cjs",
      ),
    ).toEqual({ files: 1, lines: 7 });
  });
});

describe("gates:roi —— 维护热度", () => {
  it("数「点名它的未并入碎片」份数（并入 CHANGELOG 就不再计数 ⇒ 老门禁天然偏低）", () => {
    const frags = new Map([
      ["a.md", "改了 `check-dim.cjs` 的判据"],
      ["b.md", "与它无关"],
      ["c.md", "去扩展名写法 check-dim 也算"],
    ]);
    expect(fragmentMentions(frags, "scripts/gates/check-dim.cjs")).toBe(2);
  });

  it("`churn` 拿不到（null）不折成 0：排序时按 0 参与，但读数里仍是 null", () => {
    const rows = buildRows({
      steps: [{ label: "标签 A", argv: ["node", "scripts/gates/check-a.cjs"] }],
      d0: new Set<string>(),
      timings: new Map(),
      tests: new Map(),
      fragments: new Map(),
      churn: null,
    });
    expect(rows.every((r) => r["churn"] === null)).toBe(true);
  });
});

describe("gates:roi —— 维护热度：一次 git 全取", () => {
  it("读路径的 git 调用带 `-c core.quotePath=false`（中文名文档不会被转义成恒 0）", () => {
    /* 本仓有 20+ 份中文名规范文档：默认 `core.quotePath=true` 会把它们的路径变成
     * `"docs/standards/15-\351\231\204\345\275\225.md"`，与真路径对不上 ⇒ 维护热度那一栏
     * 对那些文件恒数成 0。静态判据在 tests/git-path-quoting.test.ts，这里钉住本脚本带它。 */
    const src = readFileSync(path.join(ROOT, "scripts", "gates", "gate-roi-parts.mjs"), "utf8");
    expect(src).toContain("core.quotePath=false");
  });

  it("`churnMap()` 在这份检出里读得到（不是 null），且给的是「路径 → 提交数」", () => {
    const counts = churnMap(90);
    expect(counts).not.toBeNull();
    /* 正面钉住「不是恒 0」：README.md 在 90 天里必被改过。不拿本文件断言 —— 它此刻
     * 还没进 git log，未提交的树读到的是 0，那是正当读数而不是判据坏了。 */
    expect(counts?.get("README.md") ?? 0).toBeGreaterThan(0);
  });
});

describe("gates:roi —— 排序（候选不是判决）", () => {
  it("维护热度低 + 自己重的排前面", () => {
    const rows = fakeRows([
      { churn: 9, fragments: 1, loc: 100 },
      { churn: 1, fragments: 0, loc: 200 },
      { churn: 1, fragments: 0, loc: 500 },
    ]);
    const sorted = sortForReview(rows);
    expect(sorted.map((r) => r["script"])).toEqual([
      "scripts/gates/x2.cjs",
      "scripts/gates/x1.cjs",
      "scripts/gates/x0.cjs",
    ]);
  });

  it("空表不炸（读不到步骤时由调用点退 2，排序这一层返回空数组）", () => {
    expect(sortForReview([])).toEqual([]);
  });
});

describe("gates:roi —— CLI 三态", () => {
  it("全表读数退 0，输出里带边界那三条声明", () => {
    const got = runCli([]);
    expect(got.code).toBe(0);
    expect(got.output).toContain("只读读数");
    expect(got.output).toContain("在册 ≠ 出勤");
    expect(got.output).toContain("候选");
  });

  it("`--json` 出的是可解析的一份 JSON（带 rows 与耗时口径）", () => {
    const got = runCli(["--json"]);
    expect(got.code).toBe(0);
    /* 运行时守卫收窄（不写 `as` 断言）：JSON.parse 给的是 unknown。 */
    const parsed: unknown = JSON.parse(got.output);
    const shape: { rows?: unknown; windowDays?: unknown } =
      typeof parsed === "object" && parsed !== null ? parsed : {};
    expect(Array.isArray(shape.rows)).toBe(true);
    expect(shape.windowDays).toBe(90);
  });

  it("`--top N` 只打 N 行（并念出全表条数）", () => {
    const got = runCli(["--top", "2"]);
    expect(got.code).toBe(0);
    expect(got.output).toContain("只打了前 2 条");
  });

  it("它自己不在钩子里（读数器不是闸）—— 钩子文本里没有它", () => {
    const hook = readFileSync(path.join(ROOT, ".githooks", "pre-commit"), "utf8");
    expect(hook).not.toContain("gate-roi.mjs");
  });
});

/** 起一次 CLI；失败形状用运行时守卫取字段，不走 `as` 断言。 */
function runCli(
  args: Array<string>,
  extraEnv: Record<string, string | undefined> = {},
): { code: number; output: string } {
  try {
    const output = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, [ROI_NO_AUTO_REFRESH_ENV]: "1", ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return { code: 0, output };
  } catch (error) {
    const e: { status?: unknown; stderr?: unknown; stdout?: unknown } =
      typeof error === "object" && error !== null ? error : {};
    return {
      code: typeof e.status === "number" ? e.status : 1,
      output: `${typeof e.stdout === "string" ? e.stdout : ""}${
        typeof e.stderr === "string" ? e.stderr : ""
      }`,
    };
  }
}
