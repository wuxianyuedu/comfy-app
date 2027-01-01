/**
 * 档位这一刀的判据（ISSUE #2022 / 规范 §13.5.25）。要挡的失效形态：把「重档不在每次提交跑」做成**删步骤** ——
 * `check-gate-executors.cjs` 按文本解析钩子 `run` 行、gate 表、`$Blocks`（`.cnb.yml` 不在解析面），步骤没了
 * ⇒ 判据失去出处而账面全绿。所以钉的是注册表还在且真有人跑：①双向对账与本地档边界；②跳档必须说出来；③CI 读同一份注册表。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

import {
  PLATFORM_ONLY_IN_BASE,
  groupSteps,
  localTierLabels,
  readHookSteps,
} from "../scripts/base-check/hook-steps.mjs";
import {
  DECLARED_D0_STEPS,
  DECLARED_STEPS,
  registryProblems,
} from "../scripts/base-check/declared-hook-steps.mjs";
import { DAILY_GATE_EXECUTORS } from "../scripts/ci/ci-ga-trigger-map.mjs";
import { fullTreeArgv, main as heavyMain } from "../scripts/ci/ci-heavy-gates.mjs";

const ROOT = path.resolve(__dirname, "..");
const HOOK = path.join(ROOT, ".githooks", "pre-commit");
const hookText = readFileSync(HOOK, "utf8");

describe("档位：注册表与边界", () => {
  /**
   * 这一格不写总数（ISSUE #2235）：应然清单住在 `scripts/base-check/declared-hook-steps.mjs`，这里只核注册表
   * 与钩子说的是不是同一件事。抄名单不算第二份漂移 —— 它是**规约**（这些判据必须有执行者），两个漂移方向
   * 都被 `registryProblems()` 挡住并点名是哪一条，比「总数不等」强一整格（排查差哪条要重读 56 行）。
   */
  it("注册表 ⇄ 钩子步骤双向对账（一条不差、一条不多，本地档边界一致）", () => {
    expect(registryProblems(readHookSteps(), localTierLabels())).toEqual([]);
  });

  it("总数由注册表派生，而不是由测试手写（旧写法是那三个手写数的现场）", () => {
    expect(readHookSteps().length).toBe(DECLARED_STEPS.length);
    expect(localTierLabels().size).toBe(DECLARED_D0_STEPS.length);
  });

  it("删一步（把降档做成删步骤）⇒ 红，并点名缺的是哪一条", () => {
    const all = readHookSteps();
    const [removed = { label: "", argv: [] }] = all;
    expect(removed.label, "钩子解析为空 ⇒ 解析器或行形状坏了，这条断言没有对象").toBeTruthy();
    const problems = registryProblems(
      all.filter((s) => s.label !== removed.label),
      localTierLabels(),
    );
    expect(problems.length, "删掉一步却一条不一致都不报").toBeGreaterThan(0);
    expect(problems.join("\n")).toContain(removed.label);
  });

  it("裸加一步（钩子里有、注册表没登记）⇒ 红，同样点名", () => {
    const problems = registryProblems(
      [...readHookSteps(), { label: "临时探针（没登记）", argv: ["node", "x.cjs"] }],
      localTierLabels(),
    );
    expect(problems.join("\n")).toContain("临时探针（没登记）");
  });

  it("把一条判据挪出本地档而不在注册表登记 ⇒ 红（「本地每次都跑的那批」不许静默变少）", () => {
    const tier = new Set(localTierLabels());
    const [moved = ""] = [...tier];
    expect(moved, "D0 块读为空 ⇒ 档位开关与 `--light` 也读到空了").toBeTruthy();
    tier.delete(moved);
    expect(registryProblems(readHookSteps(), tier).join("\n")).toContain(moved);
  });

  it("本地档的标签全部落在注册表里（取法与注册表同源，不另立名单）", () => {
    const labels = new Set(readHookSteps().map((s) => s.label));
    const missing = [...localTierLabels()].filter((l) => !labels.has(l));
    expect(missing).toEqual([]);
  });

  /* #5595：8 条全库扫描判据挪出串行 D0，但一条都没离开钩子 / 注册表。
   *  #5830：其中**三条增量档的**（地基层零消费导出 / 视图层自己取数 / import 别名
   *  统一）后来又搬回 D0 —— 它们判的是「这次提交自身的形态」且本来就是增量档，
   *  留在重档等于本地一次都不跑（#5824 的同一族病）。 */
  it("慢机 323s 的扫描判据在 D 组、不在本地档，且仍全量在场", () => {
    const moved = [
      "CHANGELOG 碎片",
      "环境变量契约（env.js ⇄ .env.example ⇄ NEXT_PUBLIC 读取点）",
      "每档都有主（新鲜度账：e2e / 全量单测 / 产物三档自证）",
      "UI/逻辑分离硬闸",
      "故事面（title / 接上真组件 / 分组一致 / 必填 props 的 args）",
    ];
    const tier = localTierLabels();
    const all = new Set(DECLARED_STEPS);
    const hooks = new Set(readHookSteps().map((s) => s.label));
    for (const label of moved) {
      expect(tier.has(label), `${label} 又回到每次提交都跑的 D0`).toBe(false);
      expect(all.has(label), `${label} 已从注册表消失`).toBe(true);
      expect(hooks.has(label), `${label} 已从钩子消失`).toBe(true);
    }
  });

  it("搬回 D0 的增量判据仍在本地档、在注册表、也在钩子里（其余慢步骤已按预算治理移回 D 组）", () => {
    const back = ["视图层自己取数的硬闸", "import 别名统一(~ 前缀)"];
    const tier = localTierLabels();
    const all = new Set(DECLARED_STEPS);
    const hooks = new Set(readHookSteps().map((s) => s.label));
    for (const label of back) {
      expect(tier.has(label), `${label} 不在本地档`).toBe(true);
      expect(all.has(label), `${label} 已从注册表消失`).toBe(true);
      expect(hooks.has(label), `${label} 已从钩子消失`).toBe(true);
    }
    const budgetMoved = [
      "判据自身的数值 ⇄ 账同批",
      "@ts-nocheck 台账（新增即豁免的唯一通道，§13.5.14）",
      "间距挡位与强调预算（§3.14 / §3.15）",
      "oxfmt 格式（动了 src/.storybook 才扫全库，红了只格式化点名的文件）",
      "已清零 oxlint 规则集（暂存面快检）",
      "地基层零消费导出(硬闸)",
      "生产可达性(硬闸)",
    ];
    for (const label of budgetMoved) {
      expect(tier.has(label), `${label} 仍在 D0 —— D0 总时长预算治理已把它移回 D 组`).toBe(false);
      expect(all.has(label), `${label} 已从注册表消失`).toBe(true);
      expect(hooks.has(label), `${label} 已从钩子消失`).toBe(true);
    }
  });
});

