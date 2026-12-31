import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  DAILY_GATE_EXECUTORS,
  GA_TRIGGER_TARGETS,
  dispatchStageName,
} from "../scripts/ci/ci-ga-trigger-map.mjs";
import {
  DAILY_YML,
  PACKAGE_YML,
  ROOT,
  crontabEvents,
  gaStepBlock,
  lockAnchorDefinitions,
  lockClassViolations,
  pipelineLockAssignments,
  readRegisteredConfig,
  stageScriptLine,
} from "./helpers/no-platform-ci-fixtures";
import { describe, expect, it } from "vitest";

describe("平台侧流水线配置：形态必须是「自托管 + 已登记」（§13.5.3 / §13.5.4） · 第 4 部分", () => {
  /**
   * 反向自检：这一族五条规则各喂一个坏形状，都必须被抓到。用**自带最小配置**而不是改现役 `.cnb.yml`（近两千行，替换没命中会被伪装成判据过了，本仓栽过）。
   * 夹具的五条流水线形状与现役一致（分支键 2 空格、项内 6 空格、`- <<: *common`），所以它同时是**解析器本身**的活体证据 —— 那 4 条收不齐，后面每条断言都无从谈起。
   */
  it("锁按类分开那五条判据不是空转：五种坏形状各被点名，而现役配置一条都不被抓", () => {
    const fixture = [
      ".lock-pr: &lock_pr",
      "  key: pr-$CNB_PULL_REQUEST_IID",
      "  cancel-in-progress: true",
      ".lock-push: &lock_push",
      "  key: push",
      "  cancel-in-progress: false",
      "  wait: true",
      ".lock-daily: &lock_daily",
      "  key: daily",
      "  cancel-in-progress: true",
      "master:",
      "  pull_request:",
      "    - name: 质量门禁",
      "      lock: *lock_pr",
      "      stages: *gates",
      "  push:",
      "    - name: master 合并复核",
      "      lock: *lock_push",
      "      stages: *push_stages",
      "  web_trigger_daily:",
      "    - name: 每日档（手动触发）",
      "      lock: *lock_daily",
      "      stages: *daily_gates",
      "  api_trigger_daily:",
      "    - name: 每日档（API 触发）",
      "      lock: *lock_daily",
      "      stages: *daily_gates",
      "",
    ].join("\n");

    /* 活体证据：解析器在这一份上收得出那 4 条流水线、锁锚点收得出 3 把。
     * 名单逐条列出来（只数条数的话，「漏了一条又把另一条错认成事件键」这类坏
     * 解析仍然看不出来）。夹具形状与**现役配置一致**：每条各自引用一把类锁，
     * 不再存在「靠继承拿锁」这一形 —— 所以 `lockRef` 那一格四条都有值。 */
    expect(
      pipelineLockAssignments(fixture).map(
        (r) => `${r.event}|${r.name}|${r.lockRef ?? "(没写)"}|${r.stagesRef}`,
      ),
    ).toEqual([
      "pull_request|质量门禁|lock_pr|*gates",
      "push|master 合并复核|lock_push|*push_stages",
      "web_trigger_daily|每日档（手动触发）|lock_daily|*daily_gates",
      "api_trigger_daily|每日档（API 触发）|lock_daily|*daily_gates",
    ]);
    expect([...lockAnchorDefinitions(fixture).keys()]).toEqual([
      "lock_pr",
      "lock_push",
      "lock_daily",
    ]);
    expect(lockClassViolations(fixture)).toEqual([]);

    // ① R1：有人**忘了写覆盖** ⇒ 那条流水线静默回落到 `pr-`，正是被修掉的那个形态。
    const forgotten = fixture.replace("      lock: *lock_push\n", "");
    expect(lockClassViolations(forgotten).join("\n")).toContain("没有显式的 lock 覆盖");

    // ② R3：两个**不同的工作清单**被并进一把锁 ⇒ 单跑会掐掉每日（本条要拦的形状）。
    const merged = fixture.replace(
      ".lock-daily: &lock_daily\n  key: daily\n",
      ".lock-daily: &lock_daily\n  key: push\n",
    );
    expect(lockClassViolations(merged).join("\n")).toContain("份不同的 stage 清单共用");

    // ③ R2：类锁**漏写** `cancel-in-progress` ⇒ 重复排队收不成一条，而不报错。
    const noCancel = fixture.replace(
      ".lock-daily: &lock_daily\n  key: daily\n  cancel-in-progress: true\n",
      ".lock-daily: &lock_daily\n  key: daily\n",
    );
    expect(lockClassViolations(noCancel).join("\n")).toContain("没有显式写 cancel-in-progress");

    // ③′ R6 的前一半：`push` 那把写回 `true` ⇒ 前一笔 push 的复核读数被销毁（ISSUE ＃2396 的形态）。
    const pushCancels = fixture.replace(
      "  key: push\n  cancel-in-progress: false",
      "  key: push\n  cancel-in-progress: true",
    );
    expect(lockClassViolations(pushCancels).join("\n")).toContain("cancel-in-progress 不是 false");

    // ③″ R6 的后一半：`wait: true` 被摘掉 ⇒ 两跑重叠时**后到那一跑**在 Prepare 里直接红
    // （ISSUE ＃3207 的现场形态：`cnb-o1g-1k6m7jj8q` 405ms 判 error、6 格全 skipped）。
    // 这一形必须单独点名 —— 只判 `cancel-in-progress` 时它一个字都不响，而那正是线上那笔。
    const pushNoWait = fixture.replace(
      "  cancel-in-progress: false\n  wait: true\n",
      "  cancel-in-progress: false\n",
    );
    expect(lockClassViolations(pushNoWait).join("\n")).toContain("没有写 wait: true");
    // 写 `wait: false` 与漏写在配置里长得不像、在语义上是一件事（平台默认就是 false）。
    const pushWaitFalse = fixture.replace("  wait: true\n", "  wait: false\n");
    expect(lockClassViolations(pushWaitFalse).join("\n")).toContain("没有写 wait: true");

    /* ④ R2 的后半：key 里放进的变量**不参与分锁** ⇒ 换一组取值 key 还是同一个，
     * 退化这件事又回来了。判的是「两代是否相同」，不是「有没有 `$`」（ISSUE ＃3982）：
     * 这里刻意用一个平台不认识的变量 —— 它在任何事件上都无值，两代必然相同。 */
    const templated = fixture.replace(
      "  key: daily\n  cancel-in-progress: true",
      "  key: daily-$CNB_UNKNOWN_VAR\n  cancel-in-progress: true",
    );
    expect(lockClassViolations(templated).join("\n")).toContain("带变量但代出来的结果与取值无关");
    /* ④′ 反向：变量**真的**参与分锁时不许判红 —— `$CNB_COMMIT` 不是
     * `LOCK_KEY_ALLOWED_VARS` 里的名字，但按 sha 分锁正是 ＃3924 要的形状。
     * 一刀切 `includes("$")` 会把这一族正确用法判红（干净 master 恒红的原地）。 */
    const shaScoped = fixture.replace(
      "  key: daily\n  cancel-in-progress: true",
      "  key: daily-$CNB_COMMIT\n  cancel-in-progress: true",
    );
    expect(lockClassViolations(shaScoped)).toEqual([]);

    // ⑤ R4 / R5：R4 —— 类锁写成那个退化形状本身；R5 —— PR 那把不再随编号变。
    const degenerate = fixture.replace(
      "  key: push\n  cancel-in-progress: false",
      "  key: pr-\n  cancel-in-progress: false",
    );
    expect(lockClassViolations(degenerate).join("\n")).toContain("与非 PR 退化 / PR 那把逐字相同");
    const prCollapses = fixture.replace(
      "  key: pr-$CNB_PULL_REQUEST_IID\n",
      "  key: pr-$CNB_DEFAULT_BRANCH\n",
    );
    expect(prCollapses, "夹具没命中：那一行 key 换形状了，这条反向判据已经空转").not.toBe(fixture);
    expect(lockClassViolations(prCollapses).join("\n")).toContain("与 PR 编号无关");

    /* ⑥ 解析器不许假装通过。两种「没有对象」是两件不同的事，都必须出声：
     *    · 一条流水线都收不出来 ⇒ 判据在空转（这一档优先，否则下面那一档会把「解析器坏了」
     *      误报成「配置没写锁」，修的人会被指错方向）；
     *    · 收得出流水线、但主列没声明锁 ⇒ 全档回落到平台默认 key（当年那次撞锁 bug 的形状）。 */
    expect(lockClassViolations("master:\n").join("\n")).toContain("解析不出");
    expect(
      lockClassViolations(
        ["master:", "  pull_request:", "    - name: 质量门禁", "      stages: *gates", ""].join(
          "\n",
        ),
      ).join("\n"),
    ).toContain("回落到平台默认 key");
  });

  it("覆盖率上报那一档接回了上报链，且**没报告时不判红**（ISSUE ＃1990）", () => {
    /* 这形态发生过两次：上报在 ＃623 删旧流水线时被一起拿走、＃1959 重建时没带回来 ⇒「洞察 → 单元测试覆盖率」永远「无 / 无」而没有任何一步红（少一条执行者与「还没跑过」长得一样）。
     * ＃3504 起执行者是 GA daily.yml 的 `覆盖率报告` step：GitHub runner 没有 `cnb` CLI（CNB 那格的 `ci-coverage-report.mjs` 走平台插件），判据本体不为换平台重抄，
     * 这里退成**产物出口** —— `full-suite-run.mjs` 已产出 lcov / json-summary，上传成 artifact 让「今天的覆盖率」有地方可取。
     * 「没有报告时不判红」的机器形状：`if: always()` + `if-no-files-found: warn` —— 单测红了仍要能拿到报告，而报告缺席不许把这一格叠成第二个红。 */
    const step = gaStepBlock(DAILY_YML, DAILY_GATE_EXECUTORS["覆盖率上报"] ?? "");
    expect(
      step,
      "GA daily.yml 里没有「覆盖率报告」step —— 平台侧的覆盖率读数又没人写了（报告连落点都没有）",
    ).toBeTruthy();
    expect(step, "「覆盖率报告」不是 `if: always()` —— 单测红了的那一跑也要能拿到报告").toContain(
      "if: always()",
    );
    expect(
      step,
      "「覆盖率报告」缺报告时必须 warn 而不是判红（`if-no-files-found` 缺省是 error —— 那正是旧版在 1~2s 内红掉的那一格的 GA 形）",
    ).toContain("if-no-files-found: warn");
    expect(
      step,
      "「覆盖率报告」要上传 `coverage/` —— 上报到别处时「今天的覆盖率」从 artifact 里取不到",
    ).toContain("path: coverage/");
    expect(
      step,
      "「覆盖率报告」必须点名 artifact 名 comfyapp-coverage —— 落点名字漂了，取报告的人按旧名找不到",
    ).toContain("name: comfyapp-coverage");
  });

  it("定时档不在本机、在 GA：CNB 无 crontab，GA schedule 在，手点口派发到同一份清单", () => {
    /* 定时重档的执行者从这台自托管机迁到 GitHub Actions 之后，「有没有每天跑一次」
     * 换了地方，判据不能跟着松掉 —— 三件各自会静默失效的事实仍要逐项钉：
     *
     *   ① CNB 配置里**不许**再有 `crontab:` 事件。留一条空占位最危险：平台不报错、
     *      只是永远不触发，而配置看上去仍像有定时档（＃1229 那一族）；本机白扛负载
     *      或两边都不跑，账面一条红都不会有。
     *   ② GA 侧 `daily.yml` / `package-desktop.yml` 必须各有 `schedule`，且 cron 对位
     *      北京 01:37 / 03:37（GitHub cron 用 UTC ⇒ 17:37 / 19:37 前一天；＃3485 起挪出
     *      整点 —— 官方明示整点高负载下 schedule 会延迟甚至被丢弃，11/9 Daily 缺席即此）。
     *      少一条 = 本机已撤定时、那边又没人起，这一档就真的没有执行者了。
     *   ③ 留在 CNB 的手点口派发到 GA daily.yml（`--preset daily`，与注册表一致）——
     *      撤的是「时钟起它」+「本机执行」，不是把这一档本身撤掉。 */
    const text = readRegisteredConfig();
    expect(
      crontabEvents(text),
      "`.cnb.yml` 里又出现了 crontab 事件 —— 定时重档已迁 GA，本机不该再被时钟起",
    ).toEqual([]);
    expect(text, "配置里少了「定时档已迁 GA」的说明锚点 —— 撤定时是决策，不是顺手删两行").toMatch(
      /定时档的执行者已从这台机迁到 GitHub Actions/,
    );

    const dailyYml = readFileSync(path.join(ROOT, ".github/workflows/daily.yml"), "utf8");
    const packageYml = readFileSync(path.join(ROOT, PACKAGE_YML), "utf8");
    expect(dailyYml, "`.github/workflows/daily.yml` 没有 schedule —— 每日档从此无人执行").toMatch(
      /^\s*schedule:\s*$/m,
    );
    expect(dailyYml, "每日档的 cron 不是北京 01:37（UTC 17:37）").toMatch(
      /cron:\s*"37 17 \* \* \*"/,
    );
    expect(packageYml, "`.github/workflows/package-desktop.yml` 没有 schedule").toMatch(
      /^\s*schedule:\s*$/m,
    );
    expect(packageYml, "桌包档的 cron 不是北京 03:37（UTC 19:37）").toMatch(
      /cron:\s*"37 19 \* \* \*"/,
    );

    const dailyTarget = GA_TRIGGER_TARGETS.find((t) => t.preset === "daily");
    if (!dailyTarget) {
      throw new Error("注册表里没有 daily 那一行，这条判据没有对象");
    }
    expect(
      stageScriptLine(text, dispatchStageName(dailyTarget)),
      "手点那一口不再派发 daily —— 「撤定时不撤判据」这句话就没有对象了",
    ).toBe(`node scripts/ci/ci-ga-dispatch.mjs --preset daily`);
    /* 每日档的「跑什么」现在全部住在 daily.yml；这一格是最贵的重格，入口与预算在
     * GA 那边继续钉（stageTimeout 的对应物是 `timeout-minutes`）。 */
    const buildStep = gaStepBlock(DAILY_YML, DAILY_GATE_EXECUTORS["每日生产构建"] ?? "");
    expect(buildStep, "GA daily.yml 里找不到「生产构建」那一格").toBeTruthy();
    expect(
      buildStep,
      "「生产构建」跑的还是裸 `pnpm run build` —— 那样这一次的绿只落在日志里、" +
        "账面上一个字不变。入口要写 `node scripts/ci/ci-daily-build.mjs`",
    ).not.toContain("pnpm run build");
    const entry = "scripts/ci/ci-daily-build.mjs";
    expect(buildStep, `「生产构建」没有点名 ${entry}`).toContain(entry);
    expect(
      existsSync(path.join(ROOT, entry)),
      `${entry} 不在盘上 —— 那一步会在 GA 侧以「文件不存在」的形态红`,
    ).toBe(true);
    /* 预算：一天的预算只有这一条，卡满 2h 墙钟等于当天这一跑没有结论。
     * GA 的 `timeout-minutes: 30` 对位 CNB 那格的 `timeout: 30m`。 */
    expect(
      buildStep,
      "「生产构建」没有 `timeout-minutes` 预算 —— GA job 顶层是 300m 兜底，卡死要等满才有人知道",
    ).toContain("timeout-minutes: 30");
  });

  it("每日档重格红后有环境证据步：dmesg 的 OOM 行 + 内存读数（ISSUE ＃3333）", () => {
    /* 立案现场：GA Daily 连续多天红在不同重格（全量E2E / API 文档 / 单元测试），每次
     * 环境杀都停在「最大嫌疑」——hosted runner 的内核 OOM 行不会自己进 step 日志，
     * dmesg 在 ubuntu-24.04 镜像上要 sudo。这一步 `if: failure()` 兜住全部会红的格：
     * 一个诊断点，不按重格复制三份；绿的那一跑一个字节都不付。 */
    const dailyYml = readFileSync(path.join(ROOT, ".github/workflows/daily.yml"), "utf8");
    const stepAt = dailyYml.indexOf("name: 环境证据");
    expect(
      stepAt,
      "每日档没有「环境证据」诊断步 —— 重格的环境杀永远停在「疑似 OOM」",
    ).toBeGreaterThan(-1);
    expect(
      stepAt,
      "「环境证据」没排在「单元测试」之后 —— 排在它前面的会红格没被兜住",
    ).toBeGreaterThan(dailyYml.indexOf("name: 单元测试"));
    expect(
      stepAt,
      "「环境证据」该在「覆盖率报告」之前 —— 它是诊断读数，不该排到产物出口后面",
    ).toBeLessThan(dailyYml.indexOf("name: 覆盖率报告"));
    const stepText = dailyYml.slice(stepAt, dailyYml.indexOf("name: 覆盖率报告"));
    expect(stepText, "「环境证据」不是 `if: failure()` —— 绿的那一跑也要付这笔钱").toContain(
      "if: failure()",
    );
    expect(stepText, "没有 dmesg 的 OOM 行读数 —— 证据步空转").toContain("dmesg");
    expect(stepText, "没有内存读数（free -h）—— 只有 OOM 行分不出「耗尽」还是「被杀」").toContain(
      "free -h",
    );
  });
});
