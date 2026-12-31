/**
 * `scripts/lib` 公共运行时迁移棘轮（`scripts/gates/check-scripts-runtime-ratchet.cjs`）的契约。
 *
 * 三件：① 纯判断（涨了 / 名单外命中）方向对；② 真仓读数 ⇄ 基线、`plan` 与现算一致；
 * ③ 沙箱里 `--update` 拒涨（与其余棘轮同一条口径）。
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
  measureRuntimeMigration,
  pendingByDomain,
} from "../scripts/lib/runtime-metrics.mjs";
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
  const files = raw["files"];
  return { counts: numericCounts, files: typeof files === "number" ? files : 0, hits: stringHits };
}

const temps: Array<string> = [];
afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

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
    expect(domains.length).toBeGreaterThan(5);
    expect(domains.reduce((n, d) => n + d.files, 0)).toBeGreaterThan(0);
    expect(domains.at(0)?.files ?? 0).toBeGreaterThanOrEqual(domains.at(-1)?.files ?? 0);
  });

  it("生成态清单与现算一致（改脚本忘刷清单 ⇒ 红）", () => {
    expect(readFileSync(PLAN, "utf8")).toBe(renderPlan(measured));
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
