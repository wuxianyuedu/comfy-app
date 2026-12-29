/**
 * 覆盖率配置的每条都要落到真实文件（规范 §11.7 / §18.6）：键都是路径 glob，vitest 只判报告里出现的文件，
 * 指向不存在文件的条目静默空转（本仓已撞两次，删 `train.ts` / `executor-scheduler.ts` 都留下悬空门槛）。
 * 判「键 ⇄ 磁盘」不判「键 ⇄ 报告」；键是 gitignore 风格转义需先脱转义；门槛取登记处具名导出，不读被开关摘空的默认档（#2669）。
 */
// 本用例运行期用 readdir 遍历下列仓库子树做全树断言（不是 import）——显式登记给
// 「受影响用例」增量面（规范 13 章 §13.5.8 声明机制；判据 scripts/gates/check-affected-readdir.cjs）：
// @affected-source src/
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import vitestConfig, { COVERAGE_THRESHOLDS } from "../vitest.config";

/** `check-format.cjs` 是无类型的 CJS：出口形状在这里做运行时守卫（B5 清账，不走 `as` 断言）。 */
type FormatModule = { globToRegExp: (glob: string) => RegExp };

function isFormatModule(value: unknown): value is FormatModule {
  return typeof value === "object" && value !== null && "globToRegExp" in value;
}

const requiredFormat: unknown =
  // oxlint-disable-next-line typescript/no-require-imports, typescript/no-var-requires -- 测试加载 CJS 判据模块
  require("../scripts/gates/check-format.cjs");

if (!isFormatModule(requiredFormat)) {
  throw new Error("check-format.cjs 的出口形状不对（缺 globToRegExp）");
}
const { globToRegExp } = requiredFormat;
const ROOT = path.resolve(import.meta.dirname, "..");

/** 配置里的 glob 是转义形态，磁盘路径不是 —— 比之前先脱转义。 */
const unescapeGlob = (glob: string) => glob.replaceAll("\\", "");

function sourceFiles(): Array<string> {
  const out: Array<string> = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else {
        out.push(path.relative(ROOT, abs).split(path.sep).join("/"));
      }
    }
  };
  walk(path.join(ROOT, "src"));
  return out;
}

/* 门槛读的是**登记处**那份具名导出，不是默认导出里的 `test.coverage.thresholds`
 * （ISSUE #2669：默认档下那份被开关摘空了 —— 拿它当输入，本判据就会在没人改任何门槛
 * 的那一天静默变成空转，而这正是本文件立单要治的「写着有、其实没人判」）。
 * `include` 没有开关，仍读默认导出。 */
/** vitest.config 的导出类型不展开 `test` 段：按需做运行时守卫，不走 `as` 断言（B5 清账）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function coverageSection(config: unknown):
  | {
      include?: Array<string>;
      thresholds?: Record<string, unknown>;
    }
  | undefined {
  if (!isRecord(config) || !isRecord(config["test"]) || !isRecord(config["test"]["coverage"])) {
    return undefined;
  }
  return config["test"]["coverage"];
}

const coverage = coverageSection(vitestConfig);

const includeEntries = coverage?.include ?? [];
const thresholdKeys = Object.keys(COVERAGE_THRESHOLDS).filter(
  (key) => typeof COVERAGE_THRESHOLDS[key] === "object",
);

const files = sourceFiles();

function matchedCount(glob: string): number {
  const re = globToRegExp(unescapeGlob(glob));
  return files.filter((f) => re.test(f)).length;
}

/** 一个文件是否落在 `coverage.include` 的命中面里（报告的收集面由它决定）。 */
function includeHit(file: string): boolean {
  return includeEntries.some((glob) => globToRegExp(unescapeGlob(glob)).test(file));
}

