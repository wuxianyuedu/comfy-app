/**
 * 配对注册表的单元面 + GA workflow 的**结构真解析**（ISSUE #3504）。
 *
 * `scripts/ci/ci-ga-trigger-map.mjs` 是「CNB 触发口 ⇄ GA workflow」的唯一登记处：
 * 「哪条口派发到哪个文件」是决定不是推导，所以它存在表里。这份判据答三件事：
 *
 *  1. **表完整性** —— 每行的两个事件键 / 两条流水线名 / workflow 文件 / 并发组
 *     两两自洽，workflow 文件真的在盘上；
 *  2. **三态行为** —— `findTriggerTarget` / `dailyGateExecutor` / `dispatchStageName`
 *     的命中、未命中（回 undefined）与缺登记（当场抛）各有一条；
 *  3. **workflow 结构真解析** —— 旧自托管档的 actionlint 位随 #3504 退役，这里按行
 *     解析每个 workflow 的 `on:` / `concurrency:` / `jobs:` 顶层块接住同一层
 *     （语义校验仍归 GA runner 自身）。
 *
 * 派发 stage 的脚本逐字等式（`node scripts/ci/ci-ga-dispatch.mjs --preset …`）与按钮
 * 绑定由 `tests/no-platform-ci-config.test.ts` 的触发口对账钉着 —— 这里**不重复**，
 * 这里只答「注册表 ↔ 磁盘上的 workflow 文件」这半边闭环。
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { DEPENDENCY_FACE_FILES } from "../scripts/lib/dependency-face.mjs";

import {
  DAILY_GATE_EXECUTORS,
  GA_TRIGGER_TARGETS,
  dailyGateExecutor,
  dispatchStageName,
  findTriggerTarget,
} from "../scripts/ci/ci-ga-trigger-map.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const CNB = read(".cnb.yml");

/** 取 step 块内 `CNB_PULL_REQUEST_MERGE_SHA` 的赋值行，并断言「先按事件分形态」这一公共前提。 */
const mergeShaAssignmentLine = (block: string, label: string) => {
  const line = block.split("\n").find((l) => l.trim().startsWith("CNB_PULL_REQUEST_MERGE_SHA:"));
  expect(line, `${label}：赋值行不在场`).toBeTruthy();
  expect(line, `${label} 没先按事件分形态`).toContain("github.event_name == 'repository_dispatch'");
  return line!;
};

/** 顶层键块：从 `^key:$` 到下一个**非注释**的顶格行（或 EOF）。 */
const topLevelBlock = (text: string, key: string): string | null => {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l === `${key}:`);
  if (start === -1) {
    return null;
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (/^\S/.test(line) && !line.startsWith("#")) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
};

