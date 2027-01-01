/**
 * `scripts/lib` 公共运行时迁移棘轮（`scripts/gates/check-scripts-runtime-ratchet.cjs`）的契约。
 *
 * 四件：① 纯判断（涨了 / 名单外命中）方向对；② 真仓读数 ⇄ 基线、`plan` 与现算一致；
 * ③ 沙箱里 `--update` 拒涨（与其余棘轮同一条口径）；④ 进度与分批计划可复核
 * （每批的份数现算、域归批无遗漏、「较上批」只在真降了才换）。
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  buildBaseline,
  driftProblems,
  growthProblems,
  main,
  newHitProblems,
  parseFlags,
  renderPlan,
} from "../scripts/gates/check-scripts-runtime-ratchet.cjs";
import {
  PATTERNS,
  formatProgressLine,
  measureRuntimeMigration,
  migratedScripts,
  pendingByDomain,
  progressOf,
} from "../scripts/lib/runtime-metrics.mjs";
import {
  MIGRATION_BATCHES,
  batchOf,
  planBatches,
} from "../scripts/lib/runtime-migration-batches.mjs";
import { expectActionableRefusal } from "./helpers/ratchet-refusal";
import { isRecord } from "~/lib/is-record";

const ROOT = path.resolve(import.meta.dirname, "..");
const BASELINE = path.join(ROOT, "scripts/gates/.scripts-runtime-ratchet-baseline.json");
const PLAN = path.join(ROOT, "scripts/lib/runtime-migration-plan.md");

/** 基线形状（用例读真仓基线时用；形状不对直接抛，不当成空账继续判）。 */
function readBaseline(): {
  counts: Record<string, number>;
  files: number;
  hits: Record<string, Array<string>>;
  previous: Record<string, number>;
} {
  const raw: unknown = JSON.parse(readFileSync(BASELINE, "utf8"));
  if (!isRecord(raw)) {
    throw new TypeError("基线形状不对");
  }
  const counts = isRecord(raw["counts"]) ? raw["counts"] : {};
  const hits = isRecord(raw["hits"]) ? raw["hits"] : {};
  const numericCounts: Record<string, number> = {};
  for (const [key, value] of Object.entries(counts)) {
    if (typeof value === "number") {
      numericCounts[key] = value;
    }
  }
  const stringHits: Record<string, Array<string>> = {};
  for (const [key, value] of Object.entries(hits)) {
    if (Array.isArray(value)) {
      stringHits[key] = value.filter((rel): rel is string => typeof rel === "string");
    }
  }
  const rawPrevious = raw["previous"];
  const previous: Record<string, number> = {};
  if (isRecord(rawPrevious)) {
    for (const [key, value] of Object.entries(rawPrevious)) {
      if (typeof value === "number") {
        previous[key] = value;
      }
    }
  }
  const files = raw["files"];
  return {
    counts: numericCounts,
    files: typeof files === "number" ? files : 0,
    hits: stringHits,
    previous,
  };
}

const temps: Array<string> = [];
afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 读一份基线 JSON（先落 unknown 再逐字段收窄，不用类型断言）。 */
function readBaselineFrom(file: string): {
  counts: Record<string, number>;
  previous: Record<string, number>;
} {
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  const record = isRecord(raw) ? raw : {};
  const numeric = (value: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (!isRecord(value)) {
      return out;
    }
    for (const [key, v] of Object.entries(value)) {
      if (typeof v === "number") {
        out[key] = v;
      }
    }
    return out;
  };
  return {
    counts: numeric(record["counts"]),
    previous: numeric(record["previous"]),
  };
}