describe("覆盖率配置的每一条都要落到真实文件", () => {
  it("配置真的解析出了两份清单（解析失效时本条要红，不要静默绿）", () => {
    expect(coverage, "vitest.config.ts 的 test.coverage 解析不到了").toBeTruthy();
    expect(includeEntries.length).toBeGreaterThan(0);
    expect(thresholdKeys.length).toBeGreaterThan(0);
  });

  it("判定是开关、登记是账：默认档摘空的是「交给 vitest 的那一份」，不是登记处", () => {
    /* ISSUE #2669 带进来的那条形状，所以两侧都要判，只判一侧就退回本次要修的状态：
     *   · **登记处**在任何档位都必须满 —— 本文件的清单从它取；
     *   · **交给 vitest 的那一份**才随开关走 —— 它决定退码。
     * 期望由当前环境自己推（不写死档位），所以 `COMFY_COVERAGE_ENFORCE=1` 那一档下
     * 这一条不假红；而「开关没接上」（默认档仍带着门槛）会被那一支 `toBe(0)` 当场抓到。 */
    const enforce = process.env["COMFY_COVERAGE_ENFORCE"] === "1";
    const registered = Object.keys(COVERAGE_THRESHOLDS).length;
    expect(registered, "登记处空了 —— 门槛被连账一起摘掉，本判据从此没有对象").toBeGreaterThan(100);
    const applied = Object.keys(coverageSection(vitestConfig)?.thresholds ?? {}).length;
    expect(
      applied,
      enforce
        ? "硬档下该把登记处整份交给 vitest（读到不等 ⇒ 开关接反）"
        : "默认档该摘空的是**判定**而不是账（读到非 0 ⇒ 开关没接上，CI 仍会因整体覆盖率红）",
    ).toBe(enforce ? registered : 0);
  });

  it("匹配器本身不是空转：include 合起来要覆盖到成规模的源文件", () => {
    const reached = files.filter(includeHit);
    expect(
      reached.length,
      `include 共 ${includeEntries.length} 条却只命中 ${reached.length} 个文件 —— 先怀疑匹配口径`,
    ).toBeGreaterThan(100);
  });

  it("每一条 glob 都按 `src/` 开头（不承认仓库外的条目）", () => {
    const offRoot = [...includeEntries, ...thresholdKeys].filter(
      (entry) => !unescapeGlob(entry).startsWith("src/"),
    );
    expect(offRoot, `这些覆盖率条目不在 src/ 面里：\n${offRoot.join("\n")}`).toEqual([]);
  });

  it("coverage.include 的每一项都匹配到至少一个真实文件", () => {
    const dangling = includeEntries.filter((glob) => matchedCount(glob) === 0);
    expect(
      dangling,
      `这些 include 条目指向不存在的文件（门槛挂在判据不认识的路径上）：\n${dangling.join("\n")}`,
    ).toEqual([]);
  });

  it("coverage.thresholds 的每一个键都匹配到至少一个真实文件", () => {
    const dangling = thresholdKeys.filter((glob) => matchedCount(glob) === 0);
    expect(
      dangling,
      `这些门槛条目指向不存在的文件，等于一扇没人判的门：\n${dangling.join("\n")}`,
    ).toEqual([]);
  });

  it("coverage.thresholds 的每个键都要被 include 命中（只加门槛忘加 include = 门槛静默失效，ISSUE #4602）", () => {
    /* 「键 → 磁盘文件存在」只证明文件在，不证明它进得了覆盖率报告：报告的收集面由
     * `coverage.include` 决定。门槛键指向的真实文件若一条 include 都不命中，门槛在
     * 报告里就没有对象，全仓照样绿 —— 历史事故族（ui/file-picker.tsx、custom-nodes、
     * DraftIntegrityHint）都是「加门槛忘加 include」。这里判：每个门槛键匹配到的
     * 真实文件，必须至少有一个落在 include 的命中面里（键的面整体脱靶才算红，
     * 部分命中时门槛对命中到的文件仍有牙）。 */
    const uncovered = thresholdKeys.filter((key) => {
      const keyRe = globToRegExp(unescapeGlob(key));
      const keyFiles = files.filter((f) => keyRe.test(f));
      return keyFiles.length > 0 && !keyFiles.some(includeHit);
    });
    expect(
      uncovered,
      `这些门槛键的匹配文件全部不在 include 的收集面里 —— 门槛在报告里没有对象，静默失效：\n${uncovered.join("\n")}`,
    ).toEqual([]);
  });

  it("只加门槛忘加 include 的键会被当场抓出（判据真的有牙）", () => {
    /* 反向自证（与上面 matchedCount 的探针同款）：拿一个磁盘上真实存在、但不被
     * 任何 include 命中的文件伪装成门槛键 —— 上面的对账判据必须能把它标红；
     * 若 src/ 下找不出这样的文件（收集面全覆盖），本条当场红，提示换探针。 */
    const outside = files.find((f) => !includeHit(f));
    expect(outside, "src/ 下没有 include 之外的文件，探针造不出来了").toBeTruthy();
    const probe = outside!;
    const probeFiles = files.filter((f) => globToRegExp(unescapeGlob(probe)).test(f));
    expect(probeFiles.length, "探针键匹配不到自身").toBeGreaterThan(0);
    expect(
      probeFiles.some(includeHit),
      `${probe} 竟被 include 命中 —— 探针失效，请换一个文件`,
    ).toBe(false);
  });

  it("删掉一条真实档会让本判据变红（判据真的有牙）", () => {
    /* 反向自证：拿一个磁盘上确定存在的文件构造断言，确认 matchedCount>0 ——
     * 若匹配口径哪天坏掉，这一条会先红，而不是让上面两条一起变成恒绿。 */
    const probe = "src/lib/endpoints.ts";
    expect(statSync(path.join(ROOT, probe)).isFile(), `${probe} 不在了？`).toBe(true);
    expect(matchedCount(probe), `${probe} 匹配不上，说明匹配口径坏了`).toBeGreaterThan(0);
  });
});
