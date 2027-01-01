import { readFileSync } from "node:fs";
import path from "node:path";
import { POLL_BUDGET_MS } from "../scripts/ci/ci-github-verdict-read.mjs";
import {
  DAILY_YML,
  LOCK_KEY_ALLOWED_VARS,
  ROOT,
  gaDailyJobSteps,
  gaJobBlock,
  hasPipelineLockCancelInProgress,
  lockClassViolations,
  pipelineLockAssignments,
  pipelineLockKeyTemplate,
  pipelineStageNames,
  readRegisteredConfig,
  registeredDisabledGates,
  registeredGateOrder,
  resolveLockKey,
  stageKeptAsComment,
  stageTimeouts,
} from "./helpers/no-platform-ci-fixtures";
import { describe, expect, it } from "vitest";

/** 解析 workflow 的 job 级 `timeout-minutes`（4 空格缩进；step 级 8 空格不算），按 job 聚成读数。 */
function workflowJobTimeouts(text: string): Array<{ job: string; minutes: number }> {
  const out: Array<{ job: string; minutes: number }> = [];
  let inJobs = false;
  let job = "";
  for (const line of text.split(/\r?\n/)) {
    if (line === "jobs:") {
      inJobs = true;
      continue;
    }
    if (!inJobs) {
      continue;
    }
    if (/^\S/.test(line)) {
      inJobs = false;
      continue;
    }
    const jobName = /^ {2}(?<name>[A-Za-z0-9_-]+):\s*$/.exec(line)?.groups?.["name"] ?? "";
    if (jobName !== "") {
      job = jobName;
      continue;
    }
    const minutes = /^ {4}timeout-minutes:\s*(?<minutes>\d+)\b/.exec(line)?.groups?.["minutes"];
    if (minutes !== undefined && job !== "") {
      out.push({ job, minutes: Number(minutes) });
    }
  }
  return out;
}