describe("档位：跳过必须被说出来", () => {
  it("钩子里同时在场：档位哨兵、跳过标记、收尾点名", () => {
    /* 只断言「跑了什么」不够 —— 这一档的全部风险在**没跑的那几条有没有被承认**。
     * 三样缺一样都会出现同一种假绿：跳了但没人说（哨兵缺）、说了但退出码当绿
     * （收尾缺）、跑了但结论不落账（skip 标记缺）。 */
    expect(hookText).toContain("COMFY_HEAVY_GATES");
    expect(hookText).toContain("$LOGD/$id.skip");
    /* 收尾那句自 ISSUE #2154 起住在 `scripts/gates/gate-tier-summary.cjs`（钩子只调它），
     * 所以这里判的是**接线**而不是那句话的位置：钩子必须点名那个脚本，而那句话必须在
     * 那个脚本里 —— 少任何一半，「跳过被说出来」这条就当场没有执行者。
     * （原先这里直接在 `hookText` 上匹配那句话；把判据钉在行形状上，等于钉住一个
     *  随时该搬走的实现 —— 语义是「有人念」，不是「念的那行住在哪个文件」。） */
    expect(hookText).toContain("scripts/gates/gate-tier-summary.cjs");
    expect(readFileSync(path.join(ROOT, "scripts/gates/gate-tier-summary.cjs"), "utf8")).toMatch(
      /本次提交本地\*\*没跑\*\*：/,
    );
  });

  /**
   * ISSUE #5569：默认档下 A/B 是 **skipped**，而那两行 `run_group` 的文本形态与「跑了」
   * 一字不差 —— 读钩子的人（以及写「提交时会跑 lint」这句话的文档）会把它们读成
   * 「提交时已判过」。收尾那句「本地没跑：组 A B」是**读数**，落在滚动输出里，
   * 不是任何人读代码的第一眼会看到的地方。
   *
   * 所以这条钉的是「一眼可见」这个性质本身，钉在**档位开关所管辖的那两行之上**：
   * ① 档位开关在场（哨兵），② 那两行**上方**有一段散文明说默认档 skipped，
   * ③ B 组标签自己也带这个事实（标签是 `gate-tier-summary` 与 `PLATFORM_ONLY_IN_BASE`
   * 共用的入口名 —— 它比散文多活一处）。三条各挡一个失效形态：拆掉开关 = 默认跑重档
   * （没人拍板地改了业主口径）、删散文 = 回到「读代码看不出来」、标签摘掉 = 只剩一处死角。
   */
  it("默认档跳过的 A/B 组必须在钩子里一眼看得见（ISSUE #5569）", () => {
    /* 取「档位开关」那句到「A/B 组启动」那一段：这正是读代码的人看这两行时的上下文，
     * 而不是全文任意位置（全文 `toContain` 会被别处的散文蒙过去 —— §13.5.12 那一族）。 */
    const switchAt = hookText.indexOf('"${COMFY_HEAVY_GATES:-0}" != "1"');
    expect(switchAt, "钩子里解析不出档位开关 ⇒ 这条断言没有对象").toBeGreaterThan(-1);
    const heavyAt = Math.max(hookText.indexOf("run_group A "), hookText.indexOf("run_group B "));
    expect(heavyAt, "钩子里解析不出 A/B 组的 run_group 行").toBeGreaterThan(-1);
    expect(switchAt, "档位开关必须排在 A/B 组之前（排在后面就管不着它们）").toBeLessThan(heavyAt);

    /* ② 开关与 `run_group A` 之间的那段散文，必须明说「默认档 … skipped」。 */
    const prose = hookText.slice(switchAt, heavyAt);
    expect(prose).toMatch(/默认档[^\n]*skipped/);
    /* ① 开关那一行本身也仍然在（散文不是它的替身）。 */
    expect(hookText).toContain("COMFY_HEAVY_GATES");

    /* ③ B 组的标签自带这件事：标签是 `gate-tier-summary.cjs` 与 `PLATFORM_ONLY_IN_BASE`
     * 共用的唯一入口名，散文改了标签还在 —— 反过来也一样。 */
    const bLine = hookText.split("\n").find((l) => l.startsWith("run_group B "));
    expect(bLine, "钩子里读不到 `run_group B` 那一行").toBeTruthy();
    expect(bLine).toContain("skipped");
    /* 而那两行**都还是 run_group 形态**（这条与下一条用例互为正反：这里判「还在」，
     * 下一条判「不许把它挪进 `run` 面让解析器当成每次都跑」）。 */
    expect(hookText).toMatch(/^run_group A "/m);
  });

  it("`PLATFORM_ONLY_IN_BASE` 的键 ⇄ B 组标签同名（改标签必须同批改登记表）", () => {
    /* B 组是 `run_group` 形态，标签就是它在 `PLATFORM_ONLY_IN_BASE`（「平台已判、不进本地
     * 复算批」的登记表）里的键。任一侧改名而不动另一侧，留下的是一条**指向空处的豁免**：
     * 表面上是「这一条已经交给平台了」，实际上那个名字在钩子里一个字都对不上。
     * `tests/base-check.test.ts` 判的是「登记的条目在钩子里真在」—— 判的是同一件事，
     * 但它是**遍历登记表**（改钩子标签的那一笔未必选得到它）。#5569 改的正是这个标签本身，
     * 所以这里从**钩子那一侧**反查一次，让改名那一笔当场显形。 */
    const bLine = hookText.split("\n").find((l) => l.startsWith("run_group B "));
    const label = /^run_group B "(?<label>[^"]+)"/.exec(bLine ?? "")?.groups?.["label"];
    expect(label, "钩子里读不到 B 组的标签").toBeTruthy();
    expect(
      Object.hasOwn(PLATFORM_ONLY_IN_BASE, label ?? ""),
      `B 组标签「${label}」在 PLATFORM_ONLY_IN_BASE 里没有同名的键 —— 改了标签却没同批改登记表` +
        `（那份表的键就是这里的标签，对不上就等于一条豁免指向空处）。现有键：${Object.keys(
          PLATFORM_ONLY_IN_BASE,
        ).join(" / ")}`,
    ).toBe(true);
    /* 另一头也要在：登记的是「本地不跑」，所以它必须真能解析出 `pnpm run lint`。 */
    expect(
      new Map(groupSteps().map((s) => [s.label, s.argv.join(" ")] as const)).get(label ?? ""),
      `「${label}」必须仍在钩子的 A/B 面里`,
    ).toContain("run lint");
  });

  it("四组重档仍然以 run_group 形态在场（A/B/C/D 一条都没被搬走）", () => {
    for (const id of ["A", "B", "C", "D"]) {
      expect(hookText).toMatch(new RegExp(`^run_group ${id} `, "m"));
    }
  });

  it("受影响用例 / 固定结构用例 / 覆盖率上报 从 PR 撤出：执行者收口到每日全量单测", () => {
    /* 沿革：`unitTests` 段 2026-10-19 从 pre-commit C 组搬到 pre-push，2026-10-20 整体撤掉 —— 共享机上
     * 失效形态是 forks worker 调度超时而非用例红；2026-11-02 起连同「core 骨架单一事实源」等从 PR 撤到
     * 每日全量单测（§13.5.21）。这里钉两件：①premerge 段表**没有** `unitTests`（恒跳过的一格不构成证据，
     * §13.6.2）；②`受影响用例`/`固定结构用例` 在 `.cnb.yml` 不再有独立 stage。 */
    const src = readFileSync(path.join(ROOT, "scripts/gates/premerge-check.mjs"), "utf8");
    expect(src).not.toContain("unitTests:");
    expect(src).not.toContain('kind: "changed"');
    // `base` 段仍读钩子注册表（localTierLabels），`--light` 那一档的跳过条数照旧要说出来。
    expect(src).toContain("localTierLabels");
    expect(src).toContain("--light");

    const ci = readFileSync(path.join(ROOT, "scripts/ci/ci-affected-tests.mjs"), "utf8");
    // 同一条判决链：跑法脚本起的是 run-affected-tests.mjs，改动面经 env 递进去。
    expect(ci).toContain("run-affected-tests.mjs");
    expect(ci).toContain("COMFY_AFFECTED_CHANGED");
    // 并发按 §13.5.21 的唯一出处收敛，不在这里另写一个数。
    expect(ci).toContain("resolveCiWorkers");

    const cnb = readFileSync(path.join(ROOT, ".cnb.yml"), "utf8");
    // 两测试格从 PR 撤出：PR 清单里不再相邻、且不再有独立 stage 块。
    expect(cnb).not.toContain("类型检查, 固定结构用例, 受影响用例,");
    expect(cnb).not.toMatch(/^\s*- name: 受影响用例\s*$/m);
    expect(cnb).not.toMatch(/^\s*- name: 固定结构用例\s*$/m);
    // `覆盖率上报` 从 PR 挪到了每日档（PR 上不再有产出 lcov 的测试格，它只会静默空转）。
    // #3504 起每日档的执行者整体迁 GA：逻辑名 ⇄ step 名登记在 `ci-ga-trigger-map.mjs`
    // 的 `DAILY_GATE_EXECUTORS`，执行面在 `.github/workflows/daily.yml` —— step 名改了
    // 而登记没跟，当场红在这里（与 `ci-incremental-gates.test.ts` 的「每日 API 文档」
    // 那条同一模式）。CNB 侧谁把旧 stage 名加回来，也在上面两条否定断言红。
    const gaDaily = readFileSync(path.join(ROOT, ".github", "workflows", "daily.yml"), "utf8");
    const coverageStep = DAILY_GATE_EXECUTORS["覆盖率上报"];
    expect(coverageStep, "`覆盖率上报` 在 DAILY_GATE_EXECUTORS 里没有登记对位 step").toBeTruthy();
    const stepAt = gaDaily.indexOf(`      - name: ${coverageStep}`);
    expect(
      stepAt,
      `GA daily.yml 里解析不出「${coverageStep}」step —— 每日档的覆盖率出口没有执行者`,
    ).toBeGreaterThan(-1);
    const blockEnd = gaDaily.indexOf("\n      - name:", stepAt + 1);
    const block = gaDaily.slice(stepAt, blockEnd === -1 ? undefined : blockEnd);
    // 执行语义是「产物出口」：报告由上一格的 `full-suite-run.mjs` 产出，这一格上传
    // artifact；「没有报告时跳过而不是判红」由 `if: always()` + `if-no-files-found: warn`
    // 兑现（对位 CNB 那格的跳过口径，见 daily.yml step 注释）。
    expect(block).toContain("actions/upload-artifact");
    expect(block).toContain("path: coverage/");
    expect(block).toContain("if: always()");
    expect(block).toContain("if-no-files-found: warn");
    // 拿不到改动面 / 清单为空必须退 2（没判 ≠ 绿）。
    expect(ci).toMatch(/files\.length === 0[\s\S]{0,400}return 2/);
  });

  /**
   * `COMFY_AFFECTED_CHANGED` 要**真的**换掉改动面，不是读进去又丢掉。用 `--dry-run` 只走「筛清单 + 规划
   * 启动」，不起 vitest，既快又不抢机器。两个方向都判 —— 只判「给了清单会打印份数」的话，把 env 当空气、
   * 永远按暂存区筛也照样过。
   */
  it("改动面从 env 传进来 ⇒ 走的还是同一条判决链", () => {
    const countOf = (out: string) =>
      Number(/(?<count>\d+) 个用例/.exec(out)?.groups?.["count"] ?? 0);
    const runLauncher = (changed: string) => {
      const r = spawnSync(
        process.execPath,
        [path.join(ROOT, "scripts", "affected-tests/run-affected-tests.mjs"), "--dry-run"],
        {
          cwd: ROOT,
          encoding: "utf8",
          env: {
            ...process.env,
            COMFY_AFFECTED_CHANGED: changed,
            /* 显式抹平段开关（ISSUE #2845）：这条用例判的是「面 → 判决链」那一路，
             * 它是 both/affected 段的行为；固定结构用例那格的 `SEGMENT=fixed` 会经
             * process.env 漏进子进程，把 collectList 整段旁路掉（实测 cnb-lpr-1k68pquq6：
             * 两次都数出 106，`> 106` 的负控制永远不成立）。 */
            COMFY_AFFECTED_SEGMENT: "",
          },
        },
      );
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      expect(r.status, r.stderr ?? "").toBe(0);
      return `${r.stdout}\n${r.stderr}`;
    };
    const docsOnly = runLauncher("docs/README.md");
    expect(docsOnly).toMatch(/\d+ 个用例 \/ \d+ 次启动/);
    // 改一份被大量用例真实 import 的源文件（`src/lib/endpoints.ts` —— 默认地址与端口的
    // 唯一出处，硬规则 20），面必须**严格大于**只改文档那一档：相等就说明 env 根本没进
    // 判决链，只是被读了个名字。
    expect(countOf(runLauncher("src/lib/endpoints.ts"))).toBeGreaterThan(countOf(docsOnly));
  });
});