describe("配对注册表：一行 = 一个触发档的两个口 + 一个 GA 目标（#3504）", () => {
  it("每行自洽：事件键成对、流水线名成对、并发组非空", () => {
    expect(GA_TRIGGER_TARGETS.length, "注册表一行都没有 —— 判据空转").toBeGreaterThan(0);
    /** @type {Set<string>} */
    const presets = new Set();
    /** @type {Set<string>} */
    const workflows = new Set();
    /** @type {Set<string>} */
    const groups = new Set();
    /** @type {Set<string>} */
    const stages = new Set();
    for (const t of GA_TRIGGER_TARGETS) {
      /* 事件键：`web_trigger_<x>` / `api_trigger_<x>` 共享同一个后缀，且后缀非空。 */
      expect(t.eventApi, `${t.preset}：api 事件键形如 api_trigger_*`).toMatch(/^api_trigger_.+$/);
      const suffix = t.eventApi.slice("api_trigger_".length);
      expect(t.eventWeb, `${t.preset}：两个事件键共享后缀`).toBe(`web_trigger_${suffix}`);
      /* 流水线名：同一档名 + 各自的触发方式后缀（.cnb.yml 的顶层键名，逐字）。 */
      expect(t.pipelineWeb, `${t.preset}：web 流水线名以（手动触发）收尾`).toMatch(/（手动触发）$/);
      expect(t.pipelineApi, `${t.preset}：api 流水线名以（API 触发）收尾`).toMatch(/（API 触发）$/);
      expect(
        t.pipelineWeb.replace(/（手动触发）$/, ""),
        `${t.preset}：两条流水线名共享同一个档名`,
      ).toBe(t.pipelineApi.replace(/（API 触发）$/, ""));
      /* 派发目标：仓内相对文件名（不带路径分隔符），且真的在盘上。 */
      expect(t.workflow, `${t.preset}：workflow 是 .yml 文件名`).toMatch(/^[A-Za-z0-9_.-]+\.yml$/);
      expect(read(`.github/workflows/${t.workflow}`), `${t.workflow} 是空文件`).not.toBe("");
      /* 并发组非空（两个档共用一组会互掐对方的跑）。 */
      expect(t.concurrencyGroup, `${t.preset}：并发组非空`).not.toBe("");
      presets.add(t.preset);
      workflows.add(t.workflow);
      groups.add(t.concurrencyGroup);
      stages.add(dispatchStageName(t));
    }
    for (const [label, set] of [
      ["preset", presets],
      ["workflow 文件", workflows],
      ["并发组", groups],
      ["派发格名", stages],
    ] as const) {
      expect(set.size, `${label} 有重复 —— 两行登记成了同一件事`).toBe(GA_TRIGGER_TARGETS.length);
    }
  });

  it("派发格名一律 `GA 派发·<档>`；认不得的 preset 当场抛", () => {
    for (const t of GA_TRIGGER_TARGETS) {
      expect(dispatchStageName(t), `${t.preset}：格名前缀`).toMatch(/^GA 派发·\S+$/);
    }
    const unknown = {
      preset: "不存在的档",
      eventWeb: "web_trigger_none",
      eventApi: "api_trigger_none",
      pipelineWeb: "没有这一档（手动触发）",
      pipelineApi: "没有这一档（API 触发）",
      workflow: "none.yml",
      concurrencyGroup: "none",
    };
    expect(() => dispatchStageName(unknown)).toThrow(/preset 缺格名映射/);
  });

  it("findTriggerTarget：命中回那一行、未命中回 undefined、可注入替身", () => {
    const daily = GA_TRIGGER_TARGETS.find((t) => t.preset === "daily");
    expect(daily).toBeDefined();
    expect(findTriggerTarget("daily")).toBe(daily);
    expect(findTriggerTarget("没有这个档")).toBeUndefined();
    const standIn = [
      {
        preset: "x",
        eventWeb: "web_trigger_x",
        eventApi: "api_trigger_x",
        pipelineWeb: "X 档（手动触发）",
        pipelineApi: "X 档（API 触发）",
        workflow: "x.yml",
        concurrencyGroup: "x",
      },
    ];
    expect(findTriggerTarget("x", standIn)?.workflow).toBe("x.yml");
  });

  it("dailyGateExecutor：命中回登记值、缺登记当场抛（不静默放行）", () => {
    for (const [gate, step] of Object.entries(DAILY_GATE_EXECUTORS)) {
      expect(dailyGateExecutor(gate), `${gate}：命中应回登记值`).toBe(step);
    }
    expect(() => dailyGateExecutor("没有这一格")).toThrow(/每日格缺 GA 执行者登记/);
    expect(dailyGateExecutor("y", { y: "step-y" })).toBe("step-y");
  });
});

