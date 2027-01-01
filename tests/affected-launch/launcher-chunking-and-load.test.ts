// 受影响用例启动器的判据（原 `tests/hook-affected-launch.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：分块、负载自适应、第 1 遍的三档判决。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isTimeoutShaped } from "../../scripts/affected-tests/affected-launch-load-retry.mjs";
import {
  planLaunches,
  resolveVitestEntry,
  SAFE_ARGV_BUDGET,
} from "../../scripts/affected-tests/run-affected-tests.mjs";
import { classifyFirstPass } from "../../scripts/affected-tests/affected-launch-retry-verdict.mjs";
import { stripComments } from "../helpers/strip-comments";
import {
  ROOT,
  HOOK_PATH,
  SPAWN_LAYER_PATH,
  readLauncherSource,
  syntheticFiles,
  cGroupBody,
} from "../helpers/affected-launch-fixtures";

describe("受影响用例的启动器", () => {
  it("分块不丢不重，且顺序与输入一致", () => {
    const files = syntheticFiles(400);
    /* 用一个**故意小**的预算来逼出多块：判据要的是「分块策略不丢用例」这条性质，
     * 而不是「400 条恰好会超真实的 24000」那种会随模板长度腐烂的算术。 */
    const chunks = planLaunches(files, 4000);
    const flattened = chunks.flat();
    expect(flattened).toEqual(files);
    expect(flattened).toHaveLength(files.length);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.join(" ").length).toBeLessThanOrEqual(4000);
    }
  });

  it("每一块的命令行都不超预算（预算放大到真实值也一样）", () => {
    const files = syntheticFiles(1200);
    for (const chunk of planLaunches(files, SAFE_ARGV_BUDGET)) {
      expect(chunk.join(" ").length).toBeLessThanOrEqual(SAFE_ARGV_BUDGET);
    }
    expect(planLaunches(files, SAFE_ARGV_BUDGET).flat()).toHaveLength(1200);
  });

  it("实测那份清单的长度在预算内 —— 只起一次（钩子把三次冷启合成一次的那笔账不能倒退）", () => {
    /* 真实值：一次改 22 个文件的提交算出 229 个用例 / 10840 字符，正是它顶穿了
     * cmd.exe 的 8191 却仍在 node 直起的预算内。按同样的规模合成一份，必须是一整块。 */
    const files = syntheticFiles(229);
    const joined = files.join(" ");
    expect(joined.length).toBeGreaterThan(8191);
    expect(joined.length).toBeLessThanOrEqual(SAFE_ARGV_BUDGET);
    expect(planLaunches(files, SAFE_ARGV_BUDGET)).toHaveLength(1);
  });

  it("单条路径就超预算时点名红，不静默丢掉它", () => {
    const tooLong = [`src/${"a".repeat(SAFE_ARGV_BUDGET)}.test.ts`];
    expect(() => planLaunches(tooLong, SAFE_ARGV_BUDGET)).toThrow(/单个路径就超过命令行长预算/);
  });

  it("空清单不产出任何一块 —— 阻断由调用方负责（否则 vitest 会跑成全量）", () => {
    expect(planLaunches([])).toEqual([]);
  });

  it("vitest 的 ESM 入口在本机解析得到（写死 node_modules 路径会指到空气上）", () => {
    const entry = resolveVitestEntry();
    expect(entry.endsWith("vitest.mjs")).toBe(true);
    // pnpm 布局下真身在 `.pnpm/vitest@<ver>…/node_modules/vitest/`，顶层是链接。
    expect(entry.replaceAll("\\", "/")).toContain("/vitest/");
  });

  it("启动器不经 shell 层：起的是 node 自己，且没有 shell:true", () => {
    /* 两处都读且都剥注释：真正起进程的代码已移到 `scripts/affected-tests/affected-launch-spawn.mjs`，主文件里
     * 只剩机制说明；反向断言也读那份不直接起进程的文件 ⇒ 起进程层写 `shell: true` 也不会红。剥注释治「注释里提过也算」，
     * 读对文件治「扫错对象」，两样都要。 */
    const src = stripComments(readLauncherSource(), { trailing: true });
    const spawnLayer = stripComments(readFileSync(SPAWN_LAYER_PATH, "utf8"), { trailing: true });
    expect(
      src.length,
      "剥完注释的启动器不能是空文 —— 空串会让下面所有反向断言恒真（假绿的极型）",
    ).toBeGreaterThan(0);
    expect(spawnLayer.length, "起进程那一层不能读成空文（同上）").toBeGreaterThan(0);
    /* 正向钉在**真起进程的那一层**：走公共运行时执行器，入口那一份只剩机制注释，不再是这件事的证据。 */
    expect(spawnLayer).toContain("runGateStep(");
    expect(spawnLayer).not.toContain("spawnSync(");
    expect(spawnLayer).toContain("process.execPath");
    /* 反向两份都钉：入口与起进程层都不许出现这三种形态。 */
    for (const [label, text] of [
      ["入口", src],
      ["起进程那一层", spawnLayer],
    ] as const) {
      expect(text, `${label}：不许经 shell 层起进程`).not.toMatch(/shell:\s*true/);
      // 反向：不许退回「把清单交给 pnpm/exec 的 cmd shim」那一条链。
      expect(text, `${label}：不许退回 pnpm exec 那条 cmd shim`).not.toMatch(
        /pnpm\s+exec\s+vitest/,
      );
      expect(text, `${label}：不许用 npx（AGENTS 硬规则 1）`).not.toMatch(/npx\s+vitest/);
    }
  });

  it("钩子的 C 组走这个入口，且不再把清单直接拼成 `pnpm exec vitest run $files`", () => {
    const hook = readFileSync(HOOK_PATH, "utf8");
    // 扫描面非空：C 组整块被改名时「零命中」会长得像「都接好了」。
    expect(hook).toContain("run_group C");
    const body = cGroupBody(hook);
    expect(body).not.toBe("");
    expect(body).toMatch(/node\s+scripts\/affected-tests\/run-affected-tests\.mjs/);
    expect(body).not.toMatch(/pnpm\s+exec\s+vitest/);
    expect(body).not.toMatch(/\$files/);
  });

  it("反向证明：注掉那一行、或退回旧拼法，都必须被照出来", () => {
    /* 这一条专防「判据在注释上命中」：本文件上方的机制说明里也写着那个文件名，
     * 只看整份文本的 toContain 分不出「在执行」与「已被静音」。教训来自落地的
     * `tests/doc-check-hook-wiring.test.ts`（规范 §13.5.8「在场判据要解析」）。 */
    const muted = [
      'run_group C "结构守护测试" sh -c \'',
      "  # node scripts/affected-tests/run-affected-tests.mjs",
      "'",
    ].join("\n");
    expect(cGroupBody(muted)).toBe("");

    const oldShape = [
      'run_group C "结构守护测试" sh -c \'',
      "  files=$(node scripts/affected-tests/affected-tests.mjs) || exit 1",
      "  pnpm exec vitest run --maxWorkers=4 $files'",
    ].join("\n");
    const oldBody = cGroupBody(oldShape);
    expect(oldBody).toMatch(/pnpm\s+exec\s+vitest/);
    expect(oldBody).not.toMatch(/node\s+scripts\/run-affected-tests\.mjs/);
  });
});

