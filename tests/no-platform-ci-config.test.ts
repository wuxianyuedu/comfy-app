import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pipelineRunnerShapes } from "../scripts/ci/ci-container-plan.mjs";
import { GA_TRIGGER_TARGETS, dispatchStageName } from "../scripts/ci/ci-ga-trigger-map.mjs";
import { DAILY_LANE_PIPELINES } from "../scripts/gates/check-daily-attendance.mjs";
import {
  CI_CONFIG_FILES,
  CONFIG_SHAPE,
  PR_GATE_PIPELINE,
  REGISTERED_CI_CONFIGS,
  ROOT,
  HOSTED_MIRROR_PIPELINES,
  ciConfigsAmong,
  configEventBlock,
  effectiveLockKey,
  nextAnchorAt,
  nextEventAt,
  pipelineLockAssignments,
  pipelineStageNames,
  ps7OnlySyntaxIn,
  readRegisteredConfig,
  registeredDisabledGates,
  registeredGateOrder,
  registeredPushGateOrder,
  stageKeptAsComment,
  repoTopLevel,
  stageBlock,
  stageScriptLine,
} from "./helpers/no-platform-ci-fixtures";
import { describe, expect, it } from "vitest";

describe("平台侧流水线配置：形态必须是「自托管 + 已登记」（§13.5.3 / §13.5.4）", () => {
  it("仓库根只允许出现登记在册的那一份，别的 CI 形态一律不许", () => {
    const present = ciConfigsAmong(repoTopLevel());
    expect(present.filter((rel) => !REGISTERED_CI_CONFIGS.includes(rel))).toEqual([]);
  });

  it("登记在册的那一份必须满足形态契约（漏掉哪条都是静默失效）", () => {
    const text = readRegisteredConfig();
    const missing = CONFIG_SHAPE.filter((c) => !c.mustMatch.test(text));
    expect(missing.map((c) => c.why)).toEqual([]);
  });

  it("runner 是**逐条解析得到**的（文本里有 ≠ 读得到，而「读得到」不等于「有人在用」）", () => {
    const text = readRegisteredConfig();
    const runners = pipelineRunnerShapes(text);
    /* 基准从文本现推，不写死条数（写死就把「今天有几条流水线」当成了判据）：
     * 一条流水线必然带且只带一个 `stages:`，两者必须对齐。 */
    const stageLists = text.match(/^ {6}stages:/gm) ?? [];
    expect(
      runners.length,
      `逐条解析出 ${runners.length} 条 runner 读数，而带 \`stages:\` 的流水线有 ${stageLists.length} 条 ⇒ 有一条被漏读或重读`,
    ).toBe(stageLists.length);
    /* 每一条都要真读得到形态：`missing` 那一档就是「这条流水线没写 runner，会静默落
     * 平台池」—— 过去这一档被锚点遮住了（模板里永远有一份 runner 可读）。 */
    expect(
      runners
        .filter((row) => row.verdict === "missing")
        .map((row) => `${row.event}/${row.pipeline}`),
      "有流水线没声明 runner（会静默落到平台默认节点池）",
    ).toEqual([]);
    /* 形态来自哪一处也要读得出来：自身声明与锚点展开的修法不同（改一处 vs 改一条）。 */
    expect(runners.every((row) => row.declaredBy !== "没写")).toBe(true);
    // 引用形态 = 分支键、事件键下那层 `- <<: *anchor`；`<<:` 同层写两次是非法 YAML，所以只有流式这一种合法写法。
    const refs = text.match(/^\s+-\s*<<:\s*(?:\[\s*)?\*\w+/gm) ?? [];
    /* 自声明流水线（镜像出口 ×2 / 主列）是常驻例外：它们**刻意**不吃任何共享模板
     * （runner / lock 全自带）。两条镜像出口在平台池（出网 github.com 的理由），
     * 主列 `质量门禁` 仍是自托管 win 的临时档（§13.5.40）。 */
    const selfDeclaredPipelines = [...HOSTED_MIRROR_PIPELINES, PR_GATE_PIPELINE].filter(
      (name) => text.includes(`- name: ${name}`),
    );
    expect(
      refs.length + selfDeclaredPipelines.length,
      `合并键引用数（${refs.length}）+ 自声明例外流水线数（${String(selfDeclaredPipelines.length)}）` +
        `与带 \`stages:\` 的流水线数（${stageLists.length}）对不上 ⇒ 有一条流水线的形态来路没登记`,
    ).toBe(stageLists.length);
  });

  it("质量门禁（临时自托管 win 档）：只剩 GA 判决回读一格，镜像已退回平台池", () => {
    /* 核时配额窗口结束后，镜像推送已恢复平台池（`GitHub 镜像同步（平台池）` 那条独立
     * 流水线）；质量门禁这一条只剩「直接轮询 GA run 结论」+「红了立案」两件纯 API 动作，
     * 仍是自托管 win 的临时档（§13.5.40）。 */
    const text = readRegisteredConfig();
    const at = text.indexOf(`- name: ${PR_GATE_PIPELINE}`);
    expect(at, "质量门禁流水线找不到条目起点").toBeGreaterThan(-1);
    /* 它后面同住 `pull_request` 的还有第二条流水线（平台池那条镜像出口）——
     * 截段只能到「下一个同层 `- name:`」为止，截到事件键会把那条整段吞进来。 */
    const nextAt = text.indexOf("\n    - name: ", at + 1);
    const chunk = text
      .slice(at, nextAt > at ? nextAt : nextEventAt(text, at))
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    expect(chunk, "质量门禁没有写 namespace: group").toMatch(/^\s+namespace:\s*group\s*$/m);
    expect(chunk, "质量门禁没有点名 win 标签").toMatch(/^\s+tags:\s*\n\s+-\s*win\s*$/m);
    expect(chunk, "质量门禁还挂着平台池标签").not.toContain("cnb:arch:amd64");
    expect(chunk, "质量门禁还留着 docker:").not.toMatch(/^\s+docker:/m);
    expect(chunk, "质量门禁 stages 不是 *gates").toContain("stages: *gates");
    expect(chunk, "质量门禁丢了 GITHUB_MIRROR_TOKEN imports").toContain(
      "https://cnb.cool/moon-read/GITHUB_MIRROR_TOKEN/-/blob/main/envs.yml",
    );
    const gatesAt = text.indexOf(".gates: &gates");
    expect(gatesAt).toBeGreaterThan(-1);
    const gatesChunk = text
      .slice(gatesAt, nextAnchorAt(text, gatesAt))
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    const gateScriptLines = gatesChunk.split("\n").filter((line) => /^\s+script:\s/.test(line));
    expect(gateScriptLines.length, "`.gates` 解析不出 script 行").toBeGreaterThan(0);
    for (const line of gateScriptLines) {
      expect(line, "`.gates` script 丢了编码前缀").toContain("[Text.Encoding]");
      expect(line, "`.gates` script 没包 ci-cp936-exit.mjs").toContain("ci-cp936-exit.mjs");
    }
    expect(gatesChunk, "镜像同步格还在 `.gates` 里 —— 它已退回平台池那条独立流水线").not.toContain(
      "- name: GitHub 镜像同步",
    );
    expect(gatesChunk, "GA 判决回读格不在主列").toContain("- name: GA 判决回读");
    expect(gatesChunk, "GA 判决回读没走直接轮询").toContain(
      "node scripts/ci/ci-github-verdict-read.mjs",
    );
    expect(gatesChunk, "回读格缺 dev-sidecar 代理").toContain(
      "HTTPS_PROXY='http://127.0.0.1:31181'",
    );
    expect(gatesChunk, "还挂着旧回调站内回读（那一族已退役删除）").not.toContain("ci-ga-verdict-");
    expect(chunk, "质量门禁丢了 endStages 立案格").toContain("- name: PR 失败立案");
    expect(chunk, "立案格 script 没包 cp936 外壳").toContain(
      "node scripts/ci/ci-cp936-exit.mjs -- node scripts/ci/ci-pr-failure-issue.mjs --no-block",
    );
    expect(effectiveLockKey(text, PR_GATE_PIPELINE)).toBe("pr-$CNB_PULL_REQUEST_IID");
    expect(text, "残留第二条 PR 镜像出口流水线").not.toContain(
      "- name: GitHub 镜像同步（自托管临时）",
    );
  });

  it("平台池镜像出口 ×2（核时窗口结束后恢复）：刻意平台池、真实推送与派发、自带锁", () => {
    /* 两条镜像出口（PR 档 `GitHub 镜像同步（平台池）` / push 档 `GitHub master 镜像（平台池）`）
     * 核时配额窗口里曾临时迁到自托管 win，窗口结束后按回退留档恢复平台池原形态：
     * 自托管节点到 github.com 出网不稳，推送与派发必须走平台池那条出网路径。
     * 例外只盖「不吃锚点」这一件事；锁自带且不共用 `pr-$CNB_PULL_REQUEST_IID`
     * （同 key + cancel-in-progress 会掐停并行的「质量门禁」，同款死因）。
     * 实验期的 `--once` / `--readout` 两个旗标随转正摘掉：现在是缺省重试档、退码生效。 */
    const text = readRegisteredConfig();
    for (const name of HOSTED_MIRROR_PIPELINES) {
      const at = text.indexOf(`- name: ${name}`);
      expect(at, `平台池镜像流水线「${name}」找不到条目起点 —— 它是唯一的推送出口`).toBeGreaterThan(
        -1,
      );
      const chunk = text
        .slice(at, nextEventAt(text, at))
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"))
        .join("\n");
      expect(chunk, `「${name}」没有点名平台池标签 —— 推送走的是云托管节点那条出网路径`).toMatch(
        /^\s+tags:\s*\n\s+-\s*cnb:arch:amd64\s*$/m,
      );
      expect(
        chunk,
        `「${name}」写了 namespace: group —— 它就该在平台池上，写自托管等于把出网路径换回去`,
      ).not.toMatch(/namespace:\s*group\b/);
      expect(chunk, `「${name}」没写 cpus: 1 —— 平台池缺省 8 核，核时计费 = 核数 × 时长`).toMatch(
        /^\s+cpus:\s*1\s*$/m,
      );
      expect(chunk, `「${name}」没写 docker.build —— 镜像按 Dockerfile 构建（git-lfs 预装）`).toMatch(
        /^\s+docker:\s*$/m,
      );
      expect(chunk, `「${name}」引用了共享锚点`).not.toMatch(/<<:\s*(?:\[\s*)?\*\w+/);
      expect(chunk, `「${name}」还带实验期旗标`).not.toContain("--once");
      expect(chunk, `「${name}」丢了真实推送退码`).not.toContain("--readout");
      /* 平台池是 Linux 容器（node 镜像），stage shell 是 `sh`：自托管那句
       * `$enc=[Text.Encoding]::UTF8; …` 是 Windows PowerShell，sh 会把它拆成
       * `=[Text.Encoding]::UTF8: not found` 当场退 127；`ci-cp936-exit.mjs` 也只是
       * 中文 Windows 那一跳的转码外壳（Linux 上直通）。两者都不许被照抄进平台池格。 */
      const scriptLines = chunk.split("\n").filter((line) => /^\s+script:\s/.test(line));
      expect(
        scriptLines.length,
        `「${name}」解析不出 script 行 —— 下面两条语法判据就没有对象了`,
      ).toBeGreaterThan(0);
      for (const line of scriptLines) {
        expect(
          line,
          `「${name}」的 script 带了 Windows PowerShell 语法（[Text.Encoding]）—— ` +
            "这一条在平台池 Linux 容器里跑，sh 会当场退 127",
        ).not.toContain("[Text.Encoding]");
        expect(
          line,
          `「${name}」的 script 还包着 ci-cp936-exit.mjs —— CP936 转码只属中文 Windows ` +
            `自托管那一跳，Linux 上这层外壳是多余的`,
        ).not.toContain("ci-cp936-exit.mjs");
        expect(
          line,
          `「${name}」的 script 还带着本机 dev-sidecar 代理 —— 那是自托管临时档的宿主机事实`,
        ).not.toContain("127.0.0.1:31181");
      }
      const isPushMirror = name === "GitHub master 镜像（平台池）";
      /* 同上：按解出来的 key 判。push 出口用 `mirror-push`（不按 PR 分），PR 侧镜像出口用
       * `mirror-pr-$CNB_PULL_REQUEST_IID` —— 两把钥匙不共用。 */
      expect(
        effectiveLockKey(text, name),
        `「${name}」的锁不是自带 key —— 共用 PR 主列那把会掐停并行的质量门禁`,
      ).toBe(isPushMirror ? "mirror-push" : "mirror-pr-$CNB_PULL_REQUEST_IID");
      expect(chunk, `「${name}」没 import 镜像令牌 —— 推送格读不到它`).toContain(
        "GITHUB_MIRROR_TOKEN",
      );
      /* push 镜像出口的三条专属读数只在 isPushMirror 上判：条件收进「取表」，
       * 断言本体在无条件循环里跑（no-conditional-expect）。 */
      const pushMirrorChecks: Array<[string, string]> = isPushMirror
        ? [
            ["--master", "push 镜像出口没有点 `--master` —— 它要推 master 且不派发"],
            [
              "name: GitHub master 镜像",
              "push 镜像出口的 stage 名不是 `GitHub master 镜像` —— 立案回读按格名认",
            ],
            [
              "ci-pr-failure-issue.mjs --no-block --lane push",
              "push 镜像出口的 endStages 没有立案格 —— 红了就没人知道（这一格是 push 事件下唯一的流水线）",
            ],
          ]
        : [];
      for (const [needle, why] of pushMirrorChecks) {
        expect(chunk, why).toContain(needle);
      }
    }
  });

  it("PR 侧镜像出口回到独立平台池流水线；`.gates` 里那格按停用形态留原文", () => {
    /* 恢复平台池原形态的形态面：镜像推送再也不是 `质量门禁` 的 stage（那条在自托管 win
     * 上、出网不稳），而是独立的第二条 `pull_request` 流水线；`.gates` 里的同名 stage
     * 按停用形态留着（停用 ≠ 删除，恢复动作是取消注释）。 */
    const text = readRegisteredConfig();
    expect(
      registeredGateOrder(text),
      "`GitHub 镜像同步` 又回到 PR 清单里了 —— 它的执行者是平台池那条独立流水线，不是主列一格",
    ).not.toContain("GitHub 镜像同步");
    expect(
      registeredDisabledGates(text),
      "停用没登记（停用 ≠ 删除：要能从 DISABLED_GATES 读回这件事）",
    ).toContain("GitHub 镜像同步");
    expect(
      stageKeptAsComment(text, "GitHub 镜像同步"),
      "停用后 `.gates` 里找不到注释形态的原文 —— 恢复时无原文可依",
    ).toBe(true);
    const at = text.indexOf("- name: GitHub 镜像同步（平台池）");
    expect(at, "平台池那条推送流水线不在了 —— 镜像推送没有执行者").toBeGreaterThan(-1);
    const chunk = text
      .slice(at, nextEventAt(text, at))
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    expect(chunk, "平台池出口还带 --readout —— 派发失败不会有人知道").not.toContain("--readout");
    expect(chunk, "镜像格没有执行者").toContain("node scripts/ci/ci-github-mirror-push.mjs");
  });

  it("平台池镜像 Dockerfile 预装 cnb CLI（endStages 立案格的执行前提）", () => {
    /* `push 失败立案` 的判决链（fetchBuildList / fetchBuildDetails / 建单 / 补标签 /
     * 独立回读）整条走 `makeRunner()` 起 `cnb` 子进程。平台池容器是 `node:26` +
     * git-lfs，本就没有这个二进制 —— ＃3453 之前那一格即使修好了 sh 语法也会
     * 「取不到读数、一次都不写」（`--no-block` 折成退 0）⇒ 绿着空转。
     * 装它的动作**只有这一处**，所以判据点名 Dockerfile：缺这一行，换台机器
     * 重建镜像就又回到「判据在场、执行者不在场」。官方 `zh/develops/cnb-cli.md`
     * 的接入方式是 npm 包或 cnbcool/cnb-cli 镜像；平台注入 CNB_TOKEN 无需登录。 */
    const dockerfile = readFileSync(path.join(ROOT, ".cnb/ci-image/Dockerfile"), "utf8");
    expect(
      dockerfile,
      "`.cnb/ci-image/Dockerfile` 没装 @cnbcool/cnb-cli —— 平台池 endStages 的立案格起不来 cnb 子进程",
    ).toContain("@cnbcool/cnb-cli");
    expect(
      dockerfile,
      "装完没自证 —— `cnb` 不在 PATH / 包没解开时镜像照样构建成功，那一格仍然空转",
    ).toContain("cnb --version");
    /* **版本必须钉死**（ISSUE ＃6493 / ＃6494 现场）：`get-build-stage` 的应答形状
     * 随 CLI 版本变（`-v` 的包裹层、无正文时是否回骨架），不钉的话「镜像什么时候
     * 重建」就是一个看不见的输入 —— 同一份代码、同一个 sn，开发机读得到 89 行、
     * 容器里只回骨架。实测（PR ＃6499 · `cnb-qgm-1k9he1j2m` 回读格 L21）：不钉时
     * 容器里是 1.19.11，开发机是 1.25.25。
     *
     * 判**装的那一行带具体版本号**，不是「文件里某处出现过版本号」：`@latest`
     * 与不带版本的 `-g` 是同一件事（跟着线上漂）。 */
    expect(
      dockerfile,
      "`@cnbcool/cnb-cli` 没钉版本 —— 变的是镜像重建时机，看不见的那个输入又回来了",
    ).toMatch(/^RUN npm install -g @cnbcool\/cnb-cli@\d+\.\d+\.\d+ && cnb --version$/m);
    /* 反例：只写注释不算装（与「入口计数面只认会被执行的 script 行」同一条口径）。
     * 把 RUN 那行注释掉，判据必须当场红，否则它守不住「删装法只留说明」那一形。 */
    const commented = dockerfile.replace(
      /^RUN npm install -g @cnbcool\/cnb-cli@[\d.]+ && cnb --version$/m,
      "# RUN npm install -g @cnbcool/cnb-cli@1.25.25 && cnb --version",
    );
    expect(commented).not.toBe(dockerfile);
    expect(/^RUN .*@cnbcool\/cnb-cli/m.test(commented)).toBe(false);
    /* 反例：去掉版本号（退回 `@latest`）也必须红。 */
    const floating = dockerfile.replace(
      /^RUN npm install -g @cnbcool\/cnb-cli@[\d.]+/m,
      "RUN npm install -g @cnbcool/cnb-cli",
    );
    expect(floating).not.toBe(dockerfile);
    expect(/^RUN npm install -g @cnbcool\/cnb-cli@\d/m.test(floating)).toBe(false);
  });

  it("镜像格与 GA 回读各有执行者：镜像在平台池那条独立流水线，回读在质量门禁主列", () => {
    const text = readRegisteredConfig();
    expect(registeredGateOrder(text)).toContain("GA 判决回读");
    expect(text, "没有直接轮询 GA 的执行者").toContain(
      "node scripts/ci/ci-github-verdict-read.mjs",
    );
    expect(text, "镜像格没有执行者").toContain("node scripts/ci/ci-github-mirror-push.mjs");
    expect(text, "残留自托管临时 PR 镜像流水线").not.toContain(
      "- name: GitHub 镜像同步（自托管临时）",
    );
    expect(
      stageBlock(text, "GitHub 镜像同步") ?? "",
      "镜像格带了实验期 --readout —— 派发失败必须退非零",
    ).not.toContain("--readout");
  });

  it("push 主列不再带镜像格与镜像令牌（ISSUE ＃3426）", () => {
    const text = readRegisteredConfig();
    const main = configEventBlock(text, "push").split(
      "    - name: GitHub master 镜像（平台池）",
    )[0];
    expect(
      main,
      "`master 合并复核` 还 import 着镜像令牌 —— 那一枚只该被第二条镜像流水线读取",
    ).not.toContain("GITHUB_MIRROR_TOKEN");
    expect(
      main,
      "push 主列的 stages 里还挂着 `GitHub master 镜像` —— 它已挪成另一条流水线",
    ).not.toContain("- name: GitHub master 镜像");
  });

  it("push 主列已撤：CNB 侧只剩镜像出口，文档链由 GA master-gate 承接", () => {
    /* 2026-11-09（ISSUE ＃3378 收尾 / ＃3397「摘掉 GA 已跑过的格」）：push 主列整条撤掉。
     * 原先那五格分别是：形态留痕（真防线是平台分支保护）、只被文档链两格吃的安装格、
     * GA `master-gate.yml` 已同款逐字在跑的文档链两格、自托管工作区出处读数。
     * 后者由 GA 侧承接（§13.5.34 并行期逐格比对结论一致后才切换），前三者无消费者。
     * 声明键 `COMFYAPP_CI_PUSH_GATES` 随主列一起删 —— 留一个空清单会变成「在册 ≠ 出勤」
     * 那族静默失效，而判据读到空数组也只会给一句没对象的绿。 */
    const text = readRegisteredConfig();
    expect(
      registeredPushGateOrder(text),
      "`COMFYAPP_CI_PUSH_GATES` 又出现了 —— push 主列已撤，这份清单没有对象；要加回判据就同批把主列加回配置并登记进 GATE_TIER_LEDGER",
    ).toEqual([]);
    expect(
      pipelineStageNames(text, "master 合并复核"),
      "「master 合并复核」流水线又回来了 —— 它与这份清单必须同批出现或同批消失",
    ).toEqual([]);
    /* 反向钉住出口仍在：push 事件下的镜像流水线一条都不能少（它是 GA 侧
     * daily / master-gate / package-desktop 的树来源，删了那边判的是旧树）。 */
    const push = configEventBlock(text, "push");
    expect(push, "push 事件下没有镜像出口了").toContain("- name: GitHub master 镜像（平台池）");
    expect(push, "镜像出口没点名推送脚本").toContain(
      "node scripts/ci/ci-github-mirror-push.mjs --master",
    );
  });

  it("手点 / API 两个触发口跑的是同一份清单，而按钮与事件键两两对上", () => {
    /* ＃3504 起「清单」换了含义：每档的 web / API 两条触发口各跑**一格派发**
     * （`GA 派发·<档>`，`ci-ga-dispatch.mjs --preset <名>`），实际执行在 GA 对应
     * workflow。它们仍必须与注册表（`ci-ga-trigger-map.mjs`）是**同一件事**，否则
     * 「手点一遍某档」这句话就没有确定含义（按钮指到一个不存在的 preset / 派发目标
     * 没人触发 / 两条触发口跑的不是同一档 —— 复制 stage 清单 ⇒ 加档时只加一边）。 */
    const text = readRegisteredConfig();
    for (const target of GA_TRIGGER_TARGETS) {
      const stage = dispatchStageName(target);
      const viaButton = pipelineStageNames(text, target.pipelineWeb);
      const viaApi = pipelineStageNames(text, target.pipelineApi);
      expect(
        viaButton,
        `${target.eventWeb} 那一条的 stage 名单与注册表不一致 —— 它应当只有一格 \`${stage}\``,
      ).toEqual([stage]);
      expect(
        viaApi,
        `${target.eventApi} 那一条与手点那一条跑的**不是同一档** —— 同一格名，不另抄一份`,
      ).toEqual([stage]);
      /* 派发格点的必须是注册表认的那条命令：`--preset` 是路由的唯一依据，
       * 写错在 CNB 侧不红（退 2 有话术），但「按了这个按钮派发的根本不是这一档」。 */
      const script = stageScriptLine(text, stage);
      expect(script, `\`${stage}\` 解析不出 script`).not.toBe("");
      expect(
        script,
        `\`${stage}\` 的命令与注册表不一致 —— 应为 \`node scripts/ci/ci-ga-dispatch.mjs --preset ${target.preset}\``,
      ).toBe(`node scripts/ci/ci-ga-dispatch.mjs --preset ${target.preset}`);
    }

    /* 事件名必须是 `api_trigger` 或其前缀 —— 这是**服务端**的硬要求（实测 400
     * `Event must be 'api_trigger' or start with 'api_trigger_'.`）。写成 `daily_api`
     * 那一类名字，这条流水线在配置解析期一个字都不报，而永远没人能触发它 ——
     * 判前缀不判整串：后缀是自由命名的（官方口径），把它钉成字面量等于把实现细节当判据。 */
    const apiEvents = [...text.matchAll(/^ {2}(?<event>api_trigger\w*):$/gm)].map(
      (m) => m.groups?.["event"],
    );
    for (const target of GA_TRIGGER_TARGETS) {
      expect(
        apiEvents,
        "API 触发口的事件键丢了，或不再是 `api_trigger` 前缀（服务端会直接 400）",
      ).toContain(target.eventApi);
    }
    const badApi = [...text.matchAll(/^ {2}(?<event>\w+):$/gm)]
      .map((m) => m.groups?.["event"] ?? "")
      .filter((k) => /api.?trigger|trigger.?api/i.test(k))
      .filter((k) => !k.startsWith("api_trigger"));
    expect(
      badApi,
      `有触发口用了服务端不收的事件名（必须 ^api_trigger）：${badApi.join(" / ")}`,
    ).toEqual([]);

    /* 事件键与按钮：**两个方向**都要有对象。这里的失效形态都是「按了没反应」或
     * 「永远没人按」，而两种都不会让任何一边自己变红。 */
    const events = [...text.matchAll(/^ {2}(?<event>web_trigger_\w+):$/gm)].map(
      (m) => m.groups?.["event"],
    );
    expect(events.length, ".cnb.yml 里没有 `web_trigger_*` 事件键").toBeGreaterThan(0);
    const triggerFile = path.join(ROOT, ".cnb", "web_trigger.yml");
    expect(
      existsSync(triggerFile),
      "缺 `.cnb/web_trigger.yml` —— 官方把按钮定义放在这个文件里，没有它就没有按钮可点",
    ).toBe(true);
    const buttons = readFileSync(triggerFile, "utf8");
    const bound = [
      ...buttons.matchAll(/^[ \t]*event:[ \t]*(?<event>web_trigger_\w+)[ \t]*$/gm),
    ].map((m) => m.groups?.["event"]);
    expect(bound.length, "`.cnb/web_trigger.yml` 里一个 `event:` 都没有").toBeGreaterThan(0);
    for (const ev of bound) {
      expect(
        events,
        `按钮事件「${ev}」在 .cnb.yml 里没有对应的流水线键 —— 按下去什么都不跑`,
      ).toContain(ev);
    }
    for (const ev of events) {
      expect(
        bound,
        `.cnb.yml 里有事件键「${ev}」却没有对应按钮 —— 这条流水线永远等不到人点`,
      ).toContain(ev);
    }
    /* 按钮只在 master 的页面上显示：`reg` 是**正则**，写 `master` 会前缀匹配到
     * `master-anything`，那种分支上按下去跑的是那条分支的 HEAD。 */
    expect(
      buttons,
      "按钮的 `reg` 必须锚定到 master（正则要带 ^ 与 $）—— 否则每日档能在别的分支上被点",
    ).toMatch(/^ {2}- reg: \^\S+\$[ \t]*$/m);
  });

  /**
   * 出勤判据认的流水线名 ⇄ 配置里跑「派发 daily」的流水线（ISSUE ＃2873）：`DAILY_LANE_PIPELINES` 是 CNB 派发口认档的唯一名单；当前每日定时执行者是 GA `daily.yml`，由 `check-daily-attendance` 的 GA 取数面补上。
   * 名单漂两个方向都静默：配置改名而名单没跟 ⇒ 永远缺勤；名单留着已不存在的名字 ⇒ 永远出勤。两种都不让别的判据红。
   * ＃3504 起认的是「派发到 GA daily.yml 那一格」（`--preset daily`），不是旧 `*daily_gates` 锚点。
   */
  it("每日出勤判据认的流水线名，就是配置里派发 daily 的那几条（不多不少）", () => {
    const text = readRegisteredConfig();
    const dailyTargets = GA_TRIGGER_TARGETS.filter((t) => t.preset === "daily");
    /* 名单里的每一条在配置里都要真的派发 daily（派发格在、且 --preset 对）——
     * 名单留着已不存在的名字那条失效形态在这里被点名，而不是靠出勤读数偶尔看见。 */
    for (const target of dailyTargets) {
      for (const name of [target.pipelineWeb, target.pipelineApi]) {
        const stages = pipelineStageNames(text, name);
        expect(stages, `「${name}」解析不出 stage —— 出勤名单里的流水线在配置里没了`).toEqual([
          dispatchStageName(target),
        ]);
        expect(
          stageScriptLine(text, stages[0] ?? ""),
          `「${name}」那一条不再派发 daily —— 出勤判据会把它记成「这一档跑过」，而 GA 那边什么都没发生`,
        ).toContain("--preset daily");
      }
    }
    /* 反向：配置里派发 daily 的流水线，出勤名单一条都不许少。 */
    const dispatchingDaily = dailyTargets.flatMap((t) => [t.pipelineWeb, t.pipelineApi]);
    expect(
      [...DAILY_LANE_PIPELINES].sort(),
      "`DAILY_LANE_PIPELINES` 与 `.cnb.yml` 里派发 daily 的流水线名不是一张表 —— " +
        "配置那侧改了名（或加了一个触发口）而名单没跟，出勤判据就会静默变成恒缺勤或恒出勤",
    ).toEqual(dispatchingDaily.sort());

    /* 定时档已迁 GA ⇒ CNB 配置里**不许再有** `crontab:` 流水线。这一条是反向的：
     * 删掉定时口这件事本身必须被判据看见，否则「配置看着还像有定时、平台其实没人起」
     * 就是 ＃1229 那一族的静默失效，而自托管机又是本机，负载白扛了也没人知道。
     * GA 侧 schedule 是否真的在，由「定时档不在本机、在 GA」那条钉。 */
    const rows = pipelineLockAssignments(text);
    const cronRows = rows.filter((r) => r.event.startsWith("crontab:"));
    expect(
      cronRows.map((r) => `${r.event}|${r.name}`),
      "`.cnb.yml` 里又出现了 crontab 定时流水线 —— 定时重档的执行者是 GA，这台机不该再被时钟起",
    ).toEqual([]);
  });

  it("doc-facts **必须**把 .cnb.yml 登记成 path 类事实（它真的存在了）", () => {
    const facts = readFileSync(path.join(ROOT, "scripts/docs/doc-facts.cjs"), "utf8");
    /* `source:` 在文件里有两种排版（独占一行 / 跟在 `kind` 后面同一行），
     * 所以扫的是「含 `source:` 的行」而不是「以 `source:` 开头的行」。 */
    const sourceLines = facts
      .split("\n")
      .filter((line) => /(?:^|[{,]\s*)source:\s*["']/.test(line));
    // 先确认扫描面没跑偏（事实表里一定有 `source:` 行，否则下面的断言是空转）。
    expect(sourceLines.length).toBeGreaterThan(0);
    expect(facts, "scripts/docs/doc-facts.cjs 里连事实表都没读出来，扫描面指错了地方").toContain(
      "kind:",
    );
    // path 类事实的语义是「文档指向的文件必须存在」——文件回来了，就该有登记。
    const registered = sourceLines.some((line) => /source:\s*["']\.cnb\.yml["']/.test(line));
    expect(registered, "scripts/docs/doc-facts.cjs 没有把 .cnb.yml 登记成 path 类事实").toBe(true);
    // 反向：别的 CI 形态不许被登记（登记一个刻意不存在的文件会让 doc:check 恒红）。
    const offenders = sourceLines.filter((line) =>
      CI_CONFIG_FILES.filter((n) => n !== ".cnb.yml").some((n) => line.includes(n)),
    );
    expect(offenders.map((line) => line.trim())).toEqual([]);
  });

  it("stage script 只用宿主 Windows PowerShell 5.1 认的语法", () => {
    const found = ps7OnlySyntaxIn(readRegisteredConfig());
    expect(
      found,
      "`.cnb.yml` 的 script 块里用了 PS 7 才有的语法 —— 宿主是 PS 5.1，" +
        "这类写法是**解析期**错误，整段脚本一行都不执行就退非零，＃1959 实测红在 0.9s",
    ).toEqual([]);
  });
});

export {
  commentedStageBlock,
  ps7OnlySyntaxIn,
  registeredDisabledGates,
  registeredGateOrder,
  stageBlock,
} from "./helpers/no-platform-ci-fixtures";
