import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  DAILY_GATE_EXECUTORS,
  GA_TRIGGER_TARGETS,
  dispatchStageName,
} from "../scripts/ci/ci-ga-trigger-map.mjs";
import { FULL_SUITE_TIMEOUT_MS } from "../scripts/affected-tests/full-suite-run.mjs";
import { FRESHNESS_TRACKS } from "../scripts/freshness/freshness-ledger.mjs";
import {
  CROSS_LANE_SCRIPT_MIRRORS,
  DAILY_ENV_ONLY_ON_PR,
  DAILY_YML,
  PACKAGE_YML,
  ROOT,
  checkPrOnlyEnvExceptions,
  dropPrOnlyEnvLines,
  executableScriptLines,
  gaDailyJobSteps,
  gaDailySteps,
  gaStepBlock,
  pipelineLockAssignments,
  pipelineStageNames,
  readFileAt,
  readRegisteredConfig,
  stageEnvAssignments,
  stageScriptLine,
  stageTimeouts,
  stepNames,
} from "./helpers/no-platform-ci-fixtures";
import { describe, expect, it } from "vitest";

describe("平台侧流水线配置：形态必须是「自托管 + 已登记」（§13.5.3 / §13.5.4） · 第 5 部分", () => {
  it("桌包那一档独立成档：自己的派发目标 + 自己的锁 + 两个触发口同一份（ISSUE ＃2503）", () => {
    /* 业主口径「桌包独立一条，不要并进每日档」；落成三件会静默失效的事实：
     * ① 派发目标是**另一个 workflow**（并进每日档后每日会多背一次 cargo 编译 —— GA 侧
     *    `package-desktop.yml` 与 `daily.yml` 是两个文件、两个并发组，配对注册表逐行钉住）；
     * ② 锁是**另一把**（共用 `*lock_daily` 会让手点桌包掐停当日某一派发，＃2114 换方向复发）；
     * ③ 定时与手点两个触发口引用**同一格派发** —— 抄第二份那一刻就开始漂。 */
    const text = readRegisteredConfig();
    const packageTarget = GA_TRIGGER_TARGETS.find((t) => t.preset === "package");
    if (!packageTarget) {
      throw new Error("注册表里没有 package 那一行，这条判据没有对象");
    }
    for (const name of [packageTarget.pipelineWeb, packageTarget.pipelineApi]) {
      expect(
        pipelineStageNames(text, name),
        `「${name}」解析不出 stage —— 锚点没接上，或者流水线名被改了`,
      ).toEqual([dispatchStageName(packageTarget)]);
      expect(
        stageScriptLine(text, dispatchStageName(packageTarget)),
        `「${name}」不再派发 package —— 那一档的执行者就只剩 GA 的 schedule 了`,
      ).toBe(`node scripts/ci/ci-ga-dispatch.mjs --preset package`);
    }

    /* GA 侧承接（package-desktop.yml）的形状：构建格点既有的执行者 `pnpm tauri build`
     * （本单只换执行平台，不抄第二份打桌包脚本），预置格排在真构建**之前** ——
     * 顺序是判据的一部分：预置跑在 `pnpm tauri build` 之后等于没有，那一刻 bundler
     * 已经自己去撞那条下载预算了。 */
    const packageYml = readFileSync(path.join(ROOT, PACKAGE_YML), "utf8");
    const steps = stepNames(packageYml);
    const buildAt = steps.findIndex((n) => n.startsWith("桌面成品构建"));
    expect(
      buildAt,
      "package-desktop.yml 里没有「桌面成品构建」step —— 桌包这一档没有执行者了",
    ).toBeGreaterThanOrEqual(0);
    const buildStep = gaStepBlock(PACKAGE_YML, steps[buildAt] ?? "");
    expect(
      buildStep,
      "「桌面成品构建」必须点既有的执行者 `pnpm tauri build`（不抄第二份打桌包脚本）",
    ).toContain("pnpm tauri build");
    const prefetchAt = steps.findIndex((n) => n.startsWith("桌包工具预置"));
    expect(
      prefetchAt,
      "package-desktop.yml 里没有「桌包工具预置」step —— 那一格丢了就等于回到「构建期现下 GitHub release」",
    ).toBeGreaterThanOrEqual(0);
    expect(
      prefetchAt < buildAt,
      "工具预置排到了真打包之后 —— 那一刻 bundler 已经自己去撞那条下载预算了",
    ).toBe(true);

    /* 由「这一档有会真构建的格」直接推出来的那条安全前提（ISSUE ＃2883 把它变成判据）：
     * 它的安装格**不许**接依赖缓存槽。接槽形态下 `node_modules` 是指向项目根之外的
     * junction，而 Turbopack 对这一条有硬要求（＃2081 那次 13.8s 就死）—— 换到 GA 的
     * Windows runner 依旧成立。GA 侧整批 workflow 都不该再出现这枚开关
     * （槽机制是自托管节点的 pnpm store 事实，hosted runner 没有那个根）。 */
    /* ⚠️ 只扫**代码行**（剥 `#` 注释）：daily.yml 的头注正当地会写出「COMFY_CI_SLOT 不置时
     * 一次槽都不问」这类取证文字，把注释判成违规等于逼人删注释（与 PS 5.1 那条同口径）。 */
    const slotBanned = (wf: string): boolean =>
      readFileAt(ROOT, path.join(".github/workflows", wf))
        .split("\n")
        .filter((l) => !l.trim().startsWith("#"))
        .join("\n")
        .includes("COMFY_CI_SLOT");
    for (const wf of [
      "daily.yml",
      "oneshot-build.yml",
      "oneshot-e2e.yml",
      "oneshot-unit.yml",
      "package-desktop.yml",
    ]) {
      expect(
        slotBanned(wf),
        `GA workflow ${wf} 出现了 \`COMFY_CI_SLOT\` —— 槽是自托管节点的 pnpm store 机制，` +
          "hosted runner 上没有那个根；接槽会撞 ＃2081 那一形（要接得先验 ＃2521 的门）",
      ).toBe(false);
    }

    /* NSIS 工具现场读数（ISSUE ＃3297）：三件事都要有执行者 —— 在 GA 侧在、入口在盘上、
     * 且**夹在工具预置与真打包之间**（排到构建之后，那一刻 bundler 已经撞完 0x2，
     * 读数就没有「下一次红就能定性」的用处了）。 */
    const readoutAt = steps.findIndex((n) => n.startsWith("NSIS 工具镜像缓存"));
    expect(
      readoutAt,
      "package-desktop.yml 里没有「NSIS 工具镜像缓存」step —— 那一格丢了就回到「两格互相矛盾、仓里读不出答案」",
    ).toBeGreaterThanOrEqual(0);
    expect(
      prefetchAt < buildAt && readoutAt < buildAt,
      "NSIS 工具读数 / 工具预置必须都排在真打包之前 —— 排到构建之后，那一刻 bundler 已经撞完 0x2，读数就没有「下一次红就能定性」的用处了（GA 侧把「NSIS 镜像缓存」并入预置段，两格都在构建前即可）",
    ).toBe(true);

    /* 成品落点随执行面换形（＃3504）：GA 产 artifact（按 run 取）+ 滚动 nightly Release，
     * 不再是本机常驻目录的「留 2 份」（hosted runner 是即弃机，回写开发机既没有通道也不该有）。
     * 四个落点都要有 step：少一个，「跑成功了但产物去哪了」就没人回答。
     * ＃3607 起补第四个：CNB 站内滚动 Release（用户在 CNB 侧提诉求、也该在 CNB 侧拿包，
     * GitHub 只是镜像仓）。 */
    for (const landing of ["上传安装版", "上传免安装版", "发布到滚动 Release", "回传成品到 CNB"]) {
      expect(
        steps.some((n) => n.startsWith(landing)),
        `package-desktop.yml 里没有「${landing}」step —— 成品落点少了一个`,
      ).toBe(true);
    }

    /* ＃3607 接线判据：回传步必须点既有脚本、带 continue-on-error（回传失败不碰构建结论）、
     * 且用专用 repo-release:rw 令牌。少一件，「CNB 侧能拿到包」这句话就没有执行者，
     * 或反过来把「桌包打出来了」判红 —— 正是这一格最容易静默失效的两头。 */
    const relayStep = gaStepBlock(PACKAGE_YML, "回传成品到 CNB（滚动 nightly Release）");
    expect(relayStep, "回传 step 解析不出来").toBeTruthy();
    expect(
      relayStep,
      "回传 step 没点既有入口 `ci-ga-desktop-relay.mjs`（别把上传链抄进 workflow 内联）",
    ).toContain("node scripts/ci/ci-ga-desktop-relay.mjs");
    expect(relayStep, "回传 step 缺 continue-on-error —— 回传失败会反过来把构建结论判红").toContain(
      "continue-on-error: true",
    );
    expect(relayStep, "回传 step 没接专用 CNB_RELEASE_TOKEN（repo-release:rw）").toContain(
      "CNB_RELEASE_TOKEN",
    );
    /* ＃3607 诉求原意含「只要 build-tauri-release.ps1 那个纯壳、dev server 照用」：
     * 回传步要把现成 app.exe 的落点传给脚本，否则脚本只回传完整成品，纯壳那一半
     * 又随会话消失。判据钉的是接线形状（env 名 + 现成产物路径），不是脚本内部实现。 */
    expect(relayStep, "回传 step 没把纯壳产物落点 DESKTOP_SHELL_EXE 传给脚本").toContain(
      "DESKTOP_SHELL_EXE",
    );
    expect(relayStep, "纯壳落点不是 target/release/app.exe（别指向打包器后的别处）").toContain(
      "src-tauri/target/release/app.exe",
    );

    /* 锁：两个触发口同一把，且是桌包自己那把 —— 与每日档共用会互相掐停。
     * 两个触发口也要都在（ISSUE ＃3297：按钮要一双手，而 `＃3302` 那格 NSIS 现场读数
     * 从合入起一次都没跑到 —— 判「读数格有没有执行者」这件事，得先有一个能被
     * CLI / NPC 触发的口）。 */
    const rows = pipelineLockAssignments(text).filter(
      (r) => r.name === packageTarget.pipelineWeb || r.name === packageTarget.pipelineApi,
    );
    expect(rows.length, "桌包那两条触发口没解析出来").toBe(2);
    expect(
      rows.map((r) => r.event).sort(),
      "桌包档在 CNB 该有 `web_trigger_package` + `api_trigger_package` 两个触发口（定时已迁 GA）",
    ).toEqual(["api_trigger_package", "web_trigger_package"]);
    expect(
      new Set(rows.map((r) => r.lockRef)).size,
      "同一份清单的触发口点的不是同一把锁 —— 同一件事会被排成两次互掐",
    ).toBe(1);
    expect(
      rows.every((r) => r.lockRef === "lock_package"),
      "桌包档的锁不是自己那把 `lock_package` —— 与每日档共用一把会互相掐停",
    ).toBe(true);
  });

  it("每日单元测试：整档 + 跑法脚本 + 预算大于脚本自己的墙钟预算（GA daily.yml）", () => {
    const entry = "scripts/affected-tests/full-suite-run.mjs";
    /* 只扫 `run` 那一串，不扫整块：这一档的注释正当地要写出「不许带 `--grep`」这句话，
     * 把说明判成违规等于逼人删注释（与 PS 5.1 那条形制判据「注释里同形文本放过」同一条口径）。 */
    const step = gaStepBlock(DAILY_YML, DAILY_GATE_EXECUTORS["每日单元测试"] ?? "");
    const run =
      step
        ?.split("\n")
        .find((l) => /^\s*run:/.test(l))
        ?.trim() ?? "";
    expect(run, "GA daily.yml 的「单元测试」没有 `run` —— 那一格根本不会跑任何命令").toBeTruthy();
    expect(
      run,
      "「单元测试」跑的应是**跑法脚本** —— 裸 vitest 的绿只落在日志里，" +
        "`scripts/freshness/.full-suite-freshness.json` 一个字不变，本地「当天跑过」那条判据照旧拦人",
    ).toContain(entry);
    expect(
      existsSync(path.join(ROOT, entry)),
      `${entry} 不在盘上 —— 那一步会在 GA 侧以「文件不存在」的形态红`,
    ).toBe(true);
    /* 整档：`isWholeTrackRun` 把「透传了参数」判成不构成凭证、当场不记账。
     * 所以这里判的不是风格 —— 加了 `--grep` 的那一跑会**绿着不记账**，
     * 而账面看起来与真跑过一模一样。 */
    const runArgv = run.replace(/node scripts\/\S+\.mjs/, "node <script>");
    for (const forbidden of ["--grep", "--coverage=false", "tests/"]) {
      expect(runArgv, `「单元测试」带了 ${forbidden} —— 那不是整档，跑绿也不记账`).not.toContain(
        forbidden,
      );
    }
    /* 预算必须**大于**脚本自己的墙钟预算：否则先被掐的是 step，而那一刀不带
     * 「被预算砍 vs 判据红」的分流话术（`classifyOutcome`），读起来就像判据红。 */
    const m = /timeout-minutes:\s*(?<m>\d+)/.exec(step ?? "");
    const minutes = m ? Number(m.groups?.["m"]) : 0;
    expect(
      minutes,
      "「单元测试」没有 `timeout-minutes` 预算（一天的量级，卡死要早报）",
    ).toBeTruthy();
    expect(
      minutes * 60_000,
      `step 预算必须大于 FULL_SUITE_TIMEOUT_MS（${FULL_SUITE_TIMEOUT_MS}ms）—— ` +
        "否则先被平台掐的是 step，那一刀没有分流话术",
    ).toBeGreaterThan(FULL_SUITE_TIMEOUT_MS);
    /* 单跑口是同一格的副本：跑法逐字相同（副本不许漂），预算同值。 */
    const oneshotStep = gaStepBlock(
      ".github/workflows/oneshot-unit.yml",
      "全量单测（cnb 同款判据一字不改）",
    );
    const oneshotRun =
      oneshotStep
        ?.split("\n")
        .find((l) => /^\s*run:/.test(l))
        ?.trim() ?? "";
    expect(
      oneshotRun,
      "单跑单测（oneshot-unit.yml）的 `run` 与每日档不再逐字相同 —— 同一份脚本长在两个 workflow 各漂一份（＃2081 那一族）",
    ).toBe(run);
  });

  it("每日全量E2E：整档（不许带任何收窄参数）+ 排在浏览器之后 + 有分钟量级预算（GA daily.yml）", () => {
    const entry = "scripts/e2e/e2e-run.mjs";
    const step = gaStepBlock(DAILY_YML, DAILY_GATE_EXECUTORS["每日全量E2E"] ?? "");
    const run =
      step
        ?.split("\n")
        .find((l) => /^\s*run:/.test(l))
        ?.trim() ?? "";
    expect(run, "GA daily.yml 的「全量E2E」没有 `run` —— 那一格根本不会跑任何命令").toBeTruthy();
    expect(
      run,
      `「全量E2E」应点名 ${entry} —— 它是 \`FRESHNESS_TRACKS.e2e\` 现在唯一的执行者，` +
        "裸 `playwright test` 的绿不记账，而本地自证已经从钩子里撤掉（§11.8）",
    ).toContain(entry);
    expect(
      existsSync(path.join(ROOT, entry)),
      `${entry} 不在盘上 —— 那一步会在 GA 侧以「文件不存在」的形态红`,
    ).toBe(true);
    /* 收窄参数 = 跑绿也**不构成整档凭证**（`isWholeTrackRun`）。这一条比「风格」重：
     * PR 那一格带的正是 `--grep=@critical`，抄过来会得到一格「每天绿、账面永远不动」
     * 的档 —— 与「这一档三个月没人跑」在账面上逐字同形。
     * 只扫 `run`：这一档的注释正当地要写出「不许带 `--grep`」这句话。 */
    // 收窄参数的形状：入口行必须**恰好以脚本收尾**（＃3930 起入口自身带 e2e/ 前缀，
    // 「不许带 e2e/ 目录」改判为「不带任何额外参数」——加一个收窄参数就会破坏收尾对齐）。
    expect(
      run.endsWith(entry),
      `「全量E2E」的 run 不是 ${entry} 的整档形态（带了收窄参数或换了入口）—— 跑绿也不记账`,
    ).toBe(true);
    for (const forbidden of ["--grep", "tests/", "playwright test"]) {
      expect(run, `「全量E2E」带了 ${forbidden} —— 那不是整档，跑绿也不记账`).not.toContain(
        forbidden,
      );
    }
    /* 顺序与产物前提**不在这里判**：`生产构建` / `浏览器安装` 必须排在前、
     * 以及这一格显式声明 `COMFY_E2E_SERVER: start`，都写在上面那条「E2E 已离开 PR」的
     * 判据里 —— 那三件与「为什么这一格非搬不可」是同一个故事，拆成两处各自半条，
     * 读者两边都看不全（而同一件事判两遍正是 §12.12 要拦的形状）。
     * 这一格只管**跑法形状**：点名整档入口、不带任何收窄参数、带分钟量级预算。 */
    const m = /timeout-minutes:\s*(?<m>\d+)/.exec(step ?? "");
    const minutes = m ? Number(m.groups?.["m"]) : 0;
    expect(
      minutes,
      "「全量E2E」没有 `timeout-minutes` 预算 —— GA job 顶层是 300m 兜底，卡死要等满才有人知道",
    ).toBeTruthy();
    expect(minutes, `「全量E2E」的预算 ${minutes}m 不在分钟量级那一档（10~60）`).toBeGreaterThan(9);
  });

  it("本地撤掉自证要求的三档，每一档的 `ciStage` 都在 GA 每日档有执行者（撤拦 ≠ 没人跑）", () => {
    /* 这一条是 `FRESHNESS_TRACKS[*].ciStage` 那格豁免的**唯一前提**：
     * `freshness-gate.mjs` 看到非空 `ciStage` 就不再要求本地当天自证，
     * 于是「本地不拦」成立的条件全在「平台侧那一格真的每天在跑」上。
     * 没有这条判据时，删掉一个每日 step（或把名字打错）会让那一档变成
     * **谁都不跑**，而本地照样绿 —— 那是本仓最不能有的静默形态（§11.23 那一族）。
     * ＃3504 起执行面在 GA daily.yml：逻辑格名 ⇄ step 名的对照登记在
     * `DAILY_GATE_EXECUTORS`，对照值必须真的在 daily.yml 的 step 名单里。 */
    const steps = gaDailySteps();
    expect(
      steps.length,
      "GA daily.yml 解析不出 steps —— 这条判据一旦取不到清单就会恒放行",
    ).toBeGreaterThan(0);
    for (const [kind, track] of Object.entries(FRESHNESS_TRACKS)) {
      const stage = String(track.ciStage).trim();
      expect(
        stage,
        `\`${kind}\` 没有登记 ciStage，而本地又不拦 —— 那一档现在没有任何执行者`,
      ).toBeTruthy();
      const executor = DAILY_GATE_EXECUTORS[stage];
      expect(
        executor,
        `\`${stage}\`（${kind}）不在 \`DAILY_GATE_EXECUTORS\` 里 —— ${track.label} 这一档` +
          "的执行者登记缺失。要么补登记，要么把 ciStage 清空让本地重新拦",
      ).toBeTruthy();
      expect(
        steps,
        `\`${executor}\`（${stage} 的 GA 执行者）不在 daily.yml 的 step 名单里 —— ` +
          "本地不拦的前提没了。改 step 名必须同批改对照登记",
      ).toContain(executor);
    }
  });

  it("主体=master 的档：它的执行者在 GA 每日档（判据主体分权，ISSUE ＃2300）", () => {
    /* `FRESHNESS_TRACKS[*].subject` 答「**这一次是谁在判**」：`"pr"` = 本 PR（工作树那份账，PR 流水线与本地钩子），`"master"` = 主干（每日档在 master HEAD 上跑出的那份，权威副本在 `ci/freshness-ledger`）。
     * ⚠️ 主体=master ⇒ 那一档的账是主干的账 ⇒ 执行者必须落在**每日档**（每天刷新），PR 流水线里没有也不该有；否则「那一档没人判」无人回答，失效形态是「PR 拿主干的账判红别人的提交」。
     * ⚠️ **不**断言「它不许出现在 PR 清单」：`ciStage` 记的是每日格名，那条断言恒真 = 空转；PR 侧格名（`新鲜度账`）由 `PR_MOVED_TO_DAILY` 与 `tests/doc-check-hook-wiring.test.ts` 那条判。
     */
    const steps = gaDailySteps();
    expect(steps.length, "GA daily.yml 解析不出 steps —— 这条判据就没有对象了").toBeGreaterThan(0);
    for (const [kind, track] of Object.entries(FRESHNESS_TRACKS)) {
      const subject = String(track.subject).trim();
      expect(
        ["pr", "master"],
        `${kind}.subject 写成了「${subject}」—— 只认 pr / master（主体答的是「这一次是谁在判」）`,
      ).toContain(subject);
      const stage = String(track.ciStage).trim();
      expect(
        stage,
        `\`${kind}\` 没有登记平台侧执行者（ciStage）—— 那一档现在没有任何执行者`,
      ).toBeTruthy();
      if (subject !== "master") {
        continue;
      }
      expect(
        steps,
        `\`${stage}\`（${kind}，主体=master）的 GA 执行者不在 daily.yml 里 —— ` +
          "主干的账只能由每日档那一格刷新与判读；它不在那儿，这一档就没人判了",
      ).toContain(DAILY_GATE_EXECUTORS[stage]);
    }
  });

  it("GA 每日档的前提格：安装、库表都必须排在单测之前", () => {
    const steps = gaDailyJobSteps();
    const suite = steps.findIndex((n) => n.startsWith("单元测试"));
    expect(suite, "「单元测试」不在 GA daily.yml 里").toBeGreaterThan(-1);
    /* 顺序不是风格：每次构建都是全新 runner（hosted runner 即弃机），没有
     * `node_modules` 与库表时，那一跑会以「找不到 next / 连不上库」的形态红，
     * 而那种报错指不到真正缺的那一格。 */
    expect(
      steps.findIndex((n) => n.startsWith("安装依赖")),
      "「安装依赖」必须排在「单元测试」之前 —— 否则整档跑在没有 node_modules 的检出上",
    ).toBeLessThan(suite);
    expect(
      steps.findIndex((n) => n.startsWith("同步数据库表结构")),
      "「同步数据库表结构」必须排在「单元测试」之前 —— 没库时读库的用例报的是「连不上」",
    ).toBeLessThan(suite);
    /* `每日 Python 可用性` 前提格已随自托管退役（GA runner 的 Python 由镜像钉死）；
     * 退役决定的原文由「单元测试排在前提格之后」那条判据对着 daily.yml 头注钉。 */
  });

  /**
   * 「同一份实现长在几条流水线上」的对账（`CROSS_LANE_SCRIPT_MIRRORS`）：命令行 / env 赋值 / `timeout` 三样一样都不能少。
   * 命令行取「真正会执行的那些行」（块脚本注释与空行不算，散文本就该不同，漂移藏在命令行）；env 赋值两侧各配一份就是各自判两件事；
   * `timeout` 是唯一「改了不会被任何一行命令读出来」的一行 —— `.cnb.yml` 那两段注释一直声称它在比对面里而此前**不在**，现在才有执行者（＃2851）。
   */
  it("跨档同形格：命令行 / env / timeout 三样逐字相同，唯一的 env 例外是登记过的那一行", () => {
    const text = readRegisteredConfig();
    const timeouts = stageTimeouts(text);
    for (const [lane, pr] of CROSS_LANE_SCRIPT_MIRRORS) {
      const laneScript = executableScriptLines(text, lane);
      const prScript = executableScriptLines(text, pr);
      const laneEnv = stageEnvAssignments(text, lane);
      const prEnv = stageEnvAssignments(text, pr);
      expect(
        [...laneScript, ...laneEnv],
        `「${lane}」这一格取不到 script/env —— 它被删了、改了名，还是整块没了`,
      ).toBeTruthy();
      expect(
        [...prScript, ...prEnv],
        `PR 那一跑里找不到「${pr}」的 script —— 镜像判据两边都要取得到，否则它是空转`,
      ).toBeTruthy();
      /* 例外那一半先按**形状**判（名单里的键必须只在 PR 侧、且必须是「置着」的形状），
       * 再把那几行剥掉 —— 剩下的仍然走同一条逐字相同。顺序要紧：先判形状，
       * 「那一格被人补回了开关」才会被读成那句，而不是被 toEqual 报成一堆行的差。 */
      const onlyOnPr = DAILY_ENV_ONLY_ON_PR[lane] ?? [];
      expect(
        checkPrOnlyEnvExceptions(laneEnv, prEnv, onlyOnPr),
        `${lane} 与 ${pr} 之间的 PR-only env 例外形状不成立`,
      ).toBeNull();
      expect(
        [...laneScript, ...dropPrOnlyEnvLines(laneEnv, onlyOnPr)],
        `「${lane}」与 PR 那一格的**命令行与 env 赋值**不再逐字相同 —— 判据是同一份脚本、` +
          "取字节的根也是同一个，改一边不改另一边就是两条流水线各自漂（§12.12 的孪生形态，" +
          "只是它长在配置里）。登记在 DAILY_ENV_ONLY_ON_PR 的那几行是唯一放开的差别，其余一字不动",
      ).toEqual([...prScript, ...dropPrOnlyEnvLines(prEnv, onlyOnPr)]);
      /* `timeout` 单独一条断言，不塞进上面那个数组：混在一起时红报出来是「一堆行的差」，
       * 读的人要自己找哪一行是预算；分开报，红字直接说出漂的是墙钟还是命令行。 */
      expect(
        timeouts.get(lane) ?? "(没写)",
        `「${lane}」的 timeout 与 PR 那一格「${pr}」不是同一个数（现在：${
          timeouts.get(lane) ?? "(没写)"
        } ⇄ ${timeouts.get(pr) ?? "(没写)"}）—— 墙钟是那条链上唯一改了不会被命令行读出来的一行`,
      ).toBe(timeouts.get(pr) ?? "(没写)");
    }
  });
});