describe("GA workflow 结构真解析（接住退役的 actionlint 位，#3504）", () => {
  it("每个 workflow 的 `on:` 都有 `workflow_dispatch` + `head_sha` 输入（触发口的唯一入口）", () => {
    for (const t of GA_TRIGGER_TARGETS) {
      const on = topLevelBlock(read(`.github/workflows/${t.workflow}`), "on");
      expect(on, `${t.workflow} 没有 \`on:\` 顶层块`).toBeTruthy();
      const body = on ?? "";
      expect(body, `${t.workflow}：派发入口在场（触发口的唯一入口）`).toMatch(
        /^ {2}workflow_dispatch:$/m,
      );
      expect(body, `${t.workflow}：head_sha 输入在场（单跑哪一笔由入参决定）`).toMatch(
        /^ {6}head_sha:$/m,
      );
    }
  });

  /* ISSUE 6189：relay marker 的 `sha=` 是「这条日志属于哪一笔」。`CNB_PULL_REQUEST_MERGE_SHA`
   * 在某些派发形态下取到空串，而按需派发恒带 `inputs.head_sha`（= PR 的预合并 sha）——
   * 末位兜它一格，否则 marker 是空 sha、本地读者一律不认（6091），日志搬来了也读不到。
   * 同样必须先判 `github.event_name`（`repository_dispatch` 上 `inputs` 不存在，6133）。
   * ISSUE 7220：同名键在两个 step 上语义**已分家**——relay 那枚兜 `inputs.head_sha`
   * 只是**日志身份**（6189 原意，只进 marker 不进判决面）；结论回调那枚**不许兜**
   * （按需档绿经兜底绑到源分支头 sha 的 commit-status，`belongsToOtherRun` 第二层
   * 比本跑分支头认不下是别人 ⇒ 假绿直接翻掉承重红，PR 7205 现场）。守卫按格分形态。 */
  it("pr-gate.yml：relay 的身份 sha 末位兜 `inputs.head_sha`（先按事件分形态）", () => {
    const text = read(".github/workflows/pr-gate.yml");
    /** 按 step 切块（`      - name:` 起一行一块，块内含 env 赋值与旗标键）。 */
    const steps = text.split(/^ {6}- name: /m).slice(1);
    expect(steps.length, "pr-gate.yml 连 step 都切不出来，守卫失明").toBeGreaterThan(1);
    /** 找出含指定 env 键赋值行的 step 块（行首以 `键:` 开头，注释行以 # 开头不算）。 */
    const stepWith = (key: string) =>
      steps.filter((s) => s.split("\n").some((l) => l.trim().startsWith(`${key}:`)));
    // relay 格（带 GA_LOG_ON_DEMAND 旗标那枚）：身份兜底保留（6189 原意，只进 marker）。
    const relaySteps = stepWith("GA_LOG_ON_DEMAND");
    expect(relaySteps.length, "relay 格找不到（GA_LOG_ON_DEMAND 旗标不在场）").toBe(1);
    const relayLine = mergeShaAssignmentLine(relaySteps[0]!, "relay 格 CNB_PULL_REQUEST_MERGE_SHA");
    expect(relayLine, "relay 格没有兜 inputs.head_sha").toContain("inputs.head_sha");
    // GA_LOG_MERGE_SHA：relay 脚本自己读的同源身份键，与 relay 格逐字同形态。
    const logHits = text
      .split("\n")
      .filter((l) => l.trim().startsWith("GA_LOG_MERGE_SHA:"))
      .map((l) => l.trim());
    expect(logHits.length, "GA_LOG_MERGE_SHA 不在场").toBe(1);
    for (const value of logHits) {
      expect(value, "GA_LOG_MERGE_SHA 没先按事件分形态").toContain(
        "github.event_name == 'repository_dispatch'",
      );
      expect(value, "GA_LOG_MERGE_SHA 没有兜 inputs.head_sha").toContain("inputs.head_sha");
    }
  });

  /* 按需档（`workflow_dispatch`）没有 client_payload ⇒ `CNB_COMMIT` 此前恒空串 ⇒
   * `syntheticMergeRange()` 命中「没有 CNB_COMMIT ⇒ 没有可用的判决面」⇒ 这一条记「没判」⇒
   * `ci-heavy-gates` 按「没判 1 条」退 1 ⇒ 整格 failure（搬日志那一跑恒红，评论把
   * 「按需跑的形态缺口」念成「GA 判红」）。
   * 取值形状与顶层 `CNB_PULL_REQUEST_TARGET_SHA` **逐字同形**（`payload || inputs`）：自动档
   * 读 payload 那一侧、按需档读 `github.event.inputs` 那一侧 —— 顶层那枚一直在这么写、
   * 自动档也一直在这么跑，所以这里不另造第二种形态（`inputs` 上下文只在
   * `workflow_dispatch` 上存在，`github.event.inputs` 才是两种事件都求值得出的键）。 */
  it("pr-gate.yml：重档那一格的 CNB_COMMIT 按需档也有取值（与 CNB_PULL_REQUEST_TARGET_SHA 同形），不再恒空", () => {
    const text = read(".github/workflows/pr-gate.yml");
    const lines = text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("CNB_COMMIT:"));
    expect(lines.length, "CNB_COMMIT 赋值行不在场").toBe(1);
    const line = lines[0] ?? "";
    expect(line, "CNB_COMMIT 没有读 payload 的 cnb_commit（自动档的来源）").toContain(
      "client_payload.cnb_commit",
    );
    expect(
      line,
      "CNB_COMMIT 没有按需档的取值（github.event.inputs.head_sha）⇒ 按需跑这一条判据恒记「没判」⇒ 整格红",
    ).toContain("github.event.inputs.head_sha");
    /* 基线（目标分支 sha）那一枚同一形态：按需档要 `inputs.base_sha`。 */
    expect(text, "顶层 CNB_PULL_REQUEST_TARGET_SHA 没有按需档的取值").toContain(
      "CNB_PULL_REQUEST_TARGET_SHA: ${{ github.event.client_payload.base_sha || github.event.inputs.base_sha",
    );
    /* 两枚的形态必须一致：只改一枚（按需档能取值、另一枚不能）就是只修一半。 */
    const targetLines = text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("CNB_PULL_REQUEST_TARGET_SHA:"));
    expect(targetLines.length, "顶层 CNB_PULL_REQUEST_TARGET_SHA 不在场").toBe(1);
    for (const l of [line, targetLines[0] ?? ""]) {
      expect(l, "没有 `client_payload` 那一侧").toContain("github.event.client_payload.");
      expect(l, "没有 `github.event.inputs` 那一侧（按需档）").toContain("github.event.inputs.");
    }
  });

  /* 自动档 relay 的第二个身份（marker 的 `head_sha=`）必须取 `client_payload.cnb_commit`
   * —— 那是源分支头（与 CNB `pull_request` build 那一行的 `sha` 逐字同一枚，也就是本地
   * 认领口径）。payload 的 `head_sha` 是平台合成的 merge 提交（镜像工作区 HEAD），本地
   * 永远不会拿它当目标 sha ⇒ 写进 marker 也认领不上，`sha-mismatch` 与随之而来的按需
   * 重跑照旧。这一格把「取的是哪一枚」钉住：写回 `head_sha` 当场红。 */
  it("pr-gate.yml：relay 的第二身份 `GA_RELAY_HEAD_SHA` 取 `client_payload.cnb_commit`（不是合成 merge 的 `head_sha`）", () => {
    const text = read(".github/workflows/pr-gate.yml");
    const hits = text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("GA_RELAY_HEAD_SHA:"));
    expect(hits.length, "GA_RELAY_HEAD_SHA 不在场 —— marker 的第二身份没人写").toBe(1);
    const line = hits[0] ?? "";
    expect(line, "第二身份没先按事件分形态（repository_dispatch 上 inputs 不存在）").toContain(
      "github.event_name == 'repository_dispatch'",
    );
    expect(line, "第二身份取的是源分支头 `cnb_commit`").toContain(
      "github.event.client_payload.cnb_commit",
    );
    expect(
      line,
      "第二身份不许取 payload 的 `head_sha` —— 那是平台合成 merge，本地认领口径里没有它",
    ).not.toContain("client_payload.head_sha");
  });

  it("每日档与桌包档带定时（北京时间 01:37 / 03:37），cron 逐字", () => {
    /** 定时 cron 的登记（档位 → cron 字面值）。 */
    const crons: Record<string, string> = { daily: "37 17 * * *", package: "37 19 * * *" };
    const scheduled = GA_TRIGGER_TARGETS.filter((t) => crons[t.preset] !== undefined);
    expect(scheduled.length, "定时档一个都没登记 —— 判据空转").toBeGreaterThan(0);
    for (const t of scheduled) {
      const body = topLevelBlock(read(`.github/workflows/${t.workflow}`), "on") ?? "";
      const cron = crons[t.preset] ?? "";
      expect(body, `${t.workflow}：定时入口在场`).toMatch(/^ {2}schedule:$/m);
      expect(body, `${t.workflow}：cron 逐字（北京时间 ${cron}）`).toMatch(
        new RegExp(`cron: "${cron.replaceAll("*", String.raw`\*`)}"`),
      );
    }
  });

  it("桌包档带 push 触发：master + 壳 / 依赖 / 构建配置路径 —— 相关内容合入即构建，不等每日定时档", () => {
    const on = topLevelBlock(read(".github/workflows/package-desktop.yml"), "on") ?? "";
    expect(on, "push 触发不在场 —— 壳相关内容合入 master 后仍要等每日定时档才出新壳").toMatch(
      /^ {2}push:$/m,
    );
    expect(on, "push 没限 master —— 非 master 分支的推送也会付一次 Windows 全量构建").toMatch(
      /^ {4}branches: \[master\]$/m,
    );
    expect(on, "paths 名单不在场 —— 没有它每次合并都要付一次 Windows 全量构建").toMatch(
      /^ {4}paths:$/m,
    );
    /* paths 逐条点名：改了「壳、依赖、构建配置或装配链」的输入必须在触发面里，漏一条 =
     * 「改了它却不开桌包构建」，壳与内嵌载荷可能带旧内容出厂。刻意不收 `src/**`：
     * 嵌入包里的前端由每日定时档兜底，别让每次前端合并都付一次全量构建；依赖面那四件
     * （声明三件 + 构建配置 `next.config.js`）同理会影响 standalone 载荷，由本档当次刷新。 */
    /* 依赖那一类**从唯一出处派生**（`scripts/lib/dependency-face.mjs` 的整面四件），
     * 不在这里手抄文件名：清单加第五件时这里跟着长，YAML 的 `paths` 漏了就当场红。
     * YAML 抄不了 import 值，所以派生的是**断言**那一侧。 */
    const expectedPaths = [
      ".github/workflows/package-desktop.yml",
      ...DEPENDENCY_FACE_FILES,
      "src-tauri/**",
      "public/splash.html",
      "scripts/build-desktop.mjs",
      "scripts/sidecar-name.mjs",
      "scripts/standalone-private-inputs.mjs",
      "scripts/launcher-core/splash-assets.mjs",
      "scripts/build/**",
      "scripts/gates/check-standalone-contents.cjs",
      "scripts/gates/check-bundle-budget.cjs",
      "scripts/devtools/smoke-executor-host-standalone.mjs",
    ];
    for (const p of expectedPaths) {
      expect(on, `paths 缺 \`${p}\` —— 改了它却不开桌包构建，壳可能带旧内容出厂`).toMatch(
        new RegExp(`^ {6}- ${p.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}$`, "m"),
      );
    }
    /* 反面：`src/**` 不许进触发面（每次前端合并都付一次 Windows 全量构建）——
     * 前端与依赖两类怎么取舍写在本文件头与规范 §7.7。 */
    expect(on, "paths 不该收 `src/**` —— 前端改动由每日定时档兜底").not.toMatch(
      /^ {6}- src\/\*\*$/m,
    );
  });

  it("单跑档不许带定时（「单跑」名不副实的那一形态在这里当场红）", () => {
    const oneshots = GA_TRIGGER_TARGETS.filter(
      (t) => t.preset !== "daily" && t.preset !== "package",
    );
    expect(oneshots.length, "单跑档一个都没有 —— 判据空转").toBeGreaterThan(0);
    for (const t of oneshots) {
      const body = topLevelBlock(read(`.github/workflows/${t.workflow}`), "on") ?? "";
      expect(body, `${t.workflow}：单跑档不许带 schedule`).not.toMatch(/^ {2}schedule:$/m);
    }
  });

  it("并发组与注册表逐字相等，且 `cancel-in-progress: true`（连点两次只留最新）", () => {
    for (const t of GA_TRIGGER_TARGETS) {
      const concurrency = topLevelBlock(read(`.github/workflows/${t.workflow}`), "concurrency");
      expect(concurrency, `${t.workflow} 没有 \`concurrency:\` 顶层块`).toBeTruthy();
      expect(
        concurrency,
        `${t.workflow}：并发组应与注册表的 \`concurrencyGroup\` 逐字相等`,
      ).toMatch(
        new RegExp(
          `^ {2}group: ${t.concurrencyGroup.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}$`,
          "m",
        ),
      );
      expect(
        concurrency,
        `${t.workflow}：没有 cancel-in-progress ⇒ 连点两次是排队而不是掐旧跑`,
      ).toMatch(/^ {2}cancel-in-progress: true$/m);
    }
  });

  it("`jobs:` 至少一个 job，每个 job 有 `runs-on`，每个 step 有非空名字", () => {
    for (const t of GA_TRIGGER_TARGETS) {
      const jobs = topLevelBlock(read(`.github/workflows/${t.workflow}`), "jobs");
      expect(jobs, `${t.workflow} 没有 \`jobs:\` 顶层块`).toBeTruthy();
      const jobNames = [...String(jobs).matchAll(/^ {2}(?<job>[A-Za-z0-9_-]+):$/gm)].map(
        (m) => m.groups?.["job"] ?? "",
      );
      expect(jobNames.length, `${t.workflow}：一个 job 都没有`).toBeGreaterThan(0);
      /* 每个 job 的块：从它的键行到下一个 2 空格键行。 */
      const lines = String(jobs).split("\n");
      for (const job of jobNames) {
        const start = lines.findIndex((l) => l === `  ${job}:`);
        let end = lines.length;
        for (let i = start + 1; i < lines.length; i += 1) {
          if (/^ {2}\S/.test(lines[i] ?? "")) {
            end = i;
            break;
          }
        }
        const block = lines.slice(start, end).join("\n");
        expect(block, `${t.workflow} 的 job \`${job}\` 缺 runs-on`).toMatch(/^ {4}runs-on: /m);
        const stepHeads = [...block.matchAll(/^ {6}- name: (?<name>.*)$/gm)].map((m) =>
          (m.groups?.["name"] ?? "").trim(),
        );
        expect(
          stepHeads.length,
          `${t.workflow} 的 job \`${job}\` 一个 step 都没有`,
        ).toBeGreaterThan(0);
        for (const name of stepHeads) {
          expect(name, `${t.workflow} 的 job \`${job}\` 有无名 step`).not.toBe("");
        }
      }
    }
  });
});