/** 起一棵最小 git 仓库：两个脚本各带一条形态，供沙箱里的 --update 拒涨用例跑。 */
function makeRepo(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "scripts-runtime-"));
  temps.push(dir);
  mkdirSync(path.join(dir, "scripts/gates"), { recursive: true });
  mkdirSync(path.join(dir, "scripts/lib"), { recursive: true });
  writeFileSync(path.join(dir, "scripts/gates/legacy.cjs"), "process.stdout.write('hi');\n");
  writeFileSync(path.join(dir, "scripts/gates/clean.cjs"), "console.log('ok');\n");
  const run = (...args: Array<string>) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  run("init", "-q", "-b", "master");
  run("config", "user.email", "t@example.com");
  run("config", "user.name", "t");
  run("config", "commit.gpgsign", "false");
  run("add", "-A");
  run("commit", "-q", "-m", "seed");
  return dir;
}

describe("check-scripts-runtime-ratchet —— 纯判断", () => {
  it("涨了就说出来、没涨就空", () => {
    expect(growthProblems({ spawnDirect: 1 }, { spawnDirect: 1 })).toEqual([]);
    expect(growthProblems({ spawnDirect: 2 }, { spawnDirect: 1 })).toHaveLength(1);
    expect(growthProblems({ spawnDirect: 0 }, { spawnDirect: 1 })).toEqual([]);
    const message = growthProblems({ stdoutWrite: 5 }, { stdoutWrite: 3 }).join("\n");
    expect(message).toContain("stdoutWrite");
    expect(message).toContain("3 份 → 现在 5 份");
  });

  it("名单之外的新命中点名文件与形态，名单内的旧命中不吭声", () => {
    const baselineHits = { stdoutWrite: ["scripts/gates/legacy.cjs"] };
    expect(newHitProblems({ stdoutWrite: ["scripts/gates/legacy.cjs"] }, baselineHits)).toEqual([]);
    const fresh = newHitProblems(
      { stdoutWrite: ["scripts/gates/legacy.cjs", "scripts/gates/new.cjs"] },
      baselineHits,
    );
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toContain("scripts/gates/new.cjs");
    expect(fresh[0]).toContain("process.stdout.write");
  });

  it("名单 ⇄ 现算漂了要报（有人改了脚本不刷账的那种）", () => {
    const measured = { counts: { spawnDirect: 1 }, hits: { spawnDirect: ["scripts/a.mjs"] } };
    const same = { counts: { spawnDirect: 1 }, hits: { spawnDirect: ["scripts/a.mjs"] } };
    expect(driftProblems(measured, same)).toEqual([]);
    const drift = driftProblems(measured, {
      counts: { spawnDirect: 1 },
      hits: { spawnDirect: [] },
    });
    expect(drift).toHaveLength(1);
    expect(drift[0]).toContain("名单与现算不符");
  });

  it("进度行把互斥二分类与可重叠的已迁数分开念，避免三数相加被误算", () => {
    const line = formatProgressLine({
      face: 672,
      migrated: 18,
      pendingFiles: 286,
      cleanFiles: 386,
      pendingTotal: 432,
      deltaTotal: -1,
    });
    expect(line).toContain(
      "待迁移面 672 份 = 仍待迁（命中至少一条形态）286 份 + 干净（一条都不占）386 份",
    );
    expect(line).toContain("其中已 import 公共层 18 份（与上述两类口径不同、可重叠，不可相加）");
    expect(line).toContain("三条形态合计 432 份次（较上批 −1）");
    expect(line).not.toContain("已迁 18 / 672 份 · 仍待迁");
  });

  it("parseFlags：拼错进 bad（退 2 的依据），五个旗标各自独立", () => {
    expect(parseFlags(["--report", "--json"]).bad).toEqual([]);
    expect(parseFlags(["--report", "--json"]).report).toBe(true);
    expect(parseFlags(["--report", "--json"]).json).toBe(true);
    expect(parseFlags(["--update"]).update).toBe(true);
    expect(parseFlags(["--init"]).init).toBe(true);
    expect(parseFlags(["--write-plan"]).writePlan).toBe(true);
    expect(parseFlags(["--wat"]).bad).toEqual(["--wat"]);
  });
});

