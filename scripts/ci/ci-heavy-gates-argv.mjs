/**
 * ci-heavy-gates-argv.mjs —— 重档门禁的「命令面」：剥改动旗标、换判决面、按面收窄。
 *
 * 从 `ci-heavy-gates.mjs` 拆出：主入口已是「重档计划 / 执行 / 三态收口」，本文件
 * 只保留与「这一步该以什么命令跑、要不要按面跳过」有关的纯函数，供主入口与契约用例共用。
 */
import { CHANGED_SCOPED, stripStagedFlag } from "../base-check/hook-steps.mjs";
import { resolveBaseRef } from "../lib/changed-scope.mjs";
import { syntheticMergeRange } from "../reformat/reformat-preview-range.mjs";
import { faceTouched, narrowingEntryForScript } from "./ci-incremental-gates.mjs";

/**
 * 把注册表里的步骤变成「全量档」的命令：只剥 `--staged` 这一个旗标。
 *
 * 刻意不做别的改写 —— 每条步骤的参数就是它自己的判据口径，改一个参数就是改判据。
 * 平台侧没有暂存区，留着 `--staged` 判的是「空提交」= 一条**恒绿**的判据
 * （本仓最恨的那一型）。剥旗标这一个动作只有一份实现
 * （`base-check/hook-steps.mjs` 的 `stripStagedFlag`， 起本地合并前复算
 * 对登记过的 `--staged` 判据做同一手），这里保留原名转述 —— 它的调用点与
 * 断言（`tests/commit-gate-tier.test.ts`）都以这个名字在场。
 *
 * @param {string[]} argv
 * @returns {string[]}
 */
export function fullTreeArgv(argv) {
  return stripStagedFlag(argv);
}

/**
 * 这一步在**这一档**（平台侧、干净快照、没有暂存区）该怎么跑。
 *
 * 两族的分界在**能不能剥**：
 *
 *   · 带 `--staged` / `--changed` 的 ⇒ 剥掉那个旗标（`fullTreeArgv()`），它判的是
 *     **全仓**，判决面还在 ⇒ 照跑。
 *   · `CHANGED_SCOPED` 那一族 ⇒ **判决面只在「本次改动」上**，而
 *     这一档没有暂存区 ⇒ 它恒绿且**一个字都不打**。
 *     处置是**换判决面**：给它一条基线，让它按「相对基线改了什么」判
 *     （`shell-gate --base <ref>`）；拿不到基线 ⇒ 这一条**没判**，单列退 2，
 *     **不许计入「绿」**（§13.5.25 的三态口径：没判 ≠ 绿）。
 *
 * ⚠️ **这一族曾有一条「剥旗标对它无效」**：`check-doc-mirror-pairing.cjs`
 * 带 `--staged`，但**剥掉那个旗标之后它判的仍是暂存集**（镜像与源是否**同批**是提交的
 * 属性，不是仓库的属性）⇒ 剥旗标这一手对它**不成立**，它会自认「暂存区是空的 ——
 * 没有什么可判」并退 0，被计成绿。该判据已随  退役并从 `CHANGED_SCOPED` 摘除；
 * 留下这段是给下一条「自己读暂存区」的判据做形状参照。
 * ⇒ 这一族**连 `--staged` 一起剥掉**再挂 `--base <ref>`：判据只该看到**一个**
 * 判决面来源（`--base` 优先于暂存区），两个都挂着会让「到底按哪个面判」变成读代码的事。
 *
 * ⚠️ **曾经还有第二支 `--range <基线>..HEAD`**，现已撤销：那条路的判决面来自平台给的基线，而**基线是不是
 * 分叉点取决于平台的合并拼法** ⇒ 一种拼法上对、另一种上又错回来（同一格连红三轮）。
 * 同一个问题收口在判据那一侧（它自己按合成提交的父关系取区间），那条判据因此退出了
 * `CHANGED_SCOPED`。**不留一张只为一条目的存在的表** —— 再出现同族时按那张单子的口径重立。
 *
 * ⚠️ **但「退出 CHANGED_SCOPED」不等于「在平台上判得对」**：那一支走下来，这一档只剥 `--staged`、**不给任何判决面**，
 * 而平台侧没有暂存区 ⇒ 判据回落到「判 HEAD 这一次提交」，那里的 `HEAD` 是**检出**而不是
 * 平台合成的合并预览 —— `HEAD~1..HEAD` 于是只含检出自己的最后一笔，读数是
 * `170 个源文件里 118 个纯格式化`（那 118 份散在 27 笔里，没有一笔独占）。
 * 判据本体是对的，错的是**没人把判决面递给它**。
 * ⇒ 合成提交的形态这一档自己看得见（`HEAD` 的父提交 + `CNB_COMMIT`），递过去的判决面
 *    就是那两个父：`--range <第一父>..<第一父名下的那个 sha>`（见 `syntheticMergeRange()`）。
 *    认不出合成提交 / 父关系对不上 ⇒ 这一条**没判**（`notRunCodes` 收 2，单列退 2，
 *    不计入「绿」）—— 不给判决面就等于恒绿，那是本仓最贵的形态。
 *
 * ⚠️ 下面这两个 `@param` 与 `@returns` **必须贴着函数本体**：该次现场 的落地笔把两个
 * doc 块次序写反了 —— 标签落在另一条 `@type` 上，函数自己一个参数类型都
 * 没有 ⇒ 参数全是 implicit any，`tsc --noEmit` 与脚本档类型检查在 master 上当场红。
 * 挪任何一块之前先确认标签仍贴着它要描述的那个声明。
 *
 * @param {string[]} argv 钩子那一步的命令
 * @param {{cwd?: string | undefined, env?: Record<string, string | undefined> | undefined}} [deps]
 * @returns {{ok: true, argv: string[], via: string, notRunCodes: number[]}
 *   | {ok: false, reason: string, notRunCodes?: number[]}}
 */