describe("与 .cnb.yml 的闭环：触发口双向登记（#3504）", () => {
  /* 两类「在 .cnb.yml 里有触发口、但刻意不进 GA_TRIGGER_TARGETS 注册表」的流水线：
   *   · `api_trigger_ga_verdict` —— 回读 / 判定面，不派发构建（no-platform-ci-config
   *     的回读段钉着）；
   *   · `api_trigger_ga_logs` —— ISSUE #3667 的按需日志搬运，发的是 `workflow_dispatch`
   *     带 `relay_scope=all`，**不是**「跑哪套固定判据」的 preset（没有 web 按钮、没有
   *     head_sha 判据面、也不等 sha 在镜像仓可见）。它由下面那条用例单独钉住脚本接线。
   * 这里是这两类的唯一豁免登记处 —— 多一口就当场红，不许悄悄绕过双向登记。 */
  const NON_DISPATCH_LANES = ["api_trigger_ga_logs", "api_trigger_ga_verdict"];

  it("ISSUE #3667：按需日志口跑的是专用脚本，不是任一 preset（豁免登记有对象）", () => {
    const block = /^[ ]{2}api_trigger_ga_logs:[\s\S]*?(?=^[ ]{2}\S|^\S)/m.exec(CNB);
    expect(block?.[0], ".cnb.yml 里解析不出 api_trigger_ga_logs 那一段").toBeTruthy();
    expect(block?.[0]).toContain("node scripts/ci/ci-ga-logs-on-demand.mjs");
    /* 刻意不带 --preset：这一口搬的是「已跑完的 run 的日志」，不是「跑哪套判据」。 */
    expect(block?.[0]).not.toContain("--preset");
    /* GA 侧 relay 认这个 scope，按需档才真的会把判绿 job 也搬进 CNB。 */
    const relay = readFileSync(path.join(ROOT, "scripts/ci/ci-ga-logs-relay.mjs"), "utf8");
    expect(relay).toContain("relayScopeFromEnv");
    expect(relay).toContain("RELAY_SCOPE.ALL");
    const onDemand = readFileSync(path.join(ROOT, "scripts/ci/ci-ga-logs-on-demand.mjs"), "utf8");
    expect(onDemand).toContain('ON_DEMAND_SCOPE = "all"');
    expect(onDemand).toContain("dispatchRequest");
  });

  it("注册表的每个事件键都在 .cnb.yml 里有一条同名的顶层流水线", () => {
    for (const t of GA_TRIGGER_TARGETS) {
      for (const lane of [t.eventWeb, t.eventApi]) {
        expect(
          CNB,
          `注册表登记了 \`${lane}\`，而 .cnb.yml 里没有这条顶层流水线 —— 「派发目标在、没人触发」`,
        ).toMatch(new RegExp(`^  ${lane}:\\s*$`, "m"));
      }
    }
  });

  it("反向：.cnb.yml 里没有漏登记的 `*_trigger_*` 流水线（「按钮还在、派发目标没了」）", () => {
    const registered = new Set([
      ...GA_TRIGGER_TARGETS.flatMap((t) => [t.eventWeb, t.eventApi]),
      ...NON_DISPATCH_LANES,
    ]);
    const lanes = [...CNB.matchAll(/^ {2}(?<lane>[A-Za-z0-9_]*trigger[A-Za-z0-9_]*):\s*$/gm)].map(
      (m) => m.groups?.["lane"] ?? "",
    );
    const unregistered = lanes.filter((lane) => !registered.has(lane));
    expect(
      unregistered,
      "这些 `*_trigger_*` 流水线没登记进 ci-ga-trigger-map 的注册表 —— 加触发口必须同批加一行",
    ).toEqual([]);
    expect(lanes.length, "一条触发口都没有 —— 判据空转").toBeGreaterThan(0);
  });
});