describe("check-scripts-runtime-ratchet —— 真仓读数", () => {
  const measured = measureRuntimeMigration(ROOT);
  const baseline = readBaseline();

  it("三条形态的口径都在 PATTERNS 里（口径非空，不然「零命中」是恒绿的另一种写法）", () => {
    expect(PATTERNS.map((p) => p.id)).toEqual(["spawnDirect", "stdoutWrite", "argvSlice"]);
    for (const p of PATTERNS) {
      expect(p.runtime, `${p.id} 没写该改走什么`).toBeTruthy();
    }
  });

  it("真仓读数没涨、名单与现算一致", () => {
    expect(growthProblems(measured.counts, baseline.counts)).toEqual([]);
    expect(driftProblems(measured, baseline)).toEqual([]);
    expect(newHitProblems(measured.hits, baseline.hits)).toEqual([]);
  });

  it("按域待迁移清单与非零的域都在（现算非空，防止扫描面退化后「什么都没命中」）", () => {
    const domains = pendingByDomain(ROOT);
    const remaining =
      (measured.counts["spawnDirect"] ?? 0) +
      (measured.counts["stdoutWrite"] ?? 0) +
      (measured.counts["argvSlice"] ?? 0);
    expect(domains.length === 0).toBe(remaining === 0);
    expect(domains.reduce((n, d) => n + d.files, 0) > 0).toBe(remaining > 0);
    expect(domains.at(0)?.files ?? 0).toBeGreaterThanOrEqual(domains.at(-1)?.files ?? 0);
  });

  it("生成态清单与现算一致（改脚本忘刷清单 ⇒ 红）", () => {
    expect(readFileSync(PLAN, "utf8")).toBe(renderPlan(measured));
  });
});