export function heavyGateArgv(argv, deps) {
  const joined = argv.join(" ");
  /* ⚠️ `check-format.cjs --staged` 在这一档**换发 `--changed`**，不剥旗标进全库
   * ：全库档对还没迁到 100 列的
   * 存量**恒红**（本机实测 1352 份未过）——剥旗标进全库等于让聚合档判一个
   * 「迁移完成前必红」的面，每条 PR 都被它挡住。专设的 `.cnb.yml` stage 判的是
   * **改动面**（`--changed`），聚合档与它判**同一个面**：同一格不许两条执行者
   * 两个答案（§13.5.12）。迁移完成、全库档重新可绿之后，这一条换发自然等价。 */
  if (joined.includes("check-format.cjs") && argv.includes("--staged")) {
    return {
      ok: true,
      argv: argv.map((a) => (a === "--staged" ? "--changed" : a)),
      via: "改动面（printWidth 迁移期：全库档对存量恒红，）",
      notRunCodes: [],
    };
  }
  /* ⚠️ `check-reformat-only.cjs` 的 `--staged` 在这一档**换发成它唯一的另一个判决面**
   * （`--range <起>..<止>`，该次现场）：剥掉旗标之后它回落到「判 HEAD 这一次提交」，
   * 而平台侧没有暂存区、又没有合并预览的父关系 ⇒ `HEAD~1..HEAD` 只是**检出**的最后一笔，
   * 读数（`170 个源文件里 118 个纯格式化`）与「这个 PR 是什么」毫无关系。
   * 区间两端取合成提交的两个父（`syntheticMergeRange()`）—— 不给面就**不许**跑，
   * 那是「剥旗标判全仓」这个默认口径唯一的例外。 */
  if (joined.includes("check-reformat-only.cjs") && argv.includes("--staged")) {
    const face = syntheticMergeRange({ cwd: deps?.cwd, env: deps?.env });
    if (!face.ok) {
      /* `notRunCodes` 收 2：那一条判据自己用 2 表示「拿不到判决面」。两个码都归「没判」，
       * 于是它不会被读成「判红」（§13.5.25 的三态口径）。 */
      return { ok: false, reason: face.reason, notRunCodes: [2, 127] };
    }
    return {
      ok: true,
      argv: [...fullTreeArgv(argv), "--range", face.range],
      via: `以合并预览的两个父为判决面（${face.range}）`,
      notRunCodes: [2],
    };
  }
  /* ⚠️ `check-deps-freshness.mjs --staged` 在这一档**换发 `--offline`**（只判 ③ 本地
   * 安装自洽，不判 ② 基线依赖 ⇄ 远端）。剥旗标进全量会把钩子那句「只在本次提交
   * 动了依赖面时判」变成「每次 CI 都判 ②」—— §13.5.13 逐字说过那是「天天红的闸」。
   * 而这里检出的是平台构造的**合成 merge 预览**：第一父是派发那刻的 master 快照，
   * master 在 PR 存活期间继续前进并可能改依赖面 ⇒ ② 把「分叉点 vs 领先后的远端」
   * 读成「你的基线旧了」，出口却是「git pull / 把远端合进来」—— 开发者无从 pull
   * 一个平台造出来的落后 base。② 的执行者是 `pnpm check:deps-freshness`（开工前 /
   * PR 评审前）与钩子 `--staged` 那一档；复合档里只留 ③，判据脚本一字不改
   * （`--offline` 是它既有形态）。 */
  if (joined.includes("check-deps-freshness.mjs") && argv.includes("--staged")) {
    return {
      ok: true,
      argv: [...fullTreeArgv(argv), "--offline"],
      via: "只判 ③ 本地安装自洽（合成 merge 态不判 ② 远端基线，§13.5.13）",
      notRunCodes: [],
    };
  }
  /* ⚠️ `storybook-check.mjs --changed` 在平台上**剥不掉**（旗标名不是 `--staged`），
   * 它会回落到 `git diff --cached` 取故事文件面；平台侧没有暂存区，那一面恒空 ⇒
   * 它只盘点、不判必填 props，账面却照样绿。换发成它自己的显式全量入口 `--all`：
   * 平台形态必须真判全量，而不是回落暂存区自报没判。 */
  if (joined.includes("storybook-check.mjs") && argv.includes("--changed")) {
    return {
      ok: true,
      argv: argv.map((a) => (a === "--changed" ? "--all" : a)),
      via: "全量档（--all：平台没有暂存区）",
      notRunCodes: [],
    };
  }
  if (!CHANGED_SCOPED.some((p) => joined.includes(p))) {
    return {
      ok: true,
      argv: fullTreeArgv(argv),
      via: "全量档（剥掉本次改动旗标）",
      notRunCodes: [],
    };
  }
  /* `deps` 可缺 ⇒ 这里读不到时给 `undefined`，由 `resolveBaseRef()` 自己回落到
   * `process.env` 与仓库根（它本来就是这么写的）。**不给形参挂 `= {}`**：那会让
   * TS 把整个形参推成 `{}`，`checkJs` 下 `deps.cwd` 直接 TS2339（平台那一跑实测）。 */
  const base = resolveBaseRef({ cwd: deps?.cwd, env: deps?.env });
  if (!base.ok) {
    return { ok: false, reason: base.reason };
  }
  return {
    ok: true,
    /* `fullTreeArgv()` 先剥掉 `--staged`：这一族**只认一个判决面来源**，
     * 而 `--base` 是这一档唯一拿得到的那一个（平台侧没有暂存区）。 */
    argv: [...fullTreeArgv(argv), "--base", base.ref],
    via: `以基线为判决面（${base.via}）`,
    /* 这一族自己把「没跑起来」报成 **2**（仓库三态：0 绿 / 1 红 / 2 没跑起来），
     * 而这一档的既有约定是 **127**（命令找不到）。两个码都归「没跑起来」——
     * 否则「拿不到基线」会被读成「判红」。 */
    notRunCodes: [2],
  };
}

