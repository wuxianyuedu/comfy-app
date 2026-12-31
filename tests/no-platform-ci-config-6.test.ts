import { existsSync } from "node:fs";
import path from "node:path";
import { DAILY_GATE_EXECUTORS } from "../scripts/ci/ci-ga-trigger-map.mjs";
import type { GateTier } from "./helpers/no-platform-ci-fixtures";
import {
  DAILY_YML,
  GATE_TIER_LEDGER,
  GA_DAILY_INFRA_STEPS,
  GA_PR_INFRA_STEPS,
  PACKAGE_YML,
  PR_GATE_YML,
  PR_MOVED_TO_DAILY,
  ROOT,
  checkPrOnlyEnvExceptions,
  dropPrOnlyEnvLines,
  envAssignmentKey,
  gaDailyJobSteps,
  gaDailySteps,
  gaJobBlock,
  gaPrGateSteps,
  gaStepBlock,
  readFileAt,
  readRegisteredConfig,
  registeredGateOrder,
  registeredPushGateOrder,
  stagesWithBuildConsumer,
  stepNames,
} from "./helpers/no-platform-ci-fixtures";
import { describe, expect, it } from "vitest";

describe("平台侧流水线配置：形态必须是「自托管 + 已登记」（§13.5.3 / §13.5.4） · 第 6 部分", () => {
  it("PR-only env 例外不是空转：四种坏形状都要被点名，而现役形状必须过", () => {
    const keys = ["COMFY_CI_SLOT"];
    const healthyPr = ['COMFY_CI_SLOT: "1"'];
    // 对照组：现役那份形状（PR 置着、每日一个字都没有）必须判成合法 ——
    // 否则这条判据就成了恒红，而恒红的判据与没有判据在账面上同形。
    expect(checkPrOnlyEnvExceptions([], healthyPr, keys)).toBeNull();
    // ① 每日那一格被人补回了开关（这正是本次要挡回去的那一步）。
    expect(checkPrOnlyEnvExceptions(['COMFY_CI_SLOT: "1"'], healthyPr, keys)).toContain(
      "每日那一格又写上了",
    );
    // ② 写成「关掉的开关」同样不行：它读起来像「这里本来就该有一行」。
    expect(checkPrOnlyEnvExceptions(['COMFY_CI_SLOT: "0"'], healthyPr, keys)).toContain(
      "每日那一格又写上了",
    );
    // ③ PR 那一格被摘干净 ⇒ 名单过期，必须点名而不是静默放行。
    expect(checkPrOnlyEnvExceptions([], [], keys)).toContain("名单过期了");
    // ④ PR 那一格还在，但不再是「置着」的形状 ⇒ 例外被改成了「随便漂」。
    expect(checkPrOnlyEnvExceptions([], ['COMFY_CI_SLOT: "0"'], keys)).toContain(
      "不再是「置着」的形状",
    );
    // 同一个键写两遍（YAML 静默覆盖）也要被抓住。
    expect(
      checkPrOnlyEnvExceptions([], ['COMFY_CI_SLOT: "1"', 'COMFY_CI_SLOT: "0"'], keys),
    ).toContain("同一个键写两遍");
    // 名单为空时不误伤：形状检查一条都不该响。
    expect(checkPrOnlyEnvExceptions(["A: 1"], ["A: 1"], [])).toBeNull();
    // 剥行那一步只剥名单里的键，其余一字不动（否则「逐字相同」会被悄悄放宽）。
    expect(
      dropPrOnlyEnvLines(['COMFY_CI_SLOT: "1"', 'PLAYWRIGHT_DOWNLOAD_HOST: "x"'], keys),
    ).toEqual(['PLAYWRIGHT_DOWNLOAD_HOST: "x"']);
    expect(dropPrOnlyEnvLines(['B: "1"'], [])).toEqual(['B: "1"']);
    // 脚本行不会被误认成 env 赋值（`$enc=…` / `node …` 都没有 `KEY:` 那个形状）。
    expect(envAssignmentKey("$enc=[Text.Encoding]::UTF8")).toBeNull();
    expect(envAssignmentKey("node scripts/db/db-push.mjs")).toBeNull();
    expect(envAssignmentKey('  COMFY_CI_SLOT: "1"')).toBe("COMFY_CI_SLOT");
  });

  it("「这一档有没有构建格」那张表不是空转：正例点得出格名，现役写法不误伤", () => {
    /* 正例：构建那一跳出现过专用入口 / `pnpm build` 字面 / 直接点 `build-desktop.mjs` / **经 tauri 间接触发**，每一种都要被认出来 —— 认不出的表等于给接槽的安全前提留了「加了构建格而没人红」的门。
     * ⚠️ 第四例（＃2883）原写理想形态 `node tools/build/build-desktop.mjs --release`，而现役是 `pnpm tauri build`（`build-desktop.mjs` 名在 `tauri.conf.json` 的 `beforeBuildCommand` 与 `.cnb.yml` 的**注释**里，两者都不在输入面）。
     * 用例于是绿着，而它对现役配置的回答是假的：**正例必须长得像事实**。 */
    expect(
      stagesWithBuildConsumer(
        new Map([
          [
            "每日生产构建",
            ["node scripts/ci/ci-cp936-exit.mjs -- node scripts/ci/ci-daily-build.mjs"],
          ],
        ]),
      ),
    ).toEqual(["每日生产构建"]);
    expect(stagesWithBuildConsumer(new Map([["构建", ["pnpm run next build"]]]))).toEqual(["构建"]);
    expect(
      stagesWithBuildConsumer(
        new Map([["桌包", ["node tools/build/build-desktop.mjs --release"]]]),
      ),
    ).toEqual(["桌包"]);
    expect(
      stagesWithBuildConsumer(
        new Map([["打包·桌面成品构建", ["node scripts/ci/ci-cp936-exit.mjs -- pnpm tauri build"]]]),
      ),
      "经 tauri 间接触发的那一形没被认出来 —— 桌包档会被这张表判成「没有构建格」，" +
        "而它那一格真的在跑 `build-desktop.mjs` → `pnpm build`（`src-tauri/tauri.conf.json` 的 " +
        "`beforeBuildCommand`）⇒ 拿这张表去判断跑的档接不接槽，就会给出摘掉安全前提的答案",
    ).toEqual(["打包·桌面成品构建"]);
    /* 对**现役配置**判一次，而不是只对夹具判一次（这一句才是上面那枚标记的执行者）：
     * 桌包那一档必须被认成"有构建格"。＃3504 起执行面在 GA package-desktop.yml ——
     * 取不到那格的 `run:` 行 ⇒ 先断言取到了，否则下面那条会退成恒真的空判。 */
    const packageBuild = gaStepBlock(PACKAGE_YML, "桌面成品构建（cnb 同款判据一字不改）");
    expect(
      packageBuild,
      "package-desktop.yml 里取不到「桌面成品构建」的 run 行 —— 现役对账就没有对象了",
    ).toBeTruthy();
    expect(
      stagesWithBuildConsumer(
        new Map([["桌面成品构建（cnb 同款判据一字不改）", [packageBuild ?? ""]]]),
      ),
      "桌包那一档按现役配置认不出构建格 —— 那张表的量程又比它自称的小了一圈（＃2883）",
    ).toContain("桌面成品构建（cnb 同款判据一字不改）");
    /* 反例：现役 push 清单里那几格的样子（安装 / 文档对账 / 读 git 的脚本）。
     * 其中 `安装依赖` 那一行含 `ci-install-deps.mjs` —— 名字里带 "install"，别把它读成构建。 */
    expect(
      stagesWithBuildConsumer(
        new Map([
          [
            "合并形态复核",
            [
              "node scripts/ci/ci-cp936-exit.mjs -- node scripts/gates/check-branch-guard.cjs --merge-commit",
            ],
          ],
          [
            "安装依赖",
            ["node scripts/ci/ci-cp936-exit.mjs -- node scripts/ci/ci-install-deps.mjs"],
          ],
          [
            "文档引用与权威源一致",
            ["node scripts/ci/ci-cp936-exit.mjs -- node scripts/gates/check-doc-references.cjs"],
          ],
          [
            "工作区出处",
            ["node scripts/ci/ci-cp936-exit.mjs -- node scripts/ci-workspace-provenance.mjs"],
          ],
        ]),
      ),
    ).toEqual([]);
  });

  it("从 PR 撤下来的环境格，每一格在 GA 每日档里都有同名执行者（撤拦 ≠ 撤账）", () => {
    /* 2026-10-19 口径：只判**节点**的格不必每个 PR 都判。**撤的是节奏，不是账**，判据是这句的机器形式：
     * ① 不在 PR 清单里（否则同时是两份执行者，镜像判据失去对象）；② GA 每日档（daily.yml）有对应 step；
     * ③ 那格点的仍是**同一个入口脚本**、共用脚本时带**那个分档旗标**。
     * 少了③，「撤到每日档」与「悄悄删掉」逐字同形：名字还在登记上、step 换成别的命令，两边都绿而那一格谁都不判了。
     * ⚠️ 三格（工具链自证 / Python ×2）连 GA 都刻意不承接 —— 它们已从本表摘掉、登记进总账 retired 段，
     * 退役决定有原文由「单元测试排在前提格之后」那条对着 daily.yml 头注钉。 */
    const text = readRegisteredConfig();
    const prOrder = registeredGateOrder(text);
    expect(prOrder.length, "解析不出 COMFYAPP_CI_GATES —— 这条判据就没有对象了").toBeGreaterThan(0);
    const steps = gaDailySteps();
    expect(steps.length, "GA daily.yml 解析不出 steps —— 这条判据就没有对象了").toBeGreaterThan(0);
    for (const [former, dailyName, entry, flag] of PR_MOVED_TO_DAILY) {
      expect(
        prOrder,
        `「${former}」又回到 PR 清单里了 —— 那意味着它同时是两份执行者，` +
          "`CROSS_LANE_SCRIPT_MIRRORS` 必须同批把它加回相同性判据，两处不能各说一套",
      ).not.toContain(former);
      const executor = DAILY_GATE_EXECUTORS[dailyName];
      expect(
        executor,
        `「${dailyName}」不在 \`DAILY_GATE_EXECUTORS\` 里 —— 「${former}」从 PR 撤下来之后没有执行者登记`,
      ).toBeTruthy();
      expect(
        steps,
        `「${former}」从 PR 撤下来之后，GA 每日档里没有「${executor}」—— ` +
          "这一格如今谁都不判，而清单上看着仍在",
      ).toContain(executor);
      const block = gaStepBlock(DAILY_YML, executor ?? "");
      const run =
        block
          ?.split("\n")
          .find((l) => /^\s*run:/.test(l))
          ?.trim() ?? "";
      expect(
        run,
        `GA 每日档里取不到「${executor}」的 run 行 —— 名字改了，还是整块没了`,
      ).toBeTruthy();
      expect(run, `「${executor}」点的入口不是 ${entry}：撤档不等于换判据`).toContain(entry);
      /* 旗标可空（不带旗标的格没有这一面）—— 条件收进合取式，断言本体无条件跑。 */
      expect(
        flag === "" || run.includes(flag),
        `「${executor}」丢了 ${flag} —— 它与别的格共用同一份脚本，是这一面旗标把它分成另一格`,
      ).toBe(true);
    }
  });

  it("门格总账：每一格的档位登记 ⇄ 各档实际在跑的格名（双向相等，＃2640）", () => {
    /* §13.5.30 把「某格该属哪一级」判成工程判断，但「撤出后必须登记、且登记名不许还在跑」可以判；`GATE_TIER_LEDGER` 就是册子（档位手写登记）。
     * ① 各档清单 ⇄ 总账双向相等（清单多/少一格而总账没同批改、或总账漏登记都红 —— 这正是「两边一起被删」时仍绿的那个洞）；
     *    ＃3504 起每日档的实际格名 = GA daily.yml 的 step 名（检出 / 装 pnpm / 装 Node / 环境证据四行前提设施豁免）；
     *    ＃3662 起多一面：**GA pr-gate.yml 的 step 名**（ga-pr 档）—— 此前 GA 的 PR job 不在任何一面里，
     *    「记成 retired 却仍在 PR 上跑」对判据隐形（`受影响用例` / `固定结构用例` 两格）；
     * ② `retired` 的格不许再出现在任何清单里（降级≠删除），且必须带理由。 */
    const text = readRegisteredConfig();
    const prOrder = new Set(registeredGateOrder(text));
    const pushOrder = new Set(registeredPushGateOrder(text));
    const dailyOrder = new Set(gaDailySteps().filter((n) => !GA_DAILY_INFRA_STEPS.includes(n)));
    /* ＃3662 起多一面：GA pr-gate.yml 的 step 名（ga-pr 档）—— 此前 GA 的 PR job
     * 不在任何一面里，「记成 retired 却仍在 PR 上跑」对判据隐形。 */
    const gaPrOrder = new Set(gaPrGateSteps());
    const running = new Set([...prOrder, ...pushOrder, ...dailyOrder, ...gaPrOrder]);

    const tiers: Array<[GateTier, Set<string>, string]> = [
      ["PR", prOrder, "COMFYAPP_CI_GATES"],
      ["push", pushOrder, "COMFYAPP_CI_PUSH_GATES"],
      ["daily", dailyOrder, "GA daily.yml steps"],
      ["ga-pr", gaPrOrder, "GA pr-gate.yml steps"],
    ];
    for (const [tier, actual, source] of tiers) {
      const booked = new Set(GATE_TIER_LEDGER.filter((e) => e.tier === tier).map((e) => e.name));
      expect(
        [...booked].sort(),
        `门格总账记成 ${tier} 档的格 ⇄ ${source} 实际在跑的格名不一致（` +
          "多/少了一格却没同批改总账，或登记漏了这一格）",
      ).toEqual([...actual].sort());
    }

    for (const entry of GATE_TIER_LEDGER.filter((e) => e.tier === "retired")) {
      expect(
        running.has(entry.name),
        `「${entry.name}」记成 retired（降级登记）却仍出现在某份清单里 —— ` +
          "降级≠删除，撤档必须同批改总账；否则与「悄悄删掉」逐字同形（§13.5.30）",
      ).toBe(false);
      expect(
        (entry.note ?? "").trim(),
        `「${entry.name}」进了降级登记却没有理由 —— 观察登记必须写下「为什么撤、撤到哪」`,
      ).not.toBe("");
    }
    /* 对照登记与总账互相校验：`DAILY_GATE_EXECUTORS` 的值（GA step 名）必须都在
     * 总账的 daily 档里 —— 两份登记少同批改一边时，这里先红，而不是等对账静默漏一格。 */
    for (const [gate, step] of Object.entries(DAILY_GATE_EXECUTORS)) {
      expect(
        [...dailyOrder],
        `对照登记里的「${gate}」（GA step \`${step}\`）不在总账的 daily 档里 —— ` +
          "两份登记不同批改，总账会静默漏掉这一格",
      ).toContain(step);
    }
  });

  /**
   * step 名的两种合法写法必须取出**同一个值**（PR ＃5537 的现场）。
   *
   * 这一档治的是「对账两边读同一份文件、却读出两个不同的名字」那一形：裸标量原样取出，
   * 带引号的字符串**要剥引号**。真实事故是新增那一格写成
   * `` - name: `@ts-nocheck` 台账 `` —— 以反引号开头的裸标量是 YAML 保留字符，
   * **整份 workflow 解析失败**（GA 侧一行都跑不起来，而这一族判据按文本取名字，照旧全绿）；
   * 改成带引号之后又暴露出第二层：不剥引号时取到的是 `'`@ts-nocheck` 台账'`，
   * 与门格总账认的那个名字逐字不等 ⇒ 同一格被判成「缺一格」。
   *
   * 正控：引号形态与裸标量形态取出同一个值；负控：名字本身一个字都没被改写。
   */
  it("step 名取法：引号形态剥引号、裸标量原样（PR ＃5537）", () => {
    const quoted = stepNames("      - name: '`@ts-nocheck` 台账'\n        run: node x.cjs\n");
    const plain = stepNames("      - name: UI/逻辑分离\n        run: node x.cjs\n");
    expect(quoted, "带引号的 step 名没有剥掉引号 —— 与总账登记的名字逐字不等").toEqual([
      "`@ts-nocheck` 台账",
    ]);
    expect(plain, "裸标量的 step 名不该被改动").toEqual(["UI/逻辑分离"]);
    /* 负控：这条判据读的就是真实工作流 —— 那一格在 `pr-gate.yml` 里必须真的叫这个名字，
     * 否则上一条测的只是一段自造的字符串。 */
    expect(
      new Set(gaPrGateSteps()).has("`@ts-nocheck` 台账"),
      "pr-gate.yml 里取不到「`@ts-nocheck` 台账」这一格 —— 形状判据的负控没对上真实文件",
    ).toBe(true);
  });

  it("ga-pr 档：GA 的 PR 侧没有「跑了没人记」的格（ISSUE ＃3662）", () => {
    /* 这一条是 ＃3662 的承重：**GA 的 PR 侧跑的每一格都要在总账里有一席**，
     * 且豁免名单是显式的（`GA_PR_INFRA_STEPS`）—— 「悄悄加一个不判红也不立案的 step」
     * 仍会被多出来的一格红（与 daily 段同一条口径）。
     *
     * 它治的是哪一类红：`.cnb.yml` 的 PR 档自 ＃3378 起只剩「站内回读结论 + 红了立案」
     * 两件纯 API 动作 ⇒ PR 主列的代码判据全在 GA 侧；而总账此前只认三份清单
     * （CNB 的 PR / push / GA daily.yml）⇒ GA 的 PR job 一处都不在 ⇒
     * 「记成 retired 却仍在 PR 上跑」这一形态对判据隐形（`受影响用例` / `固定结构用例`
     * 两格：账上写着「2026-11-02 撤到每日全量单测」，而 `pr-gate.yml` 里两个 job
     * 每个 PR 都跑、且在判决的 `needs:` 里）。 */
    const steps = gaPrGateSteps();
    expect(
      steps.length,
      "GA pr-gate.yml 里解析不出 step 名 —— 这一条判据没有对象了（GA_STEP_RE 的取法变了？）",
    ).toBeGreaterThan(0);
    /* 前提设施豁免名单里的名字**必须真在文件里**：豁免名单写了一个已经不存在的
     * step 名 ⇒ 它会静默变成「什么都豁免不掉」的隐形偏移。 */
    const present = new Set(stepNames(readFileAt(ROOT, PR_GATE_YML)));
    for (const infra of GA_PR_INFRA_STEPS) {
      expect(
        present.has(infra),
        `前提设施豁免名单里的「${infra}」在 pr-gate.yml 里已经不存在了 —— ` +
          "豁免名单会静默失效（那几行要么改了名，要么那一步已经不在文件里）",
      ).toBe(true);
    }
    /* 反向：GA 的 PR 侧跑的每一格都必须在总账的 ga-pr 段有一席（逐字名）。 */
    const booked = new Set(GATE_TIER_LEDGER.filter((e) => e.tier === "ga-pr").map((e) => e.name));
    for (const step of new Set(steps)) {
      expect(
        booked.has(step),
        `GA 的 PR 侧跑的「${step}」在门格总账里没有登记 —— ` +
          "「GA 的 PR job 跑了没人记」这一族对判据隐形（ISSUE ＃3662）。" +
          "补一条 ga-pr 档条目（名字逐字），或在 GA_PR_INFRA_STEPS 里显式豁免并写明理由",
      ).toBe(true);
    }
  });

  /**
   * 「每日档红 ⇒ 自动立案」这格不能只在登记上有个名字（ISSUE ＃2274 / ＃3436）：上一条管「撤下的格还在不在」，这条管**新加那格点的还是同一个入口**。
   * 名字还在、step 被换成别的命令，两边都绿而自动立案谁都不做 —— 那是这一族（判据在场、执行者不在场）唯一的失效形态。
   * ＃3504 起执行者在 GA daily.yml（CNB 单子，CNB_ISSUE_TOKEN 同通道）。
   *
   * ⚠️ ＃3563 起它必须是**下游 job**（`needs: daily`），不是 `daily` 里的一个 step —— 这一条
   * 与「点的还是同一个脚本」同等承重，所以两边都钉：脚本只认 jobs API 的 `steps[].conclusion`，
   * 跑在 `daily` 内部时那个 job 自己还在飞，实测读回 0 个红格 ⇒ 零写入（run `42915112854`）。
   * 那种失效**不会红**：`--no-block` 把退码 2 折成 0，屏幕上与「今天没红」逐字同形。
   * 「先出环境证据、再立案」的顺序现在由 `needs: daily` 承担（整个上游 job 跑完才轮到它），
   * 不再靠同一 job 内的 step 排位 —— 所以这里钉 `needs`，不钉跨 job 的下标大小。
   */
  it("GA 每日档的失败立案是 `needs: daily` 的下游 job，点 `ci-ga-daily-failure-issue.mjs --no-block`", () => {
    const filingName = DAILY_GATE_EXECUTORS["每日失败立案"] ?? "";
    expect(filingName, "`DAILY_GATE_EXECUTORS` 里没有「每日失败立案」的执行者登记").toBeTruthy();

    /* ① 反面：`daily` 那个 job 里**不许**再有这一格。挪回去 = 回到 ＃3563 的静默零写入。 */
    const dailyJob = gaJobBlock(DAILY_YML, "daily");
    expect(dailyJob, "GA daily.yml 里解析不出 `daily` job —— 这条判据没有对象了").toBeTruthy();
    expect(
      gaDailyJobSteps(),
      "「失败立案」回到了 `daily` job 内部 —— 那个 job 还在飞时 jobs API 读不到它自己的红格，" +
        "立案会静默零写入（＃3563 / run 42915112854 打印「红格 0 个」）",
    ).not.toContain(filingName);

    /* ② 正面：它在一个 `needs: daily` 的下游 job 里，且 job 级限形齐全。 */
    const filingJob = gaJobBlock(DAILY_YML, "daily-failure-issue");
    expect(
      filingJob,
      "GA daily.yml 里没有 `daily-failure-issue` job ⇒ 自动立案没有执行者了",
    ).toBeTruthy();
    const job = filingJob ?? "";
    expect(
      job,
      "立案 job 必须 `needs: daily` —— 上游不先 completed，读到的 conclusion 就不是终值（＃3563）",
    ).toMatch(/^ {4}needs: daily$/m);
    expect(
      job,
      "立案 job 不是 `if: failure()` —— 绿的那一跑也要付这笔钱（起 runner + 读 jobs API + 写单）",
    ).toMatch(/^ {4}if: failure\(\)$/m);
    expect(
      job,
      "立案 job 必须带 `continue-on-error: true` —— 立案发不出去不该给这一跑叠第二个红；但**不静默**，失败话术由脚本原样打印",
    ).toMatch(/^ {4}continue-on-error: true$/m);

    /* ③ 点的还是同一个入口 + 同一枚旗标（名字在、命令被换掉是这一族唯一的失效形态）。 */
    const step = gaStepBlock(DAILY_YML, filingName);
    expect(step, "GA daily.yml 里没有「失败立案」step ⇒ 自动立案没有执行者了").toBeTruthy();
    const run =
      step
        ?.split("\n")
        .find((l) => /^\s*run:/.test(l))
        ?.trim() ?? "";
    expect(run).toContain("scripts/ci/ci-ga-daily-failure-issue.mjs");
    expect(run).toContain("--no-block");
    /* 这一格必须真的落在下游 job 里，而不是「文件里某处有个同名 step」。 */
    expect(
      job.includes(`      - name: ${filingName}`),
      "「失败立案」step 不在 `daily-failure-issue` job 块里 —— 上面那三条 job 级限形钉的就不是它",
    ).toBe(true);
  });

  /**
   * ＃3504：`每日镜像出勤立案` 随自托管执行面退役 —— 脚本要 `cnb` CLI（node_modules），
   * 触发口在平台池容器里不再装依赖；出网信号由镜像出口的红 + GA daily.yml 的
   * `镜像漂移判据` step 接住。退役 ≠ 删除：脚本与 npm script 留手动档，
   * `.cnb.yml` 里不许再有引用它的 stage（有人挂回去而触发口不装依赖 = 那一格
   * 以「文件不存在」红，或者更糟 —— CI 镜像里恰好有 node 而 cnb CLI 不在，静默退化）。
   */
  it("`每日镜像出勤立案` 已退役：脚本留手动档，配置与 GA 都不再自动跑它", () => {
    const text = readRegisteredConfig();
    expect(
      text.includes("ci-mirror-egress-issue.mjs"),
      "`.cnb.yml` 又引用了 `ci-mirror-egress-issue.mjs` —— 它的自动执行者已退役，" +
        "挂回去之前先给触发口配依赖安装（否则那一格红在「文件不存在」或 cnb CLI 缺失）",
    ).toBe(false);
    expect(
      existsSync(path.join(ROOT, "scripts/ci/ci-mirror-egress-issue.mjs")),
      "`scripts/ci/ci-mirror-egress-issue.mjs` 不在盘上 —— 退役是「不自动跑」，不是删文件；" +
        "手动档（npm script 直跑）还要用它",
    ).toBe(true);
    /* 自动化的那半个执行者换成了 GA daily.yml 的镜像漂移判据（匿名 ls-remote，
     * 不引新密钥）：它红 = 两边 master 漂移，立案走 `--file-issue`。 */
    const drift = gaStepBlock(DAILY_YML, "镜像漂移判据（CNB master vs GitHub master）");
    expect(drift, "GA daily.yml 里没有「镜像漂移判据」step —— 出网兜底没有执行者了").toBeTruthy();
    expect(drift).toContain("scripts/ci/ci-mirror-drift.mjs");
    expect(drift).toContain("--file-issue");
  });
});
