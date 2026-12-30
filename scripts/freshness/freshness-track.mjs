/**
 * `freshness-track.mjs` — 新鲜度账的「档」登记与「谁在写」的判据（`freshness-ledger.mjs` 的拆件）。
 *
 * 为什么单独一份：`freshness-ledger-sync.mjs`（跨分支回看 / 回写）要用
 * `FRESHNESS_TRACKS` / `freshnessTrack` / `contextSubject` / `gitUser` 这四样，
 * 而 `freshness-ledger.mjs` 又要 re-export sync 的三个函数 —— 两头互相 import，
 * `import/no-cycle` 当场判环（ISSUE #6444 清账批）。这四样只依赖
 * `../launcher-core/shell.mjs` 与 node 内建，搬出来两边都朝它 import，环就断了；
 * 入口 `freshness-ledger.mjs` 原样转出，既有调用方与用例的导入路径一字不变。
 */
import path from "node:path";

import { runGateStep } from "../launcher-core/shell.mjs";

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, "../..");

/**
 * 「这条账是谁写的」的候选来源，**按可信度排序**（第一个非空者胜出）。
 *
 * 顺序是有理由的，而且是**实测逼出来的**（不是风格）：
 *
 *   ① `GIT_AUTHOR_NAME` —— 显式的身份声明，本地与别的 CI 都认。放在最前因为它是
 *      「这一次是谁在写」这句话本身，而不是从环境里猜出来的。
 *   ② `CNB_BUILD_USER_NICKNAME` / `CNB_BUILD_USER` / `CNB_COMMITTER` —— **平台侧
 *      那三个**（CNB 内置环境变量，见官方「默认环境变量」文档）。它们必须在
 *      `git config user.name` **之前**：平台侧的工作区是只读检出，`git config user.name`
 *      要么是空的、要么是检出器留下的占位 —— 而这一格是这条账存在的意义
 *      （「谁、什么时候、按哪条命令复核的」里那个「谁」），记成占位等于没记。
 *      昵称优先于用户名：账是给人读的（同 `who` 那一栏的用例：两个字的人名完全够用）。
 *   ③ `git config user.name` —— 本地常态。
 *   ④ 入参 `fallback`（各档的键名）—— 一个说得清来路的兜底。
 *
 * @returns {(string | undefined)[]} 候选清单（可能有空串 / undefined，由 `gitUser` 过滤）
 */
export function gitUserCandidates() {
  /** @type {unknown} */
  const gitName = runGateStep("git", ["config", "user.name"], {
    cwd: ROOT,
    timeoutMs: 30_000,
    echo: false, // 候选清单是读数，回显不得掺入
  }).stdout;
  return [
    process.env["GIT_AUTHOR_NAME"],
    process.env["CNB_BUILD_USER_NICKNAME"],
    process.env["CNB_BUILD_USER"],
    process.env["CNB_COMMITTER"],
    typeof gitName === "string" ? gitName : undefined,
  ];
}

/**
 * 「这条账是谁写的」—— 按 `gitUserCandidates()` 的顺序取第一个非空者，都没有则回退到入参。
 *
 * @param {string} fallback
 * @returns {string}
 */
export function gitUser(fallback) {
  const picked = gitUserCandidates()
    .map((v) => String(v ?? "").trim())
    .find((v) => v !== "");
  // 候选里没有可用名字（`find` 给 `undefined`）才用兜底；空串在上一行已经被过滤掉了。
  return picked ?? fallback;
}