describe("CI 那一格：读同一份注册表，且三态分得开", () => {
  it("重档 runner 不抄清单（它 import 的就是钩子那份注册表）", () => {
    const src = readFileSync(path.join(ROOT, "scripts/ci/ci-heavy-gates.mjs"), "utf8");
    expect(src).toContain("readHookSteps");
    expect(src).not.toMatch(/const GATES = \[/);
  });

  it("`--staged` 一律剥掉：CI 没有暂存区，留着它就是一条恒绿", () => {
    expect(fullTreeArgv(["node", "scripts/check-x.cjs", "--staged"])).toEqual([
      "node",
      "scripts/check-x.cjs",
    ]);
    // 别的参数一个都不动 —— 改一个参数就是改判据。
    expect(fullTreeArgv(["node", "a.cjs", "--strict", "--staged"])).toEqual([
      "node",
      "a.cjs",
      "--strict",
    ]);
  });

  it("注册表读不出来 ⇒ 退 2（「没跑起来」），不许退 0 冒充「没有档要跑」", () => {
    const lines: Array<string> = [];
    const code = heavyMain({
      cwd: process.env["TEMP"] ?? "/tmp",
      argv: [],
      log: (l) => lines.push(l),
    });
    expect(code).toBe(2);
    expect(lines.join("\n")).toContain("不构成证据");
  });
});
