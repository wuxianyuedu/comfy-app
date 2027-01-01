import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { DAILY_GATE_EXECUTORS } from "../scripts/ci/ci-ga-trigger-map.mjs";
import {
  DAILY_YML,
  ROOT,
  gaDailyJobSteps,
  gaStepBlock,
  nextAnchorAt,
  readFileAt,
  readRegisteredConfig,
  registeredDisabledGates,
  registeredGateOrder,
  stepNames,
} from "./helpers/no-platform-ci-fixtures";
import { describe, expect, it } from "vitest";

describe("平台侧流水线配置：形态必须是「自托管 + 已登记」（§13.5.3 / §13.5.4） · 第 2 部分", () => {
  it("GA 判决回读由 CNB 单流水线直接轮询 GA run 结论，中间回调与二次回读链条已撤", () => {
    const text = readRegisteredConfig();
    expect(text, "残留 api_trigger_ga_verdict 回调流水线").not.toContain("api_trigger_ga_verdict:");
    expect(text, "残留 GA 判决回调流水线").not.toContain("name: GA 判决回调");
    expect(text, "残留站内 commit-status 回读").not.toContain("ci-ga-verdict-");
    const gatesAt = text.indexOf(".gates: &gates");
    const gatesChunk = text.slice(gatesAt, nextAnchorAt(text, gatesAt));
    expect(gatesChunk, "主列没有直接轮询 GA run 的格").toContain(
      "node scripts/ci/ci-github-verdict-read.mjs",
    );
    expect(gatesChunk, "主列没有先做镜像同步").toContain(
      "node scripts/ci/ci-github-mirror-push.mjs",
    );
    const prPipelines = (text.match(/^ {4}- name: /gm) ?? []).length;
    expect(prPipelines, "PR 下应只剩一条质量门禁流水线").toBeGreaterThan(0);
    expect(text, "质量门禁丢了镜像令牌 imports").toContain(
      "- name: 质量门禁\n      imports:\n        - https://cnb.cool/moon-read/GITHUB_MIRROR_TOKEN/-/blob/main/envs.yml",
    );
  });

  it("GA 判红日志正文搬到 CNB：relay step 在收尾 job，且不碰承重主列（ISSUE ＃3437）", () => {
    /* 结论回调（`ci-ga-verdict-callback.mjs`）已经把 GA 的 verdict 送回 CNB；
     * ＃3437 补的是**日志正文**这一半：GA 侧把失败 job 日志脱敏 + gzip + base64
     * 写成 CNB 附件 + 一条带 marker 的 PR 评论，本地 `pnpm ship --gh-logs`
     * 优先从 CNB 站内读，判红时不必再出站 github.com。
     * 这几条钉住「接线在场 + 不承重」：少一条就会退回旧链路而没人发现。 */
    const workflow = readFileSync(path.join(ROOT, ".github/workflows/pr-gate.yml"), "utf8");
    expect(workflow).toContain("actions: read");
    expect(workflow).toContain("ci-ga-logs-relay.mjs");
    expect(workflow).toContain("把 GA 判红日志正文搬到 CNB");
    /* 写评论用已配好的 CNB_ISSUE_TOKEN（repo-notes:rw）；ISSUE ＃3454 起另配一枚
     * CNB_PULL_REQUEST_TOKEN（repo-pr:rw）只写 PR 描述，旧令牌不扩权。
     * 内置 github.token 读本 run 的 job logs。 */
    expect(workflow).toContain("secrets.CNB_ISSUE_TOKEN");
    expect(workflow).toMatch(/GITHUB_TOKEN:\s*\$\{\{ github\.token \}\}/u);
    /* step 级 continue-on-error 已摘（ISSUE ＃3710）：前提不成立的失败（0s 退出）
     * 此前被这枚旗标盖成绿色 ✓，与「跑过但没日志」在 run 列表里不可区分。
     * job 级仍在：relay 失败绝不改本 run 的 conclusion，判决链 /
     * commit-statuses / 流水线 name 一个字都不许动。 */
    const relayStep = workflow.slice(
      workflow.indexOf("把 GA 判红日志正文搬到 CNB"),
      workflow.indexOf("run: node scripts/ci/ci-ga-logs-relay.mjs"),
    );
    expect(relayStep).not.toContain("continue-on-error: true");
    expect(relayStep).toContain("if: always()");
    const jobBlock = workflow.slice(workflow.indexOf("pr-failure-comment:"));
    expect(jobBlock).toContain("continue-on-error: true");
    /* 流水线 name 在 `.cnb.yml`（commit-status context 含它），本格一个字不动。 */
    expect(readRegisteredConfig()).toContain("name: 质量门禁");
    /* 本地读者在场：ship 侧从 CNB 站内读回的模块。 */
    expect(readFileSync(path.join(ROOT, "scripts/ship/ship-gh-logs.mjs"), "utf8")).toContain(
      "ship-ga-logs-cnb.mjs",
    );
  });

  it("GA 判红评论并列念送达/判决：relay step 带 GA_JOB_RESULTS，承重一字不动（ISSUE ＃3452）", () => {
    /* commit-status 那条 `error [2.2s]` 是 GA 判决结论的镜像，不是回调腿挂了；
     * 平台这格 description 没有写入口（Swagger 三条 commit-status 路径全是 get），
     * 承重退码更不许动，于是把解释念进 ＃3437 那条本来就会发的 PR 评论。
     * 这几条钉住「env 接线在场 + 复用同一份结论折叠 + 不碰承重」。 */
    const workflow = readFileSync(path.join(ROOT, ".github/workflows/pr-gate.yml"), "utf8");
    const relay = readFileSync(path.join(ROOT, "scripts/ci/ci-ga-logs-relay.mjs"), "utf8");
    const comment = readFileSync(path.join(ROOT, "scripts/ci/ci-ga-logs-comment.mjs"), "utf8");
    /* relay step 带 GA_JOB_RESULTS（与结论回调那一跳同源），评论才念得出本次 verdict。 */
    const relayBlock = workflow.slice(workflow.indexOf("把 GA 判红日志正文搬到 CNB"));
    expect(relayBlock).toContain("GA_JOB_RESULTS: ${{ join(needs.*.result, ',') }}");
    /* 复用优先：结论折叠 import callback 已导出的纯函数，不另抄词表（§12.18）。
     * 渲染族已拆到 `ci-ga-logs-comment.mjs`（＃6941），所以这几条读 comment。 */
    expect(comment).toContain("conclusionFromJobResults");
    expect(comment).toContain("verdictFromConclusion");
    expect(comment).toContain('from "./ci-ga-verdict-callback.mjs"');
    /* 评论里并列念两件事，且 marker 形状不动（本地读者只认 marker + 附件链）。 */
    expect(comment).toContain("**送达**");
    expect(comment).toContain("**判决**");
    expect(comment).toContain("GA 判决结论的镜像");
    /* 承重一字不动：不写 commit-statuses、不改流水线 name、不改三态退码。 */
    expect(readRegisteredConfig()).toContain("name: 质量门禁");
    expect(relay).toContain("不碰承重");
    expect(comment).toContain("--explain pr:");
    expect(comment).toContain("--rerun-ci");
  });

  it("GA 判红日志挂 PR 本体：另配 CNB_PULL_REQUEST_TOKEN（repo-pr:rw），评论仍是权威读源（ISSUE ＃3454）", () => {
    /* 期望 3 的答案是「另配写描述专用令牌」，不是给 CNB_ISSUE_TOKEN 扩权：
     * `patch-pull` 要 repo-pr:rw、`post-pull-comment` 要 repo-notes:rw，两枚分开。
     * 描述通道是「读改写只替换自己那块」的只写镜像；本地读者只扫评论列表，
     * 不许把描述也并进读源（两处都命中 = 读到哪份全凭列表顺序）。 */
    const workflow = readFileSync(path.join(ROOT, ".github/workflows/pr-gate.yml"), "utf8");
    const relay = readFileSync(path.join(ROOT, "scripts/ci/ci-ga-logs-relay.mjs"), "utf8");
    const reader = readFileSync(path.join(ROOT, "scripts/ship/ship-ga-logs-cnb.mjs"), "utf8");
    /* 接线：新 secret 注入 relay step，脚本认这个 env 名。 */
    expect(workflow).toContain("CNB_PULL_REQUEST_TOKEN: ${{ secrets.CNB_PULL_REQUEST_TOKEN }}");
    expect(relay).toContain("CNB_PULL_REQUEST_TOKEN");
    /* 只写描述：GET 读回 → PATCH 写回，且用另一枚令牌（不拿 CNB_ISSUE_TOKEN 顶）。 */
    expect(relay).toContain("PATCH");
    expect(relay).toContain("mergeRelayDescription");
    expect(relay).toContain("stripRelayDescription");
    /* 评论先发（发布附件）再镜像描述；描述失败不算送达失败。 */
    expect(relay).toContain("mirrorRelayDescription");
    /* 本地读者一行不改：仍只认 `cnb pulls list-comments`，描述不进读源。 */
    expect(reader).toContain("pulls");
    expect(reader).toContain("list-comments");
    expect(reader).not.toContain("get-pull");
    /* 承重一字不动：step 失败可见（＃3710），job 级 continue-on-error 仍在，
     * 流水线 name 与三态退码不变。 */
    const relayStep = workflow.slice(
      workflow.indexOf("把 GA 判红日志正文搬到 CNB"),
      workflow.indexOf("run: node scripts/ci/ci-ga-logs-relay.mjs"),
    );
    expect(relayStep).not.toContain("continue-on-error: true");
    expect(relayStep).toContain("if: always()");
    const jobBlock = workflow.slice(workflow.indexOf("pr-failure-comment:"));
    expect(jobBlock).toContain("continue-on-error: true");
    expect(readRegisteredConfig()).toContain("name: 质量门禁");
    expect(relay).toContain("不碰承重");
  });

  it("ISSUE ＃3667：判绿按需档接线在场，且不碰承重（scope=all / CNB 触发口 / 本地读回）", () => {
    /* 判红 relay 默认只搬失败 job（＃3437）；本单让「有需要时」判绿也能经
     * GA→CNB→本地 取到日志：GA 侧 scope=all 搬全部 job，CNB 侧一条平台池触发口
     * 代发 workflow_dispatch，本地 --gh-logs 按 marker 的 scope 呈现。
     * 这几条钉住「接线在场 + 不承重」：少一条就会静默退回出站链路。 */
    const workflow = readFileSync(path.join(ROOT, ".github/workflows/pr-gate.yml"), "utf8");
    const relay = readFileSync(path.join(ROOT, "scripts/ci/ci-ga-logs-relay.mjs"), "utf8");
    const comment = readFileSync(path.join(ROOT, "scripts/ci/ci-ga-logs-comment.mjs"), "utf8");
    const onDemand = readFileSync(path.join(ROOT, "scripts/ci/ci-ga-logs-on-demand.mjs"), "utf8");
    /* 档位判定是**一处实现**（`relayScopeOf`）：`renderRelayLogs` 已随 `sha:` 形态
     * 搬进 `ship-gh-logs-sha.mjs`，主模块只再导出。所以这里读**呈现实现那一份**，
     * 并顺带钉住「主模块只是转发」—— 把路径钉死在谁写字上，正是 ＃5890 之后这一条
     * 先红的原因。 */
    const readerPath = path.join(ROOT, "scripts/ship/ship-gh-logs-sha.mjs");
    const reader = readFileSync(readerPath, "utf8");
    const forwarder = readFileSync(path.join(ROOT, "scripts/ship/ship-gh-logs.mjs"), "utf8");
    /* GA 侧：workflow_dispatch 多三个按需 input，relay step 读 scope / run_id / PR 号。 */
    expect(workflow).toMatch(/^ {6}pr_number:$/m);
    expect(workflow).toMatch(/^ {6}relay_scope:$/m);
    expect(workflow).toMatch(/^ {6}run_id:$/m);
    /* ISSUE ＃6124 / ＃6133：这两枚过去读 `github.event.inputs.*` —— 那个键只在
     * `workflow_dispatch` 上存在，在 `repository_dispatch` 上求值即被判
     * 「Unrecognized named-value」，整个 workflow 校验不过（= GA 侧 pr-gate 根本不存在，
     * 而 CNB 侧只看自己的流水线，一点红都不会出现）。判据收在 relay step 的 env 里
     * （见本文件末尾那两条断言）：形状**不是**字面「只读 `inputs.*`」，而是「先按事件
     * 分形态、自动档读 payload 那一侧」—— 只写 `inputs.*` 在 ＃6133 的现场同样整份
     * 不合法（`inputs` 上下文在 `repository_dispatch` 上不存在）。 */
    /* PR ＃3998：`github.event.inputs.* || github.event.client_payload.*` 这条形状
     * **在自动档上恒取空串** —— `inputs` 这个键在 repository_dispatch 上也存在
     * （值是空串），而 `||` 只在 null / false 时才短路。所以这里钉的是「先按事件
     * 分形态」：自动档读 payload、按需档读 inputs，两边各自才真是「会空」。 */
    expect(workflow).toContain(
      "github.event_name == 'repository_dispatch' && github.event.client_payload.pr_number || inputs.pr_number",
    );
    /* relay 脚本：默认 failed、只认字面 all、marker 带 scope、判绿全量也走同一载体。
     * 档位判定留主文件，marker / 全量文案随渲染族拆到 comment（＃6941）。 */
    expect(relay).toContain("relayScopeFromEnv");
    expect(relay).toContain("RELAY_SCOPE.ALL");
    expect(comment).toContain("scope=${scope}");
    expect(comment).toContain("全量");
    /* CNB 侧：触发口在册、平台池形态、点的是专用脚本（不是 --preset）、有独占锁。 */
    const cnb = readRegisteredConfig();
    expect(cnb).toContain("api_trigger_ga_logs:");
    expect(cnb).toContain("node scripts/ci/ci-ga-logs-on-demand.mjs");
    expect(cnb).toContain("*lock_ga_logs");
    const lane = /^[ ]{2}api_trigger_ga_logs:[\s\S]*?(?=^[ ]{2}\S|^\S)/m.exec(cnb);
    expect(lane?.[0]).not.toContain("--preset");
    expect(onDemand).toContain("dispatchRequest");
    /* 本地读者：旧评论（无 scope）回落 failed 逐字兼容，全量档不把判绿误报成失败。 */
    expect(reader).toContain('meta?.scope === "all" ? "all" : "failed"');
    expect(reader).toContain("判绿 job 的正常形态");
    /* 「按 PR 号读 relay」那一档（`pr:` 形态的取数口）：它得真的走
     * `resolveRelayLogs`，否则这一档名存实亡。ISSUE ＃6091 起这一段按职责搬到
     * `ship-gh-logs-cnb-first.mjs`（`scripts/**` 的文件长度硬闸 900 行），所以判的是
     * 「搬过去之后仍然走它」而不是「写在哪个文件里」。 */
    const cnbFirst = readFileSync(
      path.join(ROOT, "scripts/ship/ship-gh-logs-cnb-first.mjs"),
      "utf8",
    );
    expect(cnbFirst).toContain("resolveRelayLogs");
    expect(forwarder).toContain("runCnbFirstLogs");
    /* 判定只写一份：主模块从呈现模块拿，按需发起方也 import 同一个函数
     * （硬规则 24 —— 两处各写一遍 `meta.scope === "all"` 就是孪生）。 */
    const onDemandPoll = readFileSync(
      path.join(ROOT, "scripts/ship/ship-ga-logs-on-demand.mjs"),
      "utf8",
    );
    expect(forwarder).toContain("relayScopeOf");
    expect(onDemandPoll).toContain("relayScopeOf");
    expect(onDemandPoll).not.toMatch(/meta\??\.scope === "all"/u);
    /* 承重一字不动：relay step 失败可见（＃3710），job 级 continue-on-error 仍在，
     * 流水线 name 与三态退码不变。 */
    const relayStep = workflow.slice(
      workflow.indexOf("把 GA 判红日志正文搬到 CNB"),
      workflow.indexOf("run: node scripts/ci/ci-ga-logs-relay.mjs"),
    );
    expect(relayStep).not.toContain("continue-on-error: true");
    expect(relayStep).toContain("if: always()");
    const jobBlock = workflow.slice(workflow.indexOf("pr-failure-comment:"));
    expect(jobBlock).toContain("continue-on-error: true");
    expect(cnb).toContain("name: 质量门禁");
    /* ISSUE ＃6124 / ＃6133：relay step 的两枚按需 input。钉的是**排除面 + 接线**，
     * 不钉字面形状 —— ＃6124 把这条钉成了「只读 `inputs.*`」，而那正是 ＃6133 的病灶：
     * `inputs` 上下文在 `repository_dispatch` 上不存在，整份 workflow 校验不过 ⇒
     * GA 侧永远不建 run，CNB 侧一点红都不出现（静默瘫痪）。所以这里判三件：
     *   ① 不许再出现已废弃的 `github.event.inputs`（正则判，注释里提名字不算违反）；
     *   ② 两枚**都按事件分形态**，且短路一侧是 `repository_dispatch`（自动档）；
     *   ③ 按需档仍读 `inputs.*`（`||` 右侧），语义没被吞掉。 */
    const relayInputs = {
      GA_LOG_SCOPE: /^ {10}GA_LOG_SCOPE: .*$/mu.exec(relayStep)?.[0] ?? "",
      GA_LOG_RUN_ID: /^ {10}GA_LOG_RUN_ID: .*$/mu.exec(relayStep)?.[0] ?? "",
    };
    expect(relayStep).not.toMatch(/\$\{\{[^}\n]*github\.event\.inputs/u);
    for (const [name, line] of Object.entries(relayInputs)) {
      expect(line, `${name} 不在 relay step 的 env 里`).not.toBe("");
      /* 自动档短路：`inputs` 上下文在 `repository_dispatch` 上不存在，必须由
       * `github.event_name` 先分流，否则整份 workflow 在唯一的自动触发面上不合法。 */
      expect(line, `${name} 没有先判 github.event_name`).toContain(
        "github.event_name == 'repository_dispatch'",
      );
      /* 按需档的取值口仍是 `inputs.*`（写 `event.inputs` 就是又回到本单的病灶）。 */
      expect(line, `${name} 的按需档没读 inputs.*`).toContain("inputs.");
    }
    expect(relayInputs.GA_LOG_SCOPE).toContain("inputs.relay_scope");
    /* 自动档（repository_dispatch）也走 scope=all：判绿同样发评论，不再只有判红才有。 */
    expect(relayInputs.GA_LOG_SCOPE).toMatch(
      /github\.event_name == 'repository_dispatch' && 'all'/u,
    );
    expect(relayInputs.GA_LOG_RUN_ID).toContain("inputs.run_id");
  });

  it("Python 探测入口被登记在 env 里，且真的在盘上", () => {
    const text = readRegisteredConfig();
    const m = /^\s*COMFYAPP_CI_PYTHON_PROBE:\s*(?<path>\S+)\s*$/m.exec(text);
    const declared = m?.groups?.["path"];
    expect(
      declared,
      "`.cnb.yml` 的 env 里没有 COMFYAPP_CI_PYTHON_PROBE —— 缺 Python 时「跳过的是哪几条」" +
        "又变成只能靠人自己拼（`scripts/lib/python-probe.mjs` 因此没有调用方）",
    ).toBeTruthy();
    if (declared === undefined || declared === "") {
      throw new Error("解析不出探测入口");
    }
    /* 它必须是**盘上真有的**文件：`env` 的值不经过 shell，写错了不会报任何错，
     * 只会在真要用的那一刻答「文件不存在」—— 那时候人正在查「为什么少判了几格」。 */
    expect(
      existsSync(path.join(ROOT, declared)),
      `env 点名的 Python 探测入口不在盘上：${declared}`,
    ).toBe(true);
  });

  it("`E2E 那一格已离开 PR（撤档，不是停用），而它的序约束整套落在 GA 每日档", () => {
    const text = readRegisteredConfig();
    /* 立案（`cnb-ob4-1k5828a36`）：撤掉 PR 上的 `生产构建` 后，`E2E 关键流程` 红在 `Could not find a production build` ⇒ `Timed out waiting 180000ms`。
     * 病根是 `playwright.config.ts` 旧句 `CI || PNPM_START ⇒ pnpm start` 把「是不是 CI」与「工作区有没有产物」绑成一件。
     * 两条出路选了「整格挪到每日档」而非「PR 改跑现场编译档」，理由与实测读数写在 `.cnb.yml` 撤档说明里（dev 档在这台节点上没有读数，历史形态是「冒烟集体超时」）。 */
    const order = registeredGateOrder(text);
    const disabled = registeredDisabledGates(text);
    expect(
      order,
      "`E2E 关键流程` 又回到 `COMFYAPP_CI_GATES` 了 —— 它需要 `next build` 的产物，" +
        "而 PR 那一条上 2026-10-19 起没有构建那一格。要恢复 PR 的端到端，先同批恢复构建",
    ).not.toContain("E2E 关键流程");
    /* 「不在 GATES、也不在 DISABLED」在这里是**允许**的，与 `生产构建` 同一条理由：
     * 撤档不是停用 —— 停用要留原文（下面「停用登记」那两条判它），而这一格的原文与
     * 顺序约束整体搬到了每日档，搬去的落点（GA daily.yml）由本条后半判住。 */
    expect(
      disabled,
      "`E2E 关键流程` 出现在停用清单里 —— 它不是「临时屏蔽、等环境好了加回来」，" +
        "而是**已经在每日档上每天跑着**（GA daily.yml 的 `全量E2E` step）。登进停用清单等于同时说两句假话",
    ).not.toContain("E2E 关键流程");

    /* 顺序约束落到 GA 每日档：浏览器缺件时整档只红在 launch 那一跳，而产物不在时
     * 红在 webServer 的 180s 超时上 —— 两者都指不到真正缺的那一格。 */
    const steps = gaDailyJobSteps();
    const e2eAt = steps.findIndex((n) => n.startsWith("全量E2E"));
    expect(
      e2eAt,
      "GA daily.yml 里没有「全量E2E」step —— 上面那条搬家的断言失去落点",
    ).toBeGreaterThan(-1);
    for (const prerequisite of ["浏览器安装", "生产构建"]) {
      const at = steps.findIndex((n) => n.startsWith(prerequisite));
      const why =
        prerequisite === "生产构建"
          ? "这一格的 webServer 起的是 `pnpm start`，产物来自它"
          : "缺件时整档会以「每条都报同一个 launch 失败」的形态红";
      expect(
        at,
        `GA daily.yml 里没有「${prerequisite}」step —— 「${prerequisite}」必须排在「全量E2E」之前 —— ${why}`,
      ).toBeGreaterThanOrEqual(0);
      expect(at, `GA daily.yml 的「${prerequisite}」必须排在「全量E2E」之前`).toBeLessThan(e2eAt);
    }
    /* 产物前提要**写在配置里**，不能只靠顺序推断：这一格显式声明 `COMFY_E2E_SERVER: start`。
     * 少了这一行，它对产物的依赖就回到「因为它是 CI」那种推论 —— 而这次的红正是推论错了。
     * 单跑口（oneshot-e2e.yml）是同一格的副本，同一条断言一起钉。 */
    expect(
      gaStepBlock(DAILY_YML, DAILY_GATE_EXECUTORS["每日全量E2E"] ?? ""),
      "GA daily.yml 的「全量E2E」没有显式声明 `COMFY_E2E_SERVER: start` —— 它起的是生产服务器，" +
        "这件事必须由配置自己说出来，而不是由「它是 CI」推出来（`cnb-ob4-1k5828a36` 的教训）",
    ).toContain('COMFY_E2E_SERVER: "start"');
    expect(
      gaStepBlock(".github/workflows/oneshot-e2e.yml", "全量E2E（cnb 同款判据一字不改）"),
      "单跑 E2E（oneshot-e2e.yml）没有显式声明 `COMFY_E2E_SERVER: start` —— 与每日档同一份判据",
    ).toContain('COMFY_E2E_SERVER: "start"');
    /* 单跑口声明了 start，就必须也有「生产构建」这个前置（ISSUE ＃6374）：旧四格从每日档
     * 搬来了 start 却漏了构建 ⇒ 新 runner 的 `.next` 为空，`pnpm start` 在 launch 阶段
     * 红，`runtime-budget` 永远到不了。顺序断言与 daily 那条同一口径。 */
    const oneSteps = stepNames(readFileAt(ROOT, ".github/workflows/oneshot-e2e.yml"));
    const oneE2eAt = oneSteps.findIndex((n) => n.startsWith("全量E2E"));
    const oneBuildAt = oneSteps.findIndex((n) => n.startsWith("生产构建"));
    expect(
      oneBuildAt,
      "单跑 E2E（oneshot-e2e.yml）没有「生产构建」step —— 它声明了 `COMFY_E2E_SERVER: start`，" +
        "webServer 起的是 `pnpm start`，产物必须由这一步提供",
    ).toBeGreaterThanOrEqual(0);
    expect(
      oneBuildAt,
      "单跑 E2E（oneshot-e2e.yml）的「生产构建」必须排在「全量E2E」之前",
    ).toBeLessThan(oneE2eAt);
    /* ＃6381：失败 spec 要可见 + 支持只跑一个 spec（取数时不必整档）。 */
    const oneText = readFileAt(ROOT, ".github/workflows/oneshot-e2e.yml");
    expect(oneText, "oneshot-e2e 没有 spec 输入 —— 无法只跑一个 spec 取读数").toContain("spec:");
    expect(oneText).toContain("COMFY_E2E_SPEC: ${{ inputs.spec }}");
    expect(oneText, "oneshot-e2e 失败时没有把失败 spec 转成注解").toContain(
      "summarize-playwright-failures.mjs",
    );
    expect(oneText, "oneshot-e2e 失败时没有上传 Playwright 产物").toContain("upload-artifact@v7");
  });

  it("GA 两条 E2E 流水线都在 E2E 之前装 ffmpeg（three 首帧预览的合成前置）", () => {
    /* 代码成片的快速预览用 ffmpeg 把逐帧 PNG 合成 mp4；Ubuntu runner 镜像不带它，
     * 浏览器安装那一步也只取 headless shell。缺它时 renderThree 抛「未检测到 ffmpeg」，
     * 工作台只出提示不出 <video>，全量 E2E 红在等视频那一步 —— 本机装了 ffmpeg 测不出。 */
    for (const rel of [DAILY_YML, ".github/workflows/oneshot-e2e.yml"]) {
      const steps = stepNames(readFileAt(ROOT, rel));
      const ffmpegAt = steps.findIndex((n) => n.startsWith("装 ffmpeg"));
      const e2eAt = steps.findIndex((n) => n.startsWith("全量E2E"));
      expect(
        ffmpegAt,
        `${rel} 没有装 ffmpeg 那一步 —— three 首帧预览缺合成器，只出提示不出视频`,
      ).toBeGreaterThanOrEqual(0);
      expect(e2eAt, `${rel} 没有全量E2E 那一步`).toBeGreaterThanOrEqual(0);
      expect(ffmpegAt, `${rel} 的 ffmpeg 前置必须排在 E2E 之前`).toBeLessThan(e2eAt);
    }
  });

  it("`每日浏览器安装` 的入口在盘上（＃3504 起执行者是 GA daily.yml 那一格）", () => {
    /* 那一步点名的入口必须真在盘上（同 `Python 探测入口` 口径：路径写错不在解析期报错，只在真用时答「文件不存在」）。
     * 名字带「每日」是 2026-10-19 挪档结果（撤节奏不撤账），由「PR 撤掉的格必须在每日档有同名执行者」判。 */
    const block = gaStepBlock(DAILY_YML, DAILY_GATE_EXECUTORS["每日浏览器安装"] ?? "");
    expect(block, "GA daily.yml 里解析不出「浏览器安装」那一步").toBeTruthy();
    const command =
      block
        ?.split("\n")
        .find((l) => /^\s*run:/.test(l))
        ?.trim() ?? "";
    const entry = /(?<path>scripts\/[A-Za-z0-9_\-./]+)/.exec(command)?.groups?.["path"];
    expect(entry, `「浏览器安装」那一步指向的不是 scripts/ 下的入口：${command}`).toBeTruthy();
    expect(
      existsSync(path.join(ROOT, entry ?? "")),
      `「浏览器安装」点名的入口不在盘上：${entry}`,
    ).toBe(true);
  });

  it("`每日浏览器安装` 那一步把下载的套接字超时放宽了（180 MiB 撞 30s 是「没量完」）", () => {
    /* 现场（`cnb-rkr-1k510rsgg` 的 `浏览器安装`）：180 MiB 包撞 Playwright 默认 30s **套接字**超时（`NET_DEFAULT_TIMEOUT`）被掐断（原文 `timed out after 30000ms`）。
     * 那不是「CDN 不通」的结论，是「这一次没量完」—— 处置相反（换镜像 vs 放宽），而日志里此前分不开它们。
     * 这个键是本档唯一能碰「下载」的地方，`env` 键写错不在解析期报错、只在下一次下载时同形再红 ⇒ 按「块内必须有这个键」判。
     * ＃3504 起执行者是 GA daily.yml 的 `浏览器安装` step，单跑口（oneshot-e2e.yml）是同一格的副本 —— 两处一起钉，改一边不改另一边当场红。
     */
    for (const [file, step] of [
      [DAILY_YML, DAILY_GATE_EXECUTORS["每日浏览器安装"] ?? ""],
      [".github/workflows/oneshot-e2e.yml", "浏览器安装（cnb 同款入口；npmmirror 镜像源同 CNB）"],
    ] as const) {
      const stage = gaStepBlock(file, step);
      expect(stage, `${file} 里解析不出「浏览器安装」这一步 —— 名字被改了？`).toBeTruthy();
      expect(
        stage,
        `${file} 的「浏览器安装」没设 \`PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT\` —— 默认的 30s 是` +
          "**套接字**超时，180 MiB 的包在慢链路上会被它按时掐断",
      ).toContain("PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT");
      expect(stage).toMatch(/PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT:\s*"[1-9]\d*"/);

      /* 光放宽预算不够：放宽到 120s 之后**照旧超时**（`cnb-gt1-1k513ill4`：`timed out after 120000ms`）⇒ 这台节点真到不了 `cdn.playwright.dev`，镜像那一行才是让下载**到得了**的那件。
       * 少了它，这一步会以「超时」一直红，而人只会不断调那个数字；而它**推不出来**：Playwright 三个内置镜像全是同一族，`retryCount = 5` 的回退等于没有（实测 5 次同域名后 `Download failure, code=1`）。
       * 对应读数与判据见 `tests/ci-toolchain/install-idempotency-and-download-root.test.ts` 的「下载根由外面给」那组。
       */
      expect(
        stage,
        `${file} 的「浏览器安装」没设 \`PLAYWRIGHT_DOWNLOAD_HOST\` —— 自托管节点到不了 ` +
          "`cdn.playwright.dev`（120s 也超时），只放宽那个超时数字是没用的",
      ).toContain("PLAYWRIGHT_DOWNLOAD_HOST");
      expect(stage).toMatch(/PLAYWRIGHT_DOWNLOAD_HOST:\s*"https:\/\/[^"]+"/);
    }
  });
});