/**
 * 这一步跑的是哪份判据脚本（收窄表按**判据**查，不按标签查）。
 *
 * 取**第一个** `scripts/…` 路径：`node scripts/x.cjs …` 里那个 `x.cjs` 才是判据本身，
 * 后面的参数与包装器都不是。取错了就会拿包装器的名字去查表 ⇒ 查不到 ⇒ 永不收窄
 * （那个方向是安全的，但白费一次收窄的机会）。
 *
 * @param {readonly string[] | null | undefined} argv
 * @returns {string | null}
 */
export function judgmentScriptOf(argv) {
  /*  起判据带域子目录（`scripts/gates/check-x.cjs`）：路径段允许 `/`。 */
  const m = String((argv ?? []).join(" ")).match(/scripts\/[A-Za-z0-9._/-]+\.(?:cjs|mjs)/);
  return m ? m[0] : null;
}

/**
 * 这一步在复合档里该不该**按面跳过**。
 *
 * ## 它治的是哪一件事
 *
 * 平台侧那 13 个 stage 带 `ifModify` 收窄（面没被本次改动碰到 ⇒ 那一格不执行），
 * 而**同一份判据**在复合档里照跑全量 ⇒ 收窄白做（本机实测 22.9s / 10.5%）。
 *
 * ## 口径（三条，逐条都有出处）
 *
 *   ① **面取自收窄登记表**（`scripts/ci/ci-incremental-gates.mjs` 的 `INCREMENTAL_GATES`），
 *      与平台那一格的 `ifModify` **同一份 glob** —— `checkIncrementalGates()` 已经在核
 *      「表 ⇄ `.cnb.yml`」的双向一致 ⇒ 两处收窄的口径逐字相同。
 *   ② **「不知道」不等于「没改」**：改动面取不到（`null`）或**清单为空** ⇒
 *      **一条都不跳过**。把「不知道」读成「没改」会让整批判据静默消失 ——
 *      那正是本仓最贵的形态（判据在场、结论静默变成放行）。
 *   ③ **跳过的必须被点名**：跳过的那几条**不计入「绿」**，单独一档逐条念出来
 *      （`main()` 里那一段）。静默跳过与静默放行是同一族病。
 *
 * `step` 与 `changed` 都按**可缺**写：两个都来自钩子文本与 `git diff` 的解析结果，
 * 缺字段就是「不知道 ⇒ 不跳过」那一支（这个方向是安全的，但必须写得出来）。
 *
 * @param {{label?: string, argv?: readonly string[]} | null | undefined} step 钩子那一步
 * @param {{files?: readonly string[]} | null | undefined} changed 改动面；`null` = 不知道
 * @returns {{skip: false} | {skip: true, stage: string, globs: readonly string[], script: string}}
 */
export function narrowingDecision(step, changed) {
  if (!changed) {
    return { skip: false };
  }
  const files = changed.files ?? [];
  if (files.length === 0) {
    return { skip: false };
  }
  const script = judgmentScriptOf(step?.argv ?? []);
  if (!script) {
    return { skip: false };
  }
  const entry = narrowingEntryForScript(script);
  if (!entry) {
    return { skip: false };
  }
  if (faceTouched(entry, files)) {
    return { skip: false };
  }
  return { skip: true, stage: entry.name, globs: entry.globs, script };
}