/* ── runner 镜像一律显式钉版（ISSUE #4297）─────────────────────────────────
 * `ubuntu-latest` 随平台排期在 24.04 / 26.04 之间漂移，同一份代码两次跑可能落在
 * 不同镜像上；显式钉版后「换镜像」变成单独一次可审计的决定。这里动态枚举目录下
 * 全部 workflow（含注册表外的 pr-gate / master-gate / code-scanning-triage），
 * 新增 workflow 自动纳入，不靠手工维护清单。 */
describe("GA workflow 的 runner 一律显式钉版、不跟浮动标签（#4297）", () => {
  const workflowsDir = path.join(ROOT, ".github/workflows");
  const allWorkflows = readdirSync(workflowsDir)
    .filter((f) => f.endsWith(".yml"))
    .sort();

  it("至少扫到一份 workflow —— 判据空转防线", () => {
    expect(allWorkflows.length, ".github/workflows 下一份 .yml 都没有 —— 判据空转").toBeGreaterThan(
      0,
    );
  });

  it("每个 workflow 的每个 runs-on 都是显式钉版：ubuntu-N.N / windows-NNNN，不出现 *-latest", () => {
    const offenders: Array<string> = [];
    for (const file of allWorkflows) {
      const text = read(`.github/workflows/${file}`);
      for (const m of text.matchAll(/^ {4}runs-on:\s*(?<label>\S+)\s*$/gm)) {
        const label = m.groups?.["label"] ?? "";
        if (!/^(?:ubuntu-\d+\.\d+|windows-\d{4})$/.test(label)) {
          offenders.push(`${file}: ${label}`);
        }
      }
    }
    expect(
      offenders,
      "这些 runner 不是显式钉版（期望 ubuntu-N.N / windows-NNNN）—— 浮动标签让镜像由平台排期决定，换镜像应是单独一次决定",
    ).toEqual([]);
  });
});