/**
 * 一档新鲜度账的**登记处**：账文件 + 那一档的键 + 可读的名字。
 *
 * 差异是**数据**而不是 `if (kind === ...)` 的分支：三档的区别就是这几栏的值
 * （账文件 / 键 / 名字 / 「怎么跑」那条命令 / 输入面），把差异写成分支就得到一份带开关的
 * 实现，而开关会随「第四档」的加入变成多向分支 —— 那正是 §12.12 要拦的孪生对。
 *
 *   · `daily` —— 这一档是否按「每天首次提交带一次凭证」判。
 *   · `dirty` / `dirtyHow` / `graceMs` —— 「改了就当天跑」那一层读的三栏：输入面清单、
 *     不吃这一档的那条出路、没动输入面时的宽限。
 *   · `skipHow` —— 记一条「写明理由的豁免」那条命令。它是**另一条出路**而不是绕过：
 *     留下的是一条能复核的事实。
 *   · `ciStage` —— 这一档**现在由平台侧哪一格跑**（GA `daily.yml` 执行者 step 的逻辑格名，
 *     #3504 起每日档整条在 GitHub Actions 上跑）。非空 ⇒ 本地不拦：执行者是那一格，
 *     本地这笔账退成**读数**（谁在本地自己证过一次）。这不是把判据放宽，是把「谁在什么时候
 *     跑它」这一栏换了值（§13.5.17 的口径）—— 用例、预算、覆盖率阈值一个字没动。
 *     ⚠️ **豁免只在平台侧真的有人跑时成立**：每个非空 `ciStage` 的执行者 step 必须真的在
 *     GA `daily.yml` 里（登记：`scripts/ci/ci-ga-trigger-map.mjs` 的 `DAILY_GATE_EXECUTORS`，
 *     判据：`tests/no-platform-ci-config.test.ts`）。没有那一条，「本地不拦」就是「谁都不跑」。
 */

/**
 * 一档的登记形状 —— **唯一出处**（`@typedef`）。此前它在三个签名里各抄一份，
 * 加 `ciStage` 那一栏时三处都要记得改，而漏改一处表现为「调用方读不到它」（TS 报
 * 属性不存在）或「判据读到 undefined」（运行时恒不成立）—— 两种都不是配置的样子。
 *
 * @typedef {{ledger: string, key: string, label: string, run: string, daily: boolean, skipHow: string | null, dirty: string[], dirtyHow: string | null, graceMs: number, ciStage: string, subject: "pr" | "master"}} FreshnessTrack
 */

/**
 * @type {Record<string, FreshnessTrack>}
 */
export const FRESHNESS_TRACKS = {
  e2e: {
    ledger: "scripts/freshness/.e2e-freshness.json",
    key: "e2e",
    label: "全量 e2e",
    run: "pnpm test:e2e",
    daily: true,
    skipHow: 'node scripts/e2e/e2e-run.mjs --skip "<理由>"',
    /* 这一档从前 `dirty` 为空，理由是「同一份 spec 在任何改动上都该绿」。那句话对
     * **改动本身**成立，对**这一笔提交是不是那个改动**不成立：按日历日判的结果是
     * 一笔只动 `.githooks/` 或文档的提交也欠一次全量 e2e 凭证，而它跑与不跑，
     * 被测链路的结论都不变（本检出最近 17 次提交里 6 次红，有 3 次就是这条拦下的，
     * 而那三次改的都不是 `src/`）。
     * 现在与另两档**同形**：动了这一档吃得着的输入面 ⇒ 今天必须证一次；没动 ⇒ 以
     * `graceMs` 为宽限。面收的是「e2e 观察得到的运行时输入」—— 应用代码、spec 自己、
     * 起 spec 的那两个配置，以及会让运行时换版本的 lockfile。
     * ⚠️ 刻意**不含** `docs/` `tests/` `scripts/` `.githooks/`：那些改动不改变被测链路，
     *   含进来等于把「按日历日」换个名字保留下来。 */
    dirty: ["src/", "e2e/", "playwright.config.ts", "next.config.js", "pnpm-lock.yaml"],
    dirtyHow: 'node scripts/e2e/e2e-run.mjs --dirty "<理由>"',
    /* 宽限与另两档同为 7 天。为什么敢比「每天」松：「app 端到端是不是坏了」这个问题
     * 在**每个 PR** 上都有人答 —— 平台侧 `E2E 关键流程`（`e2e-run.mjs --grep=@critical`）。
     * 它是子集、不构成整档凭证（因此**不记账**，见 `isWholeTrackRun`），但「功能链路坏了
     * 还无人知晓」那一格由它守着；整档那一层由「动了面 ⇒ 当天证」与 7 天宽限两道夹住。 */
    graceMs: 7 * 86_400_000,
    ciStage: "每日全量E2E",
    /* 主体=master：这一档的**权威**账在机器分支 `ci/freshness-ledger` 上（每日档在
     * master HEAD 上跑出来的那一份）⇒ 它是**主干**的账。PR 上下文不许拿它判红
     * （那判的是「这台机器 / 主干怎么被调度」，不是任何一次 PR 的缺陷）。 */
    subject: "master",
  },
  full: {
    ledger: "scripts/freshness/.full-suite-freshness.json",
    key: "full",
    label: "全量单测 + 覆盖率门槛",
    run: "pnpm run test:coverage",
    daily: true,
    skipHow: 'node scripts/affected-tests/full-suite-run.mjs --skip "<理由>"',
    dirty: ["src/", "tests/"],
    dirtyHow: 'node scripts/affected-tests/full-suite-run.mjs --dirty "<理由>"',
    graceMs: 7 * 86_400_000,
    ciStage: "每日单元测试",
    /* 主体=master：同 e2e 那一档 —— 权威账在机器分支，是主干的账。 */
    subject: "master",
  },
  artifact: {
    ledger: "scripts/freshness/.artifact-freshness.json",
    key: "artifact",
    label: "产物级护栏（build + 数产物）",
    run: "pnpm run build",
    daily: true,
    skipHow: 'node scripts/build/artifact-run.mjs --skip "<理由>"',
    dirty: [
      "next.config.js",
      "src-tauri/",
      "scripts/build-desktop.mjs",
      "scripts/standalone-private-inputs.mjs",
      "scripts/standalone-runtime.mjs",
      "scripts/build/build-executor-host.mjs",
    ],
    dirtyHow: 'node scripts/build/artifact-run.mjs --dirty "<理由>"',
    graceMs: 7 * 86_400_000,
    ciStage: "每日生产构建",
    /* 主体=master：同 e2e 那一档 —— 权威账在机器分支，是主干的账。 */
    subject: "master",
  },
};