describe("check-scripts-runtime-ratchet —— 迁移进度与分批计划", () => {
  const measured = measureRuntimeMigration(ROOT);
  const domains = pendingByDomain(ROOT);
  const baseline = readBaseline();
  const progress = progressOf(measured, migratedScripts(ROOT), baseline.previous);

  it("四个数各答一件事，且 cleanFiles 不是 face − migrated（那一格最容易被读错）", () => {
    expect(progress.face).toBe(measured.files);
    expect(progress.migrated).toBeGreaterThan(0);
    expect(progress.migrated).toBeLessThanOrEqual(progress.face);
    /* `cleanFiles` = 一条形态都不占的面 − 与 `migrated` 口径不同，两条腿各自自洽 */
    expect(progress.cleanFiles).toBe(progress.face - progress.pendingFiles);
    expect(progress.pendingFiles).toBeGreaterThan(0);
    /* 两个数**口径不同**：已 import 公共层的脚本里仍有命中这三条形态的（迁了底座、
     * 没迁这三条线），所以 `pendingFiles` 与 `migrated` 相减得不到「迁完的份数」。 */
    const pending = new Set(Object.values(measured.hits).flat());
    const stillPending = migratedScripts(ROOT).filter((rel) => pending.has(rel));
    expect(
      stillPending.length,
      "已迁脚本里一份都不再命中形态了 —— 那 `cleanFiles` 与 `face − migrated` 就分不开",
    ).toBeGreaterThan(0);
    expect(progress.cleanFiles).not.toBe(progress.face - progress.migrated);
  });

  it("逐形态的剩余与较上批可复核：delta = 剩余 − 上一批，合计等于各形态之和", () => {
    expect(progress.forms.map((f) => f.id)).toEqual(PATTERNS.map((p) => p.id));
    for (const f of progress.forms) {
      expect(f.remaining).toBe(Number(measured.counts[f.id] ?? 0));
      expect(f.delta).toBe(f.remaining - f.previous);
    }
    expect(progress.pendingTotal).toBe(progress.forms.reduce((n, f) => n + f.remaining, 0));
    expect(progress.deltaTotal).toBe(progress.pendingTotal - progress.previousTotal);
  });

  it("基线记着 previous（没有它「较上批」只能是现值跟自己比的 0）", () => {
    expect(Object.keys(baseline.previous).sort()).toEqual(PATTERNS.map((p) => p.id).sort());
    for (const p of PATTERNS) {
      expect(Number(baseline.previous[p.id]), `${p.id} 缺 previous`).toBeGreaterThanOrEqual(
        Number(baseline.counts[p.id] ?? 0),
      );
    }
  });

  it("分批计划覆盖每一个待迁移域，且一份域只归一批（漏掉的域没人对它负责）", () => {
    const planned = planBatches(domains);
    expect(planned.uncovered).toEqual([]);
    expect(planned.covered).toBe(domains.length);
    const batchesDomains = planned.batches.flatMap((b) => b.domains.map((d) => d.domain));
    expect(new Set(batchesDomains).size).toBe(batchesDomains.length);
    for (const d of domains) {
      expect(batchOf(d.domain), `${d.domain} 没归批`).not.toBeNull();
    }
  });

  it("每批的份数与形态计数都是现算的：合计 ⇄ 待迁移面逐条相等", () => {
    const planned = planBatches(domains);
    expect(planned.batches.reduce((n, b) => n + b.files, 0)).toBe(
      domains.reduce((n, d) => n + d.files, 0),
    );
    for (const b of planned.batches) {
      expect(b.files, `${b.id} 份数与它列的域对不上`).toBe(
        b.domains.reduce((n, d) => n + d.files, 0),
      );
      for (const [id, n] of Object.entries(b.forms)) {
        expect(
          PATTERNS.map((p) => p.id),
          `${b.id} 里有个不在册的形态 ${id}`,
        ).toContain(id);
        expect(n).toBeGreaterThan(0);
      }
    }
  });

  it("五批各有风险、周节奏与理由（漏了理由的批次读起来就是一句没有出路的待办）", () => {
    expect(MIGRATION_BATCHES.length).toBeGreaterThanOrEqual(3);
    for (const b of MIGRATION_BATCHES) {
      expect(b.id, "批次缺编号").toBeTruthy();
      expect(b.title.length, `${b.id} 缺标题`).toBeGreaterThan(3);
      expect(b.why.length, `${b.id} 的理由太短（写清为什么排这一批）`).toBeGreaterThan(20);
      expect(["低", "中", "高"], `${b.id} 的风险档`).toContain(b.risk);
      expect(b.week, `${b.id} 的周节奏`).toBeGreaterThan(0);
      expect(b.domains.length, `${b.id} 没有域`).toBeGreaterThan(0);
    }
    const weeks = MIGRATION_BATCHES.map((b) => b.week);
    expect(
      [...weeks].sort((a, b) => a - b),
      "批次顺序与周节奏不一致",
    ).toEqual(weeks);
  });
});