/**
 * C 组负载自适应：超时形态失败自动隔离复跑（load≈77 时 `ratchet-update-guards.test.ts` 120s 超时，复跑 32/32 全绿）。
 * 规范 §13.6.4 / base-check 第五态 `load-flake` 早定口径，缺的是执行者。四条：指纹与 `TIMEOUT_SIGNATURES` 逐条同源
 * （漂移＝同一红两个判别式）、真断言红不复跑、复跑只更隔离（`--no-file-parallelism`，禁抬预算）且只一次。
 */
describe("受影响用例的启动器 —— 负载自适应（超时形态自动隔离复跑）", () => {
  /* 整档反向断言剥注释判（那次改动 同上一条的理由）：这一族里「不许出现抬预算的形态」
   * 是最容易被一句解释性注释假绿掉的。正向那几条（串行旗标在场等）也一并吃剥完的文本 ——
   * 它们判的是**代码**里真接着这一步，注释里提一句不算接。 */
  const src = stripComments(readLauncherSource(), { trailing: true });
  expect(
    src.length,
    "剥完注释的启动器源码不能是空文 —— 这一整个 describe 的反向断言都会恒过",
  ).toBeGreaterThan(0);

  it("超时形态的判别式认得本仓库见到过的每一种原文", () => {
    for (const text of [
      "Test timed out in 120000ms.",
      "Hook timed out in 45000ms.",
      "[vitest-pool]: Failed to start forks worker",
      "Timeout waiting for worker to respond",
      "Exceeded timeout of 2000ms",
      "Timeout - Async callback was not invoked",
      "超时（30s）",
    ]) {
      expect(isTimeoutShaped(text), text).toBe(true);
    }
  });

  it("真断言红 / 起不来都不带指纹 —— 这一档决定「复不复跑」，认错就是放行一切", () => {
    for (const text of [
      "AssertionError: expected 3 to be 4",
      "Test Files 1 failed | 66 passed",
      "Error: Cannot find module 'x'",
      "ERR_MODULE_NOT_FOUND",
      "",
    ]) {
      expect(isTimeoutShaped(text), JSON.stringify(text)).toBe(false);
    }
  });

  it("指纹清单与 base-check 那一份逐条同源（漂移 = 同一件事两个判别式）", () => {
    /* 两份清单是同一件事（「这个红首先是负载读数」）在两个执行者上的落地：`base-check` 归第五态、启动器决定复不复跑。
     * 只抄正则不从 `base-check` import（它是 ESM 且带 CLI 入口，钩子不该背整条依赖链）；同源的代价就是这条断言。
     * 读落点是 `base-check/verdict.mjs`：判决层随 R5 拆分搬过去（主文件 1382→648 行），只读主文件会提取落空 ⇒
     * `theirs` 是空数组 ⇒ 断言静默空转。 */
    /* 读的落点跟着**职责**走：指纹清单随 R5 拆分搬进了
     * `scripts/affected-tests/affected-launch-load-retry.mjs`（`run-affected-tests.mjs` 越过 900 行硬闸，
     * 按「负载归因 vs 起进程」切开）。留在老地方读 ⇒ `pick` 落空 ⇒ 下面那条
     * `mine.length > 0` 当场红 —— 这条断言的意义正在这里，别为了它把清单抄回来。 */
    const launcherLayer = readFileSync(
      "scripts/affected-tests/affected-launch-load-retry.mjs",
      "utf8",
    );
    const baseCheck = readFileSync("scripts/base-check/verdict.mjs", "utf8");
    const pick = (text: string): Array<string> => {
      const block = /const TIMEOUT_SIGNATURES = \[(?<body>[\s\S]*?)\n\];/.exec(text);
      return (block?.groups?.["body"] ?? "")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("/"))
        .map((line) => line.replace(/,$/, ""));
    };
    const mine = pick(launcherLayer);
    const theirs = pick(baseCheck);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine).toEqual(theirs);
  });

  it("复跑只能更隔离：串行旗标在场，且没有任何抬预算的形态", () => {
    expect(src).toContain('"--no-file-parallelism"');
    // 抬预算那一侧的反向判据（这一档的主要敌人，见 §11.13 / §13.6.4）。
    expect(src).not.toMatch(/testTimeout\s*[:=]\s*\d/);
    expect(src).not.toMatch(/hookTimeout\s*[:=]\s*\d/);
    /* 判「传给 vitest 的实参里并发只许一处」：取数单位是**调用点**（`spawn(entry, [ … ])` 的实参），不是「某行同时含
     * `spawn(` 与 `--maxWorkers=`」—— 折行后那形读出 0 处，而语义没变。注释/文件头与 `resolveMaxWorkers` 的 `note`
     * 日志话术不算并发旋钮，把它算进来会让「谁在提示语里提并发谁就红」。全文件仍只有一处实参带并发旋钮。 */
    /* 提取形态跟**调用形状**走：oxfmt 在实参变长时折行；2026-10-30 起第一遍多一个第三参数 `timeout`（那次改动
     * 现场：无上界那一遍被平台掐断、零读数）。所以认「`spawn(` 之后到第一个 `]`」，两端放宽任意空白 —— 写死
     * `entry, [` 紧邻或 `] )` 在改动里会静默匹配不到，由下面 `toBeGreaterThanOrEqual(2)` 当场红兜住。 */
    const spawnSites = [...src.matchAll(/spawn\([\s\S]*?entry,\s*\[(?<args>[\s\S]*?)\]/g)].map(
      (m) => m.groups?.["args"] ?? "",
    );
    expect(
      spawnSites.length,
      "起 vitest 的调用点取不到两处 —— 提取落空会让下面每一条都对着空数组比",
    ).toBeGreaterThanOrEqual(2);
    const workerSites = spawnSites.filter((args) => args.includes("--maxWorkers="));
    expect(
      workerSites,
      `传进 vitest 的并发只该有一处（复跑必须更隔离，不许在这个方向上调）：${workerSites.join(" | ")}`,
    ).toHaveLength(1);
    // 接线到 `resolveMaxWorkers` 的解析结果（首跑的并发由它决定）。
    expect(workerSites[0]).toContain("${workers}");
    // 复跑那一次必须**不含**任何并发旗标（只加隔离，不给旋钮）。
    const retrySite = spawnSites.find((args) => args.includes("--no-file-parallelism"));
    expect(retrySite, "复跑那处实参还在吗？").toBeTruthy();
    expect(retrySite).not.toContain("--maxWorkers");
    /* 分文件读数**不许顶掉人类可读的输出**这件事不在这里判 —— 调用点这一段源码里
     * 只有 `...junitReportArgs(…)`，`--reporter=default` 那两个字面量在函数体里。
     * 判它的地方是下面「写的一侧与读的一侧必须是同一个布局」那一组（直接对函数返回值
     * 判），在这里判会变成「对着源码找一份不在这儿的东西」—— 恒假的那种判据。 */
    /* 读数文件名只许由 `junitReportArgs` 生成：两侧各写一份就会各漂一份，而漂开的形态
     * 是「永远读不到」，在这一格它等价于「这次没有读数」。 */
    for (const args of spawnSites) {
      expect(args).not.toMatch(/comfy-c-/);
    }
  });

  it("触发面：不带指纹时**先于复跑**返回（真断言红一次都不复跑）", () => {
    /* 判决（「这个红是什么形态」）跟着 `classifyFirstPass` 搬到了
     * `affected-launch-retry-verdict.mjs`（`runChunk` 撞 900 行硬闸那一刀），所以形状
     * 要**分两处**判：那一处判「指纹怎么读、三档怎么分」，这一处判「挡在复跑之前」。
     * 整条链的**行为**由下一节用注入的假 spawn 整个跑一遍（两向都断退出码）。 */
    const verdictSrc = readFileSync(
      path.join(ROOT, "scripts/affected-tests/affected-launch-retry-verdict.mjs"),
      "utf8",
    );
    const judge = /export function classifyFirstPass\([\s\S]*?\n\}/.exec(verdictSrc)?.[0];
    expect(judge, "classifyFirstPass 还在吗？").toBeTruthy();
    /* 指纹的取值面**只许**是失败段，不许回到整块输出（那次改动）：整块里住着
     * 全部用例的全部输出，那里按设计写着的 `Test timed out` 会替这一次的红签字。 */
    expect(judge, "指纹又在整块输出上判了？").not.toMatch(/isTimeoutShaped\(output\)/);
    expect(judge).toContain("failureSectionOf(output)");
    /* 装载失败那一档**必须**继续读整块：`AggregateError` 恰在失败明细之前那一段里。 */
    expect(judge).toContain("isLaunchFailureShaped(output)");

    const chunkFn = /export async function runChunk\([\s\S]*?\n\}/.exec(src)?.[0];
    expect(chunkFn, "runChunk 还在吗？").toBeTruthy();
    const guard = chunkFn?.indexOf("classifyFirstPass(res)") ?? -1;
    const retry = chunkFn?.indexOf(`"--no-file-parallelism"`) ?? -1;
    expect(guard).toBeGreaterThan(-1);
    expect(retry).toBeGreaterThan(-1);
    expect(guard, "指纹判断必须在复跑之前").toBeLessThan(retry);
    // 不带指纹那一支必须**返回非零**（不许静默继续）。
    const earlyReturn = /if \(firstPass\.kind === "red"\) \{[\s\S]*?return firstPass\.code;/.exec(
      chunkFn ?? "",
    );
    expect(earlyReturn, "不带指纹时应当直接阻断").toBeTruthy();
  });

  it("输出被抓在手里再原样回吐 —— 不抓就分不出「真断言红」与「机器太满」", () => {
    // 判决依赖输出内容，所以失败那一档不能再是 stdio:"inherit"。
    const spawnSrc = readFileSync(SPAWN_LAYER_PATH, "utf8");
    /* 签名带上第三个参数（`options`，2026-10-30 起第一遍那个 `timeout` 从这儿进）——
     * 匹配形态跟着签名走，别让它变成一条「改签名就静默失效」的判据。 */
    const spawn = /function spawnVitest\(entry, args, options[\s\S]*?\n\}/.exec(spawnSrc)?.[0];
    expect(spawn, "spawnVitest 还在吗？").toBeTruthy();
    expect(spawn).toContain('encoding: "utf8"');
    expect(spawn).toMatch(/process\.stdout\.write/);
    expect(spawn).toMatch(/process\.stderr\.write/);
    expect(spawn).not.toMatch(/stdio:\s*"inherit"/);
  });
});