describe("平台侧流水线配置：形态必须是「自托管 + 已登记」（§13.5.3 / §13.5.4） · 第 3 部分", () => {
  it("`每日单元测试` 排在 GA 每日档全部前提格之后", () => {
    const steps = gaDailyJobSteps();
    const testAt = steps.findIndex((n) => n.startsWith("单元测试"));
    /* 两个名字都必须取到：取不到就是**这一格被从清单里删了**，而顺序判据会退化成
     * 「-1 比 -1 小」那种永远成立的空判（解析失败伪装成结论）。 */
    expect(testAt, "`单元测试` 不在 GA daily.yml 里了").toBeGreaterThanOrEqual(0);
    for (const prerequisite of ["安装依赖", "同步数据库表结构"]) {
      const at = steps.findIndex((n) => n.startsWith(prerequisite));
      expect(at, `GA daily.yml 里没有「${prerequisite}」step`).toBeGreaterThanOrEqual(0);
      expect(
        at,
        `GA daily.yml 的「${prerequisite}」必须排在「单元测试」之前：缺 ${prerequisite} 时那一格照旧往下跑，` +
          "红的形态是几十分钟之后一句 `timeout`，读不到原因",
      ).toBeLessThan(testAt);
    }
  });

  it("`单元测试` 是 GA 每日档最后一个**会红的格**；其后只允许读数型尾巴", () => {
    /* 业主口径：「将每日单元测试放最后，最容易出问题的放最后」。这是**覆盖面**不是偏好：GA 的 steps 串行且失败即停，而这一格是唯一会因机器负载红的 ——
     * 实测 `cnb-b0l-1k59op66t` 775 份只 1 份红在 `Test timed out in 30000ms`（同时另有两份在跑全量 vitest/eslint），其后三格全 `skipped` ⇒ 它排中间时一次抖动决定那三格这一天跑不跑。
     * ＃3504 起顺序判在 GA daily.yml：其后只允许 `if: failure()`（环境证据，绿跑不付钱、红跑不吞结论）与
     * `if: always()`（覆盖率报告 warn / 镜像漂移）这些**读数型尾巴**，不能再有会红的重格。
     * ⚠️ 顺序只在 `daily` 这一个 job 内有意义 —— `失败立案` 自 ＃3563 起是**下游 job**，
     * 它不在这条尾巴里（它的 `if: failure()` / `continue-on-error` 由立案那条判据钉在 job 级）。 */
    const steps = gaDailyJobSteps();
    const idx = steps.findIndex((n) => n.startsWith("单元测试"));
    expect(steps.length, "GA daily.yml 解析不出 steps —— 这条顺序判据没有对象了").toBeGreaterThan(
      0,
    );
    expect(idx, "GA 每日档必须有 `单元测试`").toBeGreaterThanOrEqual(0);
    expect(
      steps.slice(idx + 1),
      "`单元测试` 之后只能跟读数型尾巴（环境证据 / 覆盖率报告 / 镜像漂移判据），不能再有会红的格",
    ).toEqual([
      "环境证据（失败时：dmesg 的 OOM 行 + 内存读数）",
      "覆盖率报告（artifact；对位 CNB 的 `覆盖率上报` 格）",
      "镜像漂移判据（CNB master vs GitHub master）",
    ]);
    /* 「读数型」不是嘴上说说：尾巴三格各自带 `if:` 限形 —— 证据只在失败那一跑、
     * 覆盖率与漂移不挡树级读数。谁把尾巴换成无条件会红的格，上面那条 toEqual 已经红；
     * 这里再钉 `if:` 形状，把「尾巴必须是读数」这件事留在机器可读的面上。
     * 取的是 **`daily` 那个 job 的块**而不是整份文件：整份搜会把下游 job 的 `if:` 也算进来，
     * 于是「尾巴被换成无条件重格」这种红会被别处的字面量掩盖过去。 */
    const dailyJob = gaJobBlock(DAILY_YML, "daily") ?? "";
    const unitAt = dailyJob.indexOf("      - name: 单元测试");
    expect(
      unitAt,
      "在 `daily` job 块里定位不到「单元测试」—— 这条尾巴判据没有对象了",
    ).toBeGreaterThan(-1);
    const tail = dailyJob.slice(unitAt);
    expect(
      (tail.match(/if: (?:failure|always)\(\)/g) ?? []).length,
      "单元测试之后的尾巴没有 `if: failure()` / `if: always()` 限形 —— 它们必须是读数型格子",
    ).toBeGreaterThanOrEqual(3);
  });

  it("被停用的 stage 在 `COMFYAPP_CI_DISABLED_GATES` 里登记了，且原文以注释形态留着", () => {
    const text = readRegisteredConfig();
    const disabled = registeredDisabledGates(text);
    /* 反向：`DISABLED_GATES` 里登记了的名字，`GATES` 里就不许再有它 ——
     * 两边同时挂着等于「既跑又停」，两个判据各说各话（本仓反模式表那条）。 */
    const order = registeredGateOrder(text);
    const both = disabled.filter((n) => order.includes(n));
    expect(
      both,
      "这些 stage 同时出现在 COMFYAPP_CI_GATES 与 COMFYAPP_CI_DISABLED_GATES 里 —— " +
        "既跑又停，清单自己就矛盾了",
    ).toEqual([]);
    /* 停用 ≠ 删除：原文要 grep 得回来，恢复动作才是「取消注释」。 */
    for (const name of disabled) {
      expect(
        stageKeptAsComment(text, name),
        `\`${name}\` 被停用了，但 .gates 里找不到它以注释形态留着的 \`- name: ${name}\` ` +
          "—— 那就没有原文可恢复，停用退化成删除",
      ).toBe(true);
    }
  });

  it("`单元测试` 仍是**停用**而不是被删掉（ISSUE ＃1959 的临时屏蔽）", () => {
    /* 这条把「本仓此刻真的把单元测试停用了」钉成事实，并给出恢复判据的入口。
     * 它**故意不判**「永远停用」—— 停用是临时的，加回来时这条用例会因
     * `单元测试` 回到 GATES 而走另一支（此时它必须不再出现在 DISABLED 里）。 */
    const text = readRegisteredConfig();
    const order = registeredGateOrder(text);
    const disabled = registeredDisabledGates(text);
    const inGates = order.includes("单元测试");
    const inDisabled = disabled.includes("单元测试");
    expect(
      inGates !== inDisabled,
      inGates
        ? "`单元测试` 回到了 COMFYAPP_CI_GATES，但还在 COMFYAPP_CI_DISABLED_GATES 里 —— " +
            "恢复时要把它从停用清单里删掉"
        : "`单元测试` 既不在 GATES、也不在 DISABLED_GATES 里 —— 停用必须留痕（见上一条）",
    ).toBe(true);
    /* 停用档才要求留痕 —— 条件收进合取式（未停用即恒真），断言本体无条件跑。 */
    expect(
      !inDisabled || stageKeptAsComment(text, "单元测试"),
      "`单元测试` 被停用了，但 .gates 里没有它的注释原文 —— 恢复时无原文可依",
    ).toBe(true);
  });

  it("`oxfmt 格式` 是**在跑**的那一档，不是停用（2026-11-05 起执行者是 GA）", () => {
    /* 这格曾在停用清单里（2026-10-16 让位给 E2E 调试）；ISSUE ＃2010 把它从本地钩子挪到平台侧接管，
     * 2026-11-05 薄化再把它从 CNB PR 档搬到 `.github/workflows/pr-gate.yml`（同一句命令）。
     * 两次搬的都是「判据 ⇄ 执行者」关系，判据本身一字未改。这里判三件事：
     * ① GA 真的跑了它；② 它不在 CNB 的停用清单里（那是「不许跑」，与搬走是两件事）；
     * ③ 它也不再以 stage 形态留在 PR 清单里 —— 留一份没人执行的 stage 正是这次要清掉的东西。 */
    const workflow = readFileSync(path.join(ROOT, ".github/workflows/pr-gate.yml"), "utf8");
    expect(
      workflow,
      "`.github/workflows/pr-gate.yml` 里没有 `check-format.cjs --changed` —— 2026-11-05 把" +
        "`oxfmt 格式` 从 CNB PR 档搬走后，它是这条判据唯一的执行者；两边都没有 = 没人跑它",
    ).toContain("node scripts/gates/check-format.cjs --changed");
    const disabled = registeredDisabledGates(readRegisteredConfig());
    expect(
      disabled,
      "`oxfmt 格式` 还在 `COMFYAPP_CI_DISABLED_GATES` 里 —— 那一项是 2026-10-16 的临时" +
        "让位（恢复条件是 E2E 一绿 + 日志中文可读），与「搬执行者」不是同一件事；" +
        "此刻它是这条判据的唯一执行者，停用等于把它关掉",
    ).not.toContain("oxfmt 格式");
    expect(
      registeredGateOrder(readRegisteredConfig()),
      "`oxfmt 格式` 又出现在 `COMFYAPP_CI_GATES` 里 —— 2026-11-05 起它由 GA 执行，" +
        "在 PR 清单里再登记一份等于给同一件事记两次执行者（而这边没有任何 stage 会跑它）",
    ).not.toContain("oxfmt 格式");
  });

  it("慢 stage 带着量级余量的 `timeout` 预算（不然卡死要等满 2h 才有人知道）", () => {
    const text = readRegisteredConfig();
    const timeouts = stageTimeouts(text);
    /* 为什么点名这几格而不是所有 stage：其余都是秒级（`node scripts/check-*.cjs` 一族），加预算只是噪音；真正的成本集中在这四个，且它们恰好是实测挂过或最可能挂的。
     * `单元测试` 被**临时停用**时不在清单里 ⇒ 这里也不要求预算，预算跟着 stage 走，加回来（不再出现在停用清单）即自动恢复。
     * `生成态文档与源同步` 曾是第五个（＃1981）：`--check --autofix` 要就地重渲染再判；2026-10-19 收进聚合档 `重档静态判据`。2026-11-05 那一格整格搬到 GA，本文件的预算判据不再点它（GA 的 job 自带 `timeout-minutes`）。
     */
    const disabled = registeredDisabledGates(text);
    /* ⚠️ `生产构建`（2026-10-18）与 `E2E 关键流程`（2026-10-19）**都从这一列摘掉了**，不是因为预算可以不要：它们只在每日档（`每日生产构建` / `每日全量E2E`）。
     * 它们的预算与入口形态由「定时那一跑」那条判据钉；这里再留两个不存在的名字只会是空话。
     * 「谁加回 PR 却不给预算」由 `MUST_ALWAYS_RUN`（`ci-incremental-gates`）与 `.gates` 那两段撤档说明看着。 */
    const required = [
      "ESLint 零警告",
      "单元测试",
      /* 2026-11-08 转正（ISSUE ＃3378）：`GitHub 判决回读` 随老轮询主列停用，换成
       * `GA 回调结论回读` —— 它同样要活到 GA 出结论（站内短轮询 100m 预算，
       * 取法：≥ GA 最长 job `test-gates` 90m + 10m 余量；跨文件对账见下方预算一致性用例），
       * 预算缺席时卡死要等满 2h 才有人知道，所以这一列不能空。 */
      "GitHub 镜像同步",
      "GA 判决回读",
      // 2026-11-02 `受影响用例` / `固定结构用例` 从 **CNB 侧**撤到每日全量单测：这两个
      // **CNB PR stage** 不再存在，预算要求随之解除（GA 的 PR 侧仍有那两个 job ——
      // 它们的预算是 workflow 里的 `timeout-minutes: 45`，不在本表；见规范 §13.5.41）。
    ].filter((name) => !disabled.includes(name));
    const missing = required.filter((name) => !timeouts.has(name));
    expect(
      missing,
      "这些 stage 没有 `timeout` 预算：平台默认 Job 上限是 2 小时，卡死时要等满才有人知道 " +
        "（实测 cnb-jt3-1k5071kou 的 `ESLint 零警告` 与 cnb-did-1k50659np 的 `单元测试` " +
        "各挂 8640s，只留下 `timeout of 8640000ms exceeded`）",
    ).toEqual([]);
    // 预算必须是**分钟量级**：写成 `2h` 等于没写（平台默认就是这个数）。
    for (const name of required) {
      const raw = timeouts.get(name) ?? "";
      const m = /^(?<amount>\d+)(?<unit>[smh])$/.exec(raw);
      expect(m, `${name} 的 timeout 写法认不出：${raw}`).not.toBeNull();
      if (!m) {
        continue;
      }
      const unit = m.groups?.["unit"];
      const minutes =
        Number(m.groups?.["amount"] ?? 0) * (unit === "h" ? 60 : unit === "s" ? 1 / 60 : 1);
      /* `GA 判决回读` 的本职是**等 GA 出结论**：下限跟着脚本预算走（`POLL_BUDGET_MS` 就是
       * 那一跑 `ci-github-verdict-read.mjs` 自己用的数），这里只钉「stage 外框包得住
       * 脚本预算、且不贴平台 2h 上限」；其余 stage 仍是「卡死要早报」的 10~60m 量级窗。 */
      const isGaReadout = name === "GA 判决回读";
      const floorMin = isGaReadout ? Math.ceil(POLL_BUDGET_MS / 60_000) : 10;
      const ceilMin = isGaReadout ? Math.ceil(POLL_BUDGET_MS / 60_000) + 15 : 60;
      const overReason = isGaReadout
        ? "外框要比脚本预算宽出进程开销，又不与平台默认的 2h 上限没有区别"
        : "那与平台默认的 2h 上限没有区别，起不到「卡死要早报」的作用";
      expect(
        minutes,
        `${name} 的 timeout=${raw} 超出量级窗（上限 ${String(ceilMin)}m）—— ${overReason}`,
      ).toBeLessThanOrEqual(ceilMin);
      expect(
        minutes,
        `${name} 的 timeout=${raw} 太紧（真跑得完的形态会被误杀；下限 ${String(floorMin)}m）`,
      ).toBeGreaterThanOrEqual(floorMin);
    }
  });

  it("CNB 回读预算与外框盖得住 GA 最长 job 超时（跨文件一致性，漂移即红）", () => {
    const workflowPath = path.join(ROOT, ".github", "workflows", "pr-gate.yml");
    const jobTimeouts = workflowJobTimeouts(readFileSync(workflowPath, "utf8"));
    expect(jobTimeouts.length, "pr-gate.yml 解析不出 job 级 timeout-minutes").toBeGreaterThan(0);
    const longest = jobTimeouts.reduce((max, cur) => (cur.minutes > max.minutes ? cur : max));
    const budgetMin = POLL_BUDGET_MS / 60_000;
    const minMarginMin = 10;
    expect(
      budgetMin,
      `POLL_BUDGET_MS=${String(budgetMin)}m 必须 ≥ GA 最长 job「${longest.job}」的 timeout-minutes（${String(longest.minutes)}m）+ ${String(minMarginMin)}m 余量 —— 否则 GA 还在跑、CNB 已按预算耗尽退 2 拦合`,
    ).toBeGreaterThanOrEqual(longest.minutes + minMarginMin);
    const outerRaw = stageTimeouts(readRegisteredConfig()).get("GA 判决回读") ?? "";
    const outerMatch = /^(?<amount>\d+)m$/.exec(outerRaw);
    expect(outerMatch, `GA 判决回读 的外框 timeout 写法认不出：${outerRaw}`).not.toBeNull();
    const outerMin = Number(outerMatch?.groups?.["amount"] ?? 0);
    expect(
      outerMin,
      `CNB 外框 timeout=${outerRaw} 必须 ≥ GA 最长 job（${String(longest.minutes)}m）+ 余量`,
    ).toBeGreaterThanOrEqual(longest.minutes + minMarginMin);
    expect(outerMin, `CNB 外框 timeout=${outerRaw} 必须宽于脚本轮询预算`).toBeGreaterThan(
      budgetMin,
    );
  });

  it("流水线级 `lock` 声明了 `cancel-in-progress`（一台节点上别堆几条全量流水线）", () => {
    expect(
      hasPipelineLockCancelInProgress(readRegisteredConfig()),
      "`.common` 锚点里没有 `lock.cancel-in-progress: true` —— 自托管只有一台节点，" +
        "一次 PR 上连推几个提交就会把几条全量流水线堆到同一台机上互相挤压" +
        "（实测 cnb-jt3-1k5071kou / cnb-did-1k50659np / cnb-s61-1k50eo6p1 三条一起冻结）。" +
        "旧的那几条对应的是已被取代的修订号，它们的读数本来就没有意义",
    ).toBe(true);
  });

  it("流水线级 `lock.key` 显式写了，且**不按目标分支**分锁（并行 PR 会互相掐停）", () => {
    const text = readRegisteredConfig();
    const template = pipelineLockKeyTemplate(text);
    expect(
      template,
      "`.common` 锚点里没有 `lock.key` —— 平台默认 key 是 `分支名-流水线名`，" +
        "而 `pull_request` 下 `CNB_BRANCH` 是**目标分支名**，于是全仓所有 PR " +
        "共用一把锁、`cancel-in-progress` 退化成「全仓只留最新那一跑」：" +
        "任意两条并行 PR 互相掐停（现场：PR ＃1980 掐了 ＃1982）。" +
        "代价不是「慢」，是白跑一整条",
    ).not.toBeNull();
    if (template === null) {
      return;
    }
    // ① 代入的变量必须在白名单里 —— `CNB_BRANCH` 正是那个会退化成目标分支的。
    const used = [...template.matchAll(/\$\{?(?<name>[A-Za-z0-9_]+)\}?/g)].map(
      (m) => m.groups?.["name"] ?? "",
    );
    const stray = used.filter(
      /* as const 只读元组收窄成字符串数组，避免为 includes 扩宽常量本身。 */
      (name) => !(LOCK_KEY_ALLOWED_VARS as ReadonlyArray<string>).includes(name),
    );
    expect(
      stray,
      `\`lock.key\` 用了白名单外的变量 ${stray.join(" / ")}：` +
        "`CNB_BRANCH` 在合并类事件下是**目标分支名**（全仓 PR 撞同一把锁），" +
        "`CNB_PULL_REQUEST_ID` 是跨仓全局 ID（粒度比这里需要的粗），" +
        "两者的取舍写在 .cnb.yml 那段注释里",
    ).toEqual([]);
    // ② 语义：把变量真代进去，两条不同 PR 的 key 必须不同。
    const prKey = (iid: string) =>
      resolveLockKey(template, {
        CNB_PULL_REQUEST_IID: iid,
        CNB_PULL_REQUEST: "true",
      });
    expect(
      prKey("1982"),
      "两条并行 PR 解析出同一把锁 —— 后到的那条会把先跑的掐掉（正是要修的形态）",
    ).not.toBe(prKey("1980"));
    // ③ 同一 PR 内连着推提交仍要落回同一把锁（否则「只留最新那一跑」就没了）。
    expect(prKey("1982")).toBe(prKey("1982"));
    /* ④ 非 PR 事件（`push`）不能与任何一条 PR 撞锁：那里 `CNB_PULL_REQUEST_IID`
     * 无值，代进去之后必须与 `prKey()` 的结果不同。 */
    const pushKey = resolveLockKey(template, {
      CNB_PULL_REQUEST_IID: undefined,
    });
    expect(pushKey).not.toBe(prKey("1982"));
    /* ⑤ 未替换的原文不许留下裸 `$`（平台不认的写法会**原样**进 key，看起来像
     * 「生效了」而实际是所有人共用一把名字里带 `$` 的锁）。 */
    expect(template).not.toMatch(/\$[^{A-Za-z0-9_]/);
  });

  /* ── 锁按**触发类**分开（ISSUE ＃2114 第二条死因）─────────────────────── 上一条判「PR 之间不许互掐」（＃1981：PR ＃1980 掐了 ＃1982）；这一族判另一半：
   * `CNB_PULL_REQUEST_IID` 在非 PR 事件上无值 ⇒ 所有非 PR 落回同一把 `pr-`，而非 PR 流水线从一条长到九条（合并复核 + 每日三触发口 + 单跑六条），前提写在注释里被推翻。
   * 现场：`cnb-5j9-1k5bc4p4u` 的每日单元测试差 3 秒被 push 掐掉；`cnb-lm1-1k5h1otqt` 的按需复验 244.06s 被无关 push 掐掉（差 0.2 秒）。 */
  it("非 PR 的每条流水线各有其类锁，且一把锁只挡「同一件事被重复排队」", () => {
    const text = readRegisteredConfig();
    expect(lockClassViolations(text), text).toEqual([]);
    /* 现推的基准，不写死条数（同 `runner 是锚点展开后…` 那一条的口径）：
     * 九条非 PR + 一条 PR。少解析出一条就是判据在空转，所以按 `stages:` 那一层对齐。 */
    const rows = pipelineLockAssignments(text);
    const stageLines = (text.match(/^ {6}stages:/gm) ?? []).length;
    expect(
      rows.length,
      `解析出的流水线数（${rows.length}）与带 stages: 的项（${stageLines}）对不上 —— 有一条被漏掉，它就没人判`,
    ).toBe(stageLines);
    /* PR = 一条主列（质量门禁）+ 平台池那条镜像出口流水线。
     * push 主列已撤，push 事件下只剩那条镜像出口，所以这一行从「1 + 出口」改成「出口」。 */
    const prMirrorAlive = text.includes("- name: GitHub 镜像同步（平台池）") ? 1 : 0;
    const pushMirrorAlive = text.includes("- name: GitHub master 镜像（平台池）") ? 1 : 0;
    expect(rows.filter((r) => r.event === "pull_request").length).toBe(1 + prMirrorAlive);
    expect(rows.filter((r) => r.event === "push").length).toBe(pushMirrorAlive);
    expect(rows.filter((r) => r.event !== "pull_request").length).toBeGreaterThanOrEqual(8);
    /* 三条每日触发口仍然同一把（那份互斥是刻意保留的，不是被这次改动顺手拆掉的）。
     * 这里**不钉事件名清单** —— 「有没有定时口」由「定时档不在本机、在 GA」那条管，
     * 这里只管锁。＃3504 起清单是内联的（stagesRef = inline:<流水线名>，两条必然不同名），
     * 「同一件事」按**实际格名签名**比 —— 与 lockClassViolations 的 R3 同一条口径。 */
    const workSignature = (r: { name: string }): string =>
      `names:${pipelineStageNames(text, r.name).join("|")}`;
    const daily = rows.filter((r) => r.lockRef === "lock_daily");
    expect(daily.length).toBe(2);
    expect(new Set(daily.map(workSignature)).size).toBe(1);
    expect(daily.every((r) => r.event !== "pull_request")).toBe(true);
    /* 单跑：同一档的 web 与 api 各引用同一把、且跑的是同一格派发。 */
    /* SAFETY: 类型断言已复核 */
    for (const suffix of ["build", "e2e", "unit"] as const) {
      const same = rows.filter((r) => r.lockRef === `lock_oneshot_${suffix}`);
      expect(same.length, `单跑 ${suffix} 那两条应有一把共用的类锁`).toBe(2);
      expect(new Set(same.map(workSignature)).size).toBe(1);
    }
  });
});