describe("check-scripts-runtime-ratchet —— --update 拒涨（沙箱）", () => {
  it("先落地基线 → 绿；再多一条命中 ⇒ 红；--update 拒绝且基线一字未改", () => {
    const dir = makeRepo();
    expect(main(["--init"], { root: dir })).toBe(0);
    const baselineFile = path.join(dir, "scripts/gates/.scripts-runtime-ratchet-baseline.json");
    const seeded = readFileSync(baselineFile, "utf8");
    expect(JSON.parse(seeded)).toMatchObject({ counts: { stdoutWrite: 1 } });

    /* ① 基线 ⇄ 现状：绿。 */
    expect(main([], { root: dir })).toBe(0);

    /* ② 再加一份命中 ⇒ 红（棘轮涨了 + 名单外命中）。判据按 `git ls-files` 取面，
     *    所以新脚本要先 `git add`（提交那一刻它本来就在索引里）。 */
    writeFileSync(path.join(dir, "scripts/gates/second.cjs"), "process.stdout.write('x');\n");
    execFileSync("git", ["add", "-A"], { cwd: dir });
    expect(main([], { root: dir })).toBe(1);

    /* ③ --update 必须拦下（拒涨），且基线一个字节都没变。 */
    expect(main(["--update"], { root: dir })).toBe(1);
    expect(readFileSync(baselineFile, "utf8")).toBe(seeded);
  });

  it("--update 把收紧前的份数记进 previous；没降的那次不收尾，上一批读数不被抹成 0", () => {
    const dir = makeRepo();
    expect(main(["--init"], { root: dir })).toBe(0);
    const baselineFile = path.join(dir, "scripts/gates/.scripts-runtime-ratchet-baseline.json");
    const read = () => readBaselineFrom(baselineFile);
    /* `--init` 落地时没有上一批：previous = counts（「较上批」只能是 0）。 */
    expect(read().previous).toEqual(read().counts);

    /* 没降就 --update：previous 一字不动（否则「上一批降了多少」被抹成 0）。 */
    expect(main(["--update"], { root: dir })).toBe(0);
    expect(read().previous).toEqual({ spawnDirect: 0, stdoutWrite: 1, argvSlice: 0 });

    /* 真降一批：迁掉那份 legacy，收紧后 previous 记的是收紧前的 1，counts 归零。 */
    writeFileSync(path.join(dir, "scripts/gates/legacy.cjs"), "console.log('ok');\n");
    execFileSync("git", ["add", "-A"], { cwd: dir });
    expect(main(["--update"], { root: dir })).toBe(0);
    const after = read();
    expect(after.counts["stdoutWrite"]).toBe(0);
    expect(after.previous["stdoutWrite"]).toBe(1);
  });

  it("拒涨那句话给出上涨态里可执行的下一步", () => {
    const dir = makeRepo();
    main(["--init"], { root: dir });
    writeFileSync(path.join(dir, "scripts/gates/second.cjs"), "process.stdout.write('x');\n");
    execFileSync("git", ["add", "-A"], { cwd: dir });
    const sink: Array<string> = [];
    const error = console.error;
    console.error = (...args: Array<unknown>) => {
      sink.push(args.map(String).join(" "));
    };
    try {
      expect(main(["--update"], { root: dir })).toBe(1);
    } finally {
      console.error = error;
    }
    expectActionableRefusal(sink.join("\n"), "check-scripts-runtime-ratchet.cjs");
  });

  it("基线不存在时 --update 退 2（不许当成「都干净」），--init 才建基线；基线已在时 --init 拒", () => {
    const dir = makeRepo();
    expect(main(["--update"], { root: dir })).toBe(2);
    expect(main(["--init"], { root: dir })).toBe(0);
    expect(main(["--init"], { root: dir })).toBe(2);
  });

  it("拼错的旗标退 2", () => {
    const dir = makeRepo();
    main(["--init"], { root: dir });
    expect(main(["--wat"], { root: dir })).toBe(2);
  });

  it("--report 人读输出自带口径：已 import 公共层单列并标明可重叠", () => {
    const dir = makeRepo();
    writeFileSync(
      path.join(dir, "scripts/gates/legacy.cjs"),
      'import { emitGateResult } from "../lib/gate.mjs";\nprocess.stdout.write("x");\n',
    );
    expect(main(["--init"], { root: dir })).toBe(0);
    const sink: Array<string> = [];
    const log = console.log;
    console.log = (...args: Array<unknown>) => {
      sink.push(args.map(String).join(" "));
    };
    try {
      expect(main(["--report"], { root: dir })).toBe(0);
    } finally {
      console.log = log;
    }
    const text = sink.join("\n");
    expect(text).toContain(
      "待迁移面 2 份 = 仍待迁（命中至少一条形态）1 份 + 干净（一条都不占）1 份",
    );
    expect(text).toContain("其中已 import 公共层 1 份（与上述两类口径不同、可重叠，不可相加）");
  });
});

describe("check-scripts-runtime-ratchet —— 基线形状", () => {
  it("buildBaseline 的名单按文件名排序（diff 稳定）", () => {
    const built = buildBaseline({
      files: 2,
      counts: { stdoutWrite: 2 },
      hits: { stdoutWrite: ["scripts/b.mjs", "scripts/a.mjs"] },
    });
    expect(built.hits["stdoutWrite"]).toEqual(["scripts/a.mjs", "scripts/b.mjs"]);
  });
});
