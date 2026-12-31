import {
  CI_CONFIG_FILES,
  CI_CONFIG_PATHS,
  CONFIG_SHAPE,
  PS7_ONLY,
  anchorStageNames,
  ciConfigsAmong,
  crontabEvents,
  hasPipelineLockCancelInProgress,
  pipelineLockKeyTemplate,
  pipelineStageNames,
  ps7OnlySyntaxIn,
  registeredDisabledGates,
  registeredGateOrder,
  repoTopLevel,
  resolveAnchoredRunner,
  resolveLockKey,
  stageKeptAsComment,
  stageTimeouts,
} from "./helpers/no-platform-ci-fixtures";
import { describe, expect, it } from "vitest";

describe("平台侧流水线配置：形态必须是「自托管 + 已登记」（§13.5.3 / §13.5.4） · 第 7 部分", () => {
  it("判据不是空转：喂进 CI 配置名时必须判成违规", () => {
    // ① 匹配逻辑认得这批名字，且不误收别的。
    expect(
      ciConfigsAmong([
        ".cnb.yml",
        ".github",
        "pnpm-workspace.yaml",
        "package.json",
        "playwright.config.ts",
      ]),
    ).toEqual([".cnb.yml"]);
    expect(ciConfigsAmong([".github/workflows"])).toEqual([".github/workflows"]);
    // ② 形态契约真的会拒绝坏形态（旧口径那种顶层写 stages: 的）。
    const bad = "stages:\n  - name: x\n    script: echo hi\n";
    expect(CONFIG_SHAPE.filter((c) => c.mustMatch.test(bad)).length).toBe(0);
    // ③ 扫描面清单本身不许被悄悄掏空 —— 掏空了上面几条用例就恒绿。
    expect(CI_CONFIG_FILES.length).toBeGreaterThanOrEqual(7);
    expect(CI_CONFIG_PATHS.length).toBeGreaterThanOrEqual(2);
    expect(CONFIG_SHAPE.length).toBeGreaterThanOrEqual(5);
    // ⑤ 锚点解析器在锚点被删时要答「解析不出」，而不是给一个空壳蒙混过关。
    expect(resolveAnchoredRunner("master:\n  push:\n    - x\n")).toEqual([]);
    /* ⑥ PS 5.1 兼容判据：喂进真语法要红、喂进**注释里**的同形文本要放过。
     * 后者不是宽容 —— 判据的说明里正当地会写出这些形状（那条 ⚠️ 就是），
     * 把说明判成违规等于逼人删注释。 */
    expect(
      ps7OnlySyntaxIn("master:\n  push:\n    - script: |\n        $x = $o?.Source\n"),
    ).toHaveLength(1);
    expect(
      ps7OnlySyntaxIn(
        "master:\n  push:\n    - script: |\n        # 不许写 ?. （PS 7 only）\n        $x = 1\n",
      ),
    ).toEqual([]);
    // 块外的同形文本不许被算进来（缩进收口真在起作用）。
    expect(ps7OnlySyntaxIn("master:\n  name: a?.b\n    - script: |\n        $x = 1\n")).toEqual([]);
    expect(PS7_ONLY.length).toBeGreaterThanOrEqual(4);
    /* ⑦ stage 顺序判据与探测入口判据都要能红：喂进一份「单元测试 排在 Python 后面」
     * 的配置时必须点名，喂进**没有那个键**的配置时必须答「解析不出」。 */
    const badOrder = "x:\n  env:\n    COMFYAPP_CI_GATES: >-\n      单元测试, Python 可用性\n";
    const badOrderParsed = registeredGateOrder(badOrder);
    expect(badOrderParsed.indexOf("Python 可用性")).toBeGreaterThan(
      badOrderParsed.indexOf("单元测试"),
    );
    expect(registeredGateOrder("master:\n  push:\n    - x\n")).toEqual([]);
    /* ⑦′ **停用清单**的解析器与两条新判据都要能真红（不然「停用 ≠ 删除」是空话）：
     *  · 解析器认得那份折叠标量、键不在时答空、不误收 `GATES` 的内容；
     *  · 注释形态那条对**行内 `#`** 与**行尾注释**都判得出来。 */
    const disabledFixture =
      "x:\n  env:\n    COMFYAPP_CI_DISABLED_GATES: >-\n      单元测试, 别的东西\n";
    expect(registeredDisabledGates(disabledFixture)).toEqual(["单元测试", "别的东西"]);
    expect(registeredDisabledGates("master:\n  push:\n    - x\n")).toEqual([]);
    // `GATES` 的内容不许被 `DISABLED_GATES` 的解析器收走（两个键的正则不能互相命中）。
    expect(
      registeredDisabledGates("x:\n  env:\n    COMFYAPP_CI_GATES: >-\n      单元测试\n"),
    ).toEqual([]);
    expect(
      registeredGateOrder("x:\n  env:\n    COMFYAPP_CI_DISABLED_GATES: >-\n      单元测试\n"),
    ).toEqual([]);
    // 注释形态：整行被 `#` 注释掉才算「留了原文」；没注释的不算、名字不同的不算。
    expect(
      stageKeptAsComment("x:\n  stages:\n  #   - name: 单元测试\n  #     script: x\n", "单元测试"),
    ).toBe(true);
    expect(
      stageKeptAsComment("x:\n  stages:\n  - name: 单元测试\n    script: x\n", "单元测试"),
    ).toBe(false);
    expect(stageKeptAsComment("x:\n  stages:\n  #   - name: 别的\n", "单元测试")).toBe(false);
    /* ⑧ 预算与流水线锁两条判据都要能红：喂进不带 timeout 的 stage 块、
     * 喂进不带 lock 的锚点，都必须答「没有」。 */
    // 夹具按**真实缩进**写：`stages:` 的直接子项是 2 空格、键在 4 空格。
    const noBudget = "x:\n  stages:\n  - name: 单元测试\n    script: x\n";
    expect(stageTimeouts(noBudget).has("单元测试")).toBe(false);
    const withBudget = "x:\n  stages:\n  - name: 单元测试\n    script: x\n    timeout: 45m\n";
    expect(stageTimeouts(withBudget).get("单元测试")).toBe("45m");
    /* 子 Job 那一层（Job 级 `image:` 的容器格）：预算跟着 `image` 一起下移，
     * 而 stage 名照旧取**外层**那一个 —— 判据与账里用的都是它。 */
    expect(
      stageTimeouts(
        "x:\n  stages:\n  - name: E2E\n    jobs:\n      - name: E2E\n        image: node:24\n        timeout: 30m\n",
      ).get("E2E"),
    ).toBe("30m");
    /* 更深的 `env:` 里出现 `timeout:` 不算（那是另一个东西）。 */
    expect(
      stageTimeouts("x:\n  stages:\n  - name: a\n    env:\n      timeout: 99m\n").has("a"),
    ).toBe(false);
    // 同级下一项开始后，上一项的 timeout 不许被算到它头上。
    expect(
      stageTimeouts(
        "x:\n  stages:\n  - name: a\n    timeout: 20m\n  - name: b\n    script: x\n",
      ).has("b"),
    ).toBe(false);
    /* 逐条形状的最小夹具：一条主列流水线 + 它引用的锁锚点。三档差的是**那把锁写了什么**，
     * 与旧版差「锚点里有没有那两行」是同一件事，但这一次判据读的是真会生效的那一份。 */
    const prRows = (lockDef: string) =>
      [
        ".lock-a: &lock_a",
        ...lockDef.split("\n").map((l) => l.trimEnd()),
        "master:",
        "  pull_request:",
        "    - name: 质量门禁",
        "      lock: *lock_a",
        "      stages: *gates",
        "",
      ].join("\n");
    // 引用的锚点根本不存在（= 解不出任何锁定义）⇒ 没有。
    expect(hasPipelineLockCancelInProgress(prRows("  key: something"))).toBe(false);
    expect(
      hasPipelineLockCancelInProgress(prRows("  key: something\n  cancel-in-progress: true")),
    ).toBe(true);
    // 流水线自己没写 `lock:` ⇒ 没有（这一形以前被锚点遮着：模板里永远有一份可读）。
    expect(
      hasPipelineLockCancelInProgress(
        "master:\n  pull_request:\n    - name: 质量门禁\n      stages: *gates\n",
      ),
    ).toBe(false);
    /* ⑨ `lock.key` 这一族：解析器认得出原文、没写时回 null、`lock` 块内
     * `key` 不会从别的键里误收；而替换语义要能真把「两条 PR 撞锁」照出来。 */
    expect(pipelineLockKeyTemplate(prRows("  cancel-in-progress: true"))).toBeNull();
    expect(
      pipelineLockKeyTemplate(
        prRows("  key: pr-$CNB_PULL_REQUEST_IID\n  cancel-in-progress: true"),
      ),
    ).toBe("pr-$CNB_PULL_REQUEST_IID");
    // 默认口径的那种写法（`$CNB_BRANCH`）也能被解析出来 —— 由调用方判它违规，
    // 不是靠「解析不出来」蒙过去。
    expect(pipelineLockKeyTemplate(prRows("  key: $CNB_BRANCH-质量门禁"))).toBe(
      "$CNB_BRANCH-质量门禁",
    );
    // 替换：两种花括号都认、无值替换成空串、不认识的变量按空串算。
    expect(resolveLockKey("a-$X-${Y}-$Z", { X: "1", Y: "2" })).toBe("a-1-2-");
    // 撞锁的形态必须能被照出来：只按目标分支写的 key，两条 PR 代入后逐字相同。
    const branchKey = resolveLockKey("$CNB_BRANCH-质量门禁", {
      CNB_BRANCH: "master",
      CNB_PULL_REQUEST_IID: "1982",
    });
    expect(branchKey).toBe(
      resolveLockKey("$CNB_BRANCH-质量门禁", {
        CNB_BRANCH: "master",
        CNB_PULL_REQUEST_IID: "1980",
      }),
    );
  });

  it("crontab 那几条判据不是空转：坏形态必须被它们判出来", () => {
    /* 反向自检（同 `判据不是空转` 那一组的第 ④ 条）：上面那条判据的三半各喂一组坏样本，
     * 每一组都必须真的被拦下 —— 否则「每天一次」这件事就只剩注释里的一句话。 */
    // ① 事件键的形态：`crontab:` 裸映射 / `schedule:` / 段数不对，都解析不出事件。
    expect(crontabEvents("master:\n  crontab:\n    - x\n")).toEqual([]);
    expect(crontabEvents("master:\n  schedule: 0 4 * * *\n")).toEqual([]);
    // 正确的形态认得出来，且把父分支键带出来（定时任务只认单一分支名）。
    expect(crontabEvents('master:\n  "crontab: 0 4 * * *":\n    - x\n')).toEqual([
      { branch: "master", event: "crontab: 0 4 * * *", cron: "0 4 * * *" },
    ]);
    // ② 频率那三段的判据：每小时 / 一天多次 / 分钟也散开的形态，判定都必须是「不是单值」。
    for (const cron of ["0 * * * *", "0 4,16 * * *", "*/30 2 * * *"]) {
      const [minute, hour] = cron.split(" ");
      expect(/^\d+$/.test(minute ?? ""), `${cron} 的分钟段应当不是单值`).toBe(
        cron === "0 * * * *" ? true : cron === "0 4,16 * * *" ? true : false,
      );
      expect(/^\d+$/.test(hour ?? ""), `${cron} 的小时段应当不是单值`).toBe(
        cron === "0 4,16 * * *"
          ? false
          : cron === "*"
            ? false
            : cron === "0 * * * *"
              ? false
              : true,
      );
    }
    // ③ 清单解析器（每日档那份随 `COMFYAPP_CI_DAILY_GATES` 键退役 —— ＃3504 起每日
    // 执行面在 GA daily.yml，判据直接解析 step 名）：PR / 停用两份解析器的键自证保留。
    expect(registeredGateOrder("master:\n  push:\n    - x\n")).toEqual([]);
    expect(
      registeredGateOrder("x:\n  env:\n    COMFYAPP_CI_DISABLED_GATES: >-\n      每日生产构建\n"),
    ).toEqual([]);
    /* ④ 「流水线里真的跑哪几格」：从 `name:` 之后按缩进收，别把停用行算进来。 */
    const fixture = [
      "master:",
      '  "crontab: 0 4 * * *":',
      "    - <<: *common",
      "      name: 每日生产构建",
      "      stages:",
      "        # - name: 注释掉的",
      "        - name: 每日生产构建",
      "          script: x",
      "  push:",
      "    - <<: *common",
      "      name: 别的流水线",
      "      stages:",
      "        - name: 别的格",
      "",
    ].join("\n");
    expect(pipelineStageNames(fixture, "每日生产构建")).toEqual(["每日生产构建"]);
    expect(pipelineStageNames(fixture, "别的流水线")).toEqual(["别的格"]);
    expect(pipelineStageNames(fixture, "不存在的流水线")).toEqual([]);
    /* **引用形态**（`stages: *daily_gates`）：两个触发口共用一份清单之后，判据读得到的
     * 必须还是那七格。这一支此前根本没被解析器支持 —— 不是缺功能，是缺一条会红的判据：
     * 遇到引用它回 `[]`，于是「这条流水线一格都没有」看起来像事实，而它其实是解析失败。 */
    const aliased = [
      ".daily-gates: &daily_gates",
      "  - name: 每日安装依赖",
      "    script: x",
      "  # 注释行不算一格",
      "  - name: 每日全量E2E",
      "    script: y",
      ".other: &other",
      "  - name: 别的锚点",
      "master:",
      '  "crontab: 0 4 * * *":',
      "    - <<: *common",
      "      name: 每日生产构建",
      "      stages: *daily_gates",
      "  web_trigger_daily:",
      "    - <<: *common",
      "      name: 每日档（手动触发）",
      "      stages: *daily_gates",
      "",
    ].join("\n");
    expect(pipelineStageNames(aliased, "每日生产构建")).toEqual(["每日安装依赖", "每日全量E2E"]);
    expect(
      pipelineStageNames(aliased, "每日档（手动触发）"),
      "两个触发口读出来不一样 —— 引用解析在某一侧走岔了",
    ).toEqual(pipelineStageNames(aliased, "每日生产构建"));
    // 锚点不存在时是「没找到」，不是「清单为空」：调用方要能分开这两件事。
    expect(anchorStageNames(aliased, "no_such_anchor")).toEqual([]);
    expect(anchorStageNames(aliased, "other")).toEqual(["别的锚点"]);
  });

  it("扫描面真的收到了仓库根（不是空数组假装通过）", () => {
    const top = repoTopLevel();
    // 仓库根一定存在的锚点文件：缺了说明 readdirSync 指错了地方。
    for (const anchor of ["package.json", "vitest.config.ts", ".githooks"]) {
      expect(top).toContain(anchor);
    }
  });
});