/**
 * 「这一次判决的主体」—— `COMFY_CI_SUBJECT`（`"pr"` / `"master"`）。
 *
 * 主体答的是「这一次是谁在判」：`"pr"` = 本 PR（工作树那份账；PR 流水线与本地钩子都是它），
 * `"master"` = 主干（每日档在 master HEAD 上跑出来的那一份；机器分支 `ci/freshness-ledger`
 * 上是它的权威副本）。
 *
 * ⚠️ **未设置时取 `"pr"`**：本地 / 开发者上下文不是主干，而「拿主干的账去判红别人的提交」
 * 正是主体分权要治的那件事（`.cnb.yml` 里「工作区复用读数」那段同一句原则：「它判的是这台
 * 机器怎么被调度，那不是任何一次 PR 的缺陷」）。
 * ⚠️ **写错的值抛而不是回落**（沿用下面 `freshnessTrack()` 那条纪律）：拼错的
 * `COMFY_CI_SUBJECT` 若回落成 `"pr"`，后果是「master 上下文悄悄读不到权威账」——
 * 账面上完全正常，而那一侧谁都不判了。
 *
 * @returns {"pr" | "master"}
 */
export function contextSubject() {
  const raw = String(process.env["COMFY_CI_SUBJECT"] ?? "").trim();
  if (raw === "") {
    return "pr";
  }
  if (raw === "pr" || raw === "master") {
    return raw;
  }
  throw new Error(`[freshness-ledger] COMFY_CI_SUBJECT 的值不认："${raw}"（只认 pr / master）`);
}
/**
 * 取一档的登记（未知的 kind 是**编码错误**，抛而不是回落 —— 回落会让「新加一档却忘了
 * 登记」表现成「按键名当档名」而照样跑绿）。
 *
 * @param {string} kind `FRESHNESS_TRACKS` 的键
 * @returns {FreshnessTrack}
 */
export function freshnessTrack(kind) {
  /* 按 `Object.entries` 找，不按下标取：下标访问在 `noUncheckedIndexedAccess` 下是
   * `FreshnessTrack | undefined`，而「判 undefined」在类型感知判据眼里又是恒假 ——
   * entries 给的是 `[string, FreshnessTrack]`，两个判据都说得出话。顺带挡住
   * `FRESHNESS_TRACKS["toString"]` 这类**继承来的键**（它们不是 own entry）。 */
  for (const [key, track] of Object.entries(FRESHNESS_TRACKS)) {
    if (key === kind) {
      return track;
    }
  }
  throw new Error(
    `[freshness-ledger] 未登记的新鲜度档：${kind}（可选：${Object.keys(FRESHNESS_TRACKS).join(" / ")}）`,
  );
}