/**
 * 指纹的取值面：只读失败段，不读整块输出（那次改动）。现场 build `cnb-u2e-1k619gnro`（那次改动）：一块里 3 条
 * `Test timed out` 让整块进隔离复跑，复跑买不起 ⇒ 整块按未判定退 2，可那三份文件的结论第一遍就写在那儿了。
 * 本节钉取数面（判据没变：带指纹 ⇒ 隔离复跑；不带 ⇒ 真红阻断）。
 */
/**
 * 第 1 遍那个红的三档判决（`classifyFirstPass`）：装载失败 / 值得复跑 / 真断言红。
 * 这一层与第 2 遍的 `classifyRetry` 是同一件事的两个时机，「装载失败读整块、超时读失败段」那对不同源必须各判
 * 一次都站得住 —— 那是一处改坏、另一处仍绿最容易发生的地方。
 */
describe("受影响用例的启动器 —— 第 1 遍的三档判决", () => {
  const FAILED = "\nTest Files  1 failed | 1 passed (2)\n";
  const sectioned = (body: string) =>
    `噪声\nError: Test timed out in 30000ms.\n${FAILED}\n------- Failed Tests 1 -------\n\n FAIL  node  tests/a.test.ts > x\n${body}\n`;

  it("装载阶段就炸 ⇒ 退 2，且指向「修环境」而不是「查代码」", () => {
    const got = classifyFirstPass({
      status: 1,
      output:
        "AggregateError: Cannot find module 'better-sqlite3'\n" + "    at Module._resolveFilename",
    });
    expect(got.kind).toBe("launch-failed");
    expect(got.code).toBe(2);
    expect(got.note).toContain("pnpm install --frozen-lockfile");
    expect(got.note).toContain("一条断言都没红");
  });

  it("失败段带指纹 ⇒ 值得复跑（这一档不自己退码，交给判决链继续走）", () => {
    const got = classifyFirstPass({
      status: 1,
      output: sectioned("Error: Test timed out in 30000ms."),
    });
    expect(got.kind).toBe("timeout");
    expect(got.note).toContain("隔离复跑");
  });

  it("失败段不带指纹、整块里却有别人的超时文本 ⇒ **真红**（更严的一侧）", () => {
    const got = classifyFirstPass({
      status: 1,
      output: sectioned("AssertionError: expected 1 to be 2"),
    });
    expect(got.kind).toBe("red");
    expect(got.code).toBe(1);
  });

  it("被信号终止时退码不冒充成 0（那是「通过」）", () => {
    const got = classifyFirstPass({
      status: null,
      output: sectioned("AssertionError: boom"),
    });
    expect(got.kind).toBe("red");
    expect(got.code).toBe(1);
    expect(got.note).toContain("被信号终止");
  });
});
