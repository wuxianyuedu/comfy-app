#!/usr/bin/env node
/**
 * reformat-preview-range.mjs — 「合并预览下这次改动从哪算起」的**机制层**
 * （规范 §13.5.2 第 8 条 / ISSUE #3038）。
 *
 * ── 为什么单独一份模块 ────────────────────────────────────────────────
 *
 * 它是 `check-reformat-only.cjs` 里**唯一一段与平台拓扑打交道**的取数：那份脚本
 * 贴近 900 行硬闸（§12.6 R5），而这一段的职责与「哪些文件是纯格式化」毫不相干 ——
 * 拆的是职责，不是行数，所以搬走之后两边的判据都不动（与 `reformat-per-commit.mjs`
 * 同一条理由）。
 *
 * ## 它回答的那一问
 *
 * 「没有 `--range`、也没有暂存改动」那一支要判「`HEAD` 这一次提交」，而本地事后复盘
 * 与平台那一跑落到的是同一条支，**HEAD 的形态却不同**：
 *
 *   · 本地复盘：HEAD 是普通提交 ⇒ `HEAD~1..HEAD` 就是「这一条」；
 *   · 平台：HEAD 是**合并预览**（父提交数 ≥ 2），`HEAD~1` 是它的**第一父** ——
 *     是哪一侧由平台拼法决定。实测第二父那一侧才是本 PR ⇒ `HEAD~1` 是目标分支，
 *     整段主干进了分母，逐提交护栏把「重排独占一条」读成夹带
 *     （`cnb-kf6-1k6bvdese` 120/162、`cnb-3lk-1k6d2lm2l` 118/164，两跑各是拼法的一侧）。
 *
 * ## 两条分支，都不猜
 *
 *   ① 认得出合成提交（`CNB_COMMIT` 是 HEAD 的某一父）⇒ 交给 `changed-scope.mjs` 的
 *      `reconcileSyntheticMergeFace()`（与 `shell-gate --base` **同一个函数**，不在这里
 *      另算一份父关系）：区间是「第一父 .. 第一父名下的那个 sha」。只挪起点不够 ——
 *      `#3022` 早先终点留 `HEAD`，两个父的对称差就漏进来了。
 *   ② 认不出 ⇒ 按**拓扑**挑起点：`merge-base(目标 sha, HEAD)`（平台给了基线时它才是
 *      分叉点，第一父未必是）或第一父，取第一个「区间里不含合并提交**或**历史单调」的
 *      （两条口径各治一形，见 `clean()`）。都过不了才退回 `HEAD~1`，并**把这件事念出来**
 *      —— 静默换一个面比多说一句更贵。
 *
 * ⚠️ **这一档不许豁免**：ISSUE #3035 起合并提交**入**逐提交那张表（重排恰恰常坐在
 * 合并那一笔里；合并行按「目标侧 .. 合并」取补丁、与已判行去重 —— 见
 * `reformat-per-commit.mjs` 的头注），汇总口径只在「重排独占**整段**」时才放行，
 * 所以这里给的是「PR 带来的那一整段」，不是「合并这一笔」。
 *
 * ## 这一份不做什么
 *
 * 不读 `process.argv`、不打印判决行（那句 `[skip]` 由入口念）、不碰阈值；取数件
 * （`gitOrEmpty` / `gateSkip`）由入口**注入** —— 内核不反过来依赖执行者（§18.4）。
 *
 * @module scripts/reformat/reformat-preview-range.mjs — 判据机制层（取数 + 判定，输出交回入口）
 */

import path from "node:path";
import process from "node:process";

import { runGateStep } from "../launcher-core/shell.mjs";

/**
 * 区间两侧 —— 「这一次要判哪一段」。
 *
 * @param {{
 *   gitOrEmpty: (args: string[]) => string,
 *   warn: (line: string) => void,
 *   env?: Record<string, string | undefined>,
 *   resolveBaseRef: (deps: {env: Record<string, string | undefined>}) =>
 *     {ok: true, ref: string, via: string} | {ok: false, reason: string},
 *   reconcile: (ref: string, deps: {env: Record<string, string | undefined>}) =>
 *     {used: false, why: string} | {used: true, firstParent: string, head: string},
 * }} deps 入口注入面
 * @returns {{before: string, after: string, landed: string}} 普通提交形态回 `HEAD~1` / `HEAD`；
 *   `landed` 是**目标分支那一侧的 tip**（ISSUE #3035：汇总分母与合并行的「目标侧」都要
 *   用它），认不出的形态给空串 —— 调用方退回「区间起点」那一侧（与改动前逐字一致）。
 */
export function previewRangeEnds(deps) {
  const { gitOrEmpty, env = process.env } = deps;
  /** 普通提交形态：与改动前逐字一致。 */
  const plain = { before: "HEAD~1", after: "HEAD", landed: "" };
  /**
   * `A..HEAD` 能不能当「本次改动」—— 两条口径，**任一成立即可**。
   *
   *   ① **区间里不含合并提交**：每一条都落在这条分支自己的一线上，那就是「PR 带来的
   *      提交」；有合并就说明这段跨过了别的分支，带进来的东西是不是本 PR 做的分不出来
   *      （平台合预览时会把主干整批带进去）。
   *   ② **`--first-parent` 计数 = 全长**：拿掉合并提交之后历史是单调的 —— 于是区间里
   *      **没有**「已经并进起点、又被再合一次」的提交（那种提交会让「本 PR 带来的」
   *      被读成翻倍）。这一条同时覆盖「先同步 master、再自己提交」这种**正确形态**：
   *      它有合并，但合进来的那一侧全在分叉点之前。
   *
   * 两条各治一形，缺一个就有一批正确形态被误判成「对不上账」（实测：只看 ① 时，
   * 一条带过 8 次同步的 PR 被判成对不上账而退回 `HEAD~1`，退回的正是红过的形状）。
   * 点名的 `A` 自身是合并提交不算 —— 它正是分叉点，不在 `A..HEAD` 里。
   *
   * @param {string} candidate 区间起点
   * @returns {boolean}
   */
  const clean = (candidate) => {
    if (candidate === "") {
      return false;
    }
    const rows = gitOrEmpty(["rev-list", "--parents", `${candidate}..HEAD`])
      .split("\n")
      .map((line) => line.trim().split(/\s+/).filter(Boolean))
      .filter((row) => row.length > 0);
    if (rows.length === 0) {
      return false;
    }
    if (rows.every((row) => row.length <= 2)) {
      return true;
    }
    const firstParent = gitOrEmpty(["rev-list", "--first-parent", `${candidate}..HEAD`])
      .split("\n")
      .filter(Boolean).length;
    return firstParent === rows.length;
  };
  /**
   * `base.ref` 能不能当「目标分支那一侧的 tip」（ISSUE #3035）：它得真是 `HEAD` 的
   * 祖先（分叉线上的 ref 当 landed 会把别线整批算进对账）。`rev-list --count` 用
   * **输出可辨**的那一形态 —— `--is-ancestor` 成功与失败都不出字，`gitOrEmpty` 分不开。
   *
   * @param {{ok: boolean, ref?: string}} base `resolveBaseRef` 的返回值（两侧形状各取所需）
   * @returns {string}
   */
  const landedIfTracked = (base) => {
    if (!base.ok || base.ref === undefined || base.ref === "") {
      return "";
    }
    return gitOrEmpty(["rev-list", "--count", `HEAD..${base.ref}`]).trim() === "0" ? base.ref : "";
  };

  /**
   * 合并预览、但对不上账：按拓扑把区间钉成「PR 引入的那一段」。
   *
   * @param {string[]} parents `HEAD` 的父提交（`rev-list --parents` 那一行，首项是 HEAD 自己）
   * @returns {{before: string, after: string, landed: string}}
   */
  const adopted = (parents) => {
    const base = deps.resolveBaseRef({ env });
    const candidates = [];
    if (base.ok) {
      const mb = gitOrEmpty(["merge-base", base.ref, "HEAD"]).trim();
      if (mb !== "") {
        candidates.push(mb);
      }
    }
    candidates.push(parents[1] ?? "");
    for (const candidate of candidates) {
      if (clean(candidate)) {
        return { before: candidate, after: "HEAD", landed: landedIfTracked(base) };
      }
    }
    /* 两条候选都不成立 ⇒ 没有可信的判决面。退回 `HEAD~1`，但把原因念出来。 */
    deps.warn(
      "合并不对账（认不出本 PR 那一段），按 HEAD~1..HEAD 判 —— 这一档的读数与本次改动对不上账",
    );
    return plain;
  };
  const parents = gitOrEmpty(["rev-list", "--parents", "-n", "1", "HEAD"]).trim().split(/\s+/);
  if (parents.length < 3) {
    return plain;
  }
  const base = deps.resolveBaseRef({ env });
  if (base.ok) {
    const face = deps.reconcile(base.ref, { env });
    if (face.used) {
      /* ⚠️ **终点不许取 `face.head`（= 合成提交）**：合成提交的另一个父就是目标分支，
       * 于是 `第一父..合成提交` 正好是**整个 PR 区间** —— 它把「PR 自己那条线」与「这次
       * 合并带进来的主干那一批」混成一段，`report()` 的汇总口径就按整段算分母（实测 170 份里 118 份
       * 被判纯格式化，而逐提交复算只有 `8d052468` 一条 offender）。
       *
       * 该判的是**本 PR 自己那条线**：`第一父 .. 第二父`（源分支 tip）。平台给的
       * `CNB_COMMIT` 通常就是它；认不出时退回「HEAD 的两个父里不是第一父的那个」
       * （拓扑上就是本 PR 那一侧），拿不到才用 `face.head`（至少不比 `HEAD~1` 更糟）。 */
      const tip = String(env["CNB_COMMIT"] ?? "").trim();
      const other = parents.find((p) => p !== face.firstParent && p !== "") ?? "";
      const after = tip === "" ? other || face.head : tip;
      /* 起点取**分叉点**：`第一父` 是「目标分支那一刻的顶端」，它自己也可能在分叉点
       * 之后落过提交（主干那批）—— 拿它当起点会把那批算进本 PR 的分母。分叉点算不出来
       * 才退回 `第一父`。 */
      const forkPoint = gitOrEmpty(["merge-base", face.firstParent, after]).trim();
      /* landed = 第一父（目标分支那一侧的 tip，ISSUE #3035）：汇总分母取它，
       * 主干在分叉点之后落过的那批就不进分母；合并行的「目标侧父」也由它定位。 */
      return {
        before: forkPoint === "" ? face.firstParent : forkPoint,
        after,
        landed: face.firstParent,
      };
    }
  }
  return adopted(parents);
}

/**
 * 平台**合成合并预览**的两个父 —— 「这个 PR 带来的那一段」的判决面（ISSUE #3048）。
 *
 * ## 它治的是哪一件事
 *
 * 聚合档 `重档静态判据` 跑的是钩子注册表里的 `check-reformat-only.cjs --staged`，而那条
 * 判据**只认两种面**：暂存区（pre-commit 现场）或显式 `--range`。平台侧转给这一档的是
 * **检出**而不是合并预览（现场 `cnb-o9p-1k6d5ohhj`：`HEAD = 7aa8a74b`、父提交只有一条，
 * PR head 却是 `45e6592c`）⇒ 剥掉 `--staged` 之后它回落到「判 `HEAD~1..HEAD`」，
 * 只含检出的最后一笔 —— 一条与这个 PR 毫无关系的读数。
 *
 * ## 判据：`HEAD` 的两个父都在
 *
 * `CNB_COMMIT`（源分支 head）是 `HEAD` 的**某一父**时，另一父就是目标分支那一侧。
 * 区间恒为「那个父 .. `HEAD`」—— 与平台把本 PR 放在哪一侧无关（两种拼法各红过三轮的
 * 现场见本文件头）。父关系这一步与 `changed-scope.mjs` 的
 * `reconcileSyntheticMergeFace()` 同一个判据；这边要的是**区间**而不是文件清单，
 * 所以不借它的返回值另算一份。
 *
 * ## 平台有**两种**检出形态，两种都要给得出判决面（ISSUE #3038 现场）
 *
 * 同一格在不同的平台拼法下截然不同，`HEAD` 的父提交数就是那条分界线：
 *
 *   · **合成合并预览**（`HEAD` 的父提交 ≥ 2、`CNB_COMMIT` 是其中一父）⇒ 区间取
 *     「另一父 .. `CNB_COMMIT`」，见上面那一段；
 *   · **PR 头检出**（`HEAD` 只有一个父、`HEAD` 就是 `CNB_COMMIT`）⇒ 区间取
 *     「平台目标 sha 与 `HEAD` 的**分叉点** .. `HEAD`」，即三点口径。
 *
 * 第二种形态是实测现场：`cnb-2f9-1k6d890pk` / `cnb-o9p-1k6d5ohhj` 两跑都是
 * `HEAD = 源分支 tip`、父提交只有一条，而判据自己那一侧（`previewRangeEnds()`）
 * 还认得出该把 `HEAD~1` 换成什么 —— 是**这一支**先把它记成「没判」的：
 * 读数上于是既不红也不绿，这一格在平台上从来没有真正判过这个 PR。
 *
 * 两种形态都用**同一把尺**收两端，因为「本次改动从哪算起」只有一个答案：
 * 起点是**分叉点**（`merge-base(目标, HEAD)`），不是目标 sha 自己 —— 目标分支在
 * 分叉点之后落过的提交不该进这个 PR 的分母；终点是**本 PR 那一侧的 tip**，不是合成
 * 提交（`父..合成提交` 是整个 PR 区间，把主干那一批与本 PR 混成一段）。
 *
 * 三种形态都认不出（`HEAD` 与 `CNB_COMMIT` 对不上 / 不在一部历史里）⇒ `ok: false`，
 * 由调用方把这一条**记成没判**。刻意不退回「检出的 `HEAD~1..HEAD`」——
 * 那条路的读数与「这个 PR 是什么」无关，而**恒绿的判据比红更贵**。
 *
 * ## 为什么住在这个文件里
 *
 * 它与 `previewRangeEnds()` 回答的是同一个问题（「这次改动从哪算起」），只是问法不同：
 * 那一支问「判据自己回落到 `HEAD~1..HEAD` 时该换成什么区间」，这一支问「执行者递过来的
 * 区间该是什么」。两份分开写就会各漂一次。
 *
 * @param {{cwd?: string | undefined, env?: Record<string, string | undefined> | undefined}} [deps]
 *   `cwd` 缺省是**本模块所在仓库**（与 `previewRangeEnds()` 的注入面同一条约定）
 * @returns {{ok: true, range: string, landed: string} | {ok: false, reason: string}}
 *   `landed` 是目标分支那一侧的 tip（ISSUE #3035：汇总分母与合并行「目标侧」的定位件）。
 */
export function syntheticMergeRange(deps) {
  const cwd = deps?.cwd ?? path.resolve(import.meta.dirname, "../..");
  const env = deps?.env ?? process.env;
  const source = String(env["CNB_COMMIT"] ?? "").trim();
  /**
   * @param {string[]} args
   * @returns {string} 取不到（非零退出）⇒ 空串，由调用方按「没拿到」处理
   */
  const git = (args) => {
    const r = runGateStep("git", args, {
      cwd,
      timeoutMs: 30_000,
      stdio: ["ignore", "pipe", "ignore"],
      echo: false, // 区间读数按行解析，回显不得掺进 stdout
    });
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    return r.status === 0 ? String(r.stdout ?? "").trim() : "";
  };
  const row = git(["rev-list", "--parents", "-n", "1", "HEAD"]).split(/\s+/).filter(Boolean);
  const head = row[0] ?? "";
  const parents = row.slice(1);
  if (source === "") {
    return {
      ok: false,
      reason: "没有 CNB_COMMIT，判不出这一跑是不是平台合成的合并预览 ⇒ 没有可用的判决面",
    };
  }
  /* 平台给的目标 sha 是**唯一**能算分叉点的东西（`resolveBaseRef()` 在本地会退到
   * `origin/master` 的分叉点 —— 那是「我提交到哪儿」的读法，不是「这个 PR 并进哪儿」）。
   * 两种形态都拿它当起点那一侧的定位件，所以缺了它就没有可信的判决面。 */
  const target = String(env["CNB_PULL_REQUEST_TARGET_SHA"] ?? "").trim();
  /**
   * 起点：目标 sha 与本 PR 那一侧的**分叉点**。目标 sha 自己不能当起点 —— 它在分叉点
   * 之后落过的提交（别人的 PR）不该进这个 PR 的分母。算不出来（浅克隆 / 对象不全）⇒ 空串。
   */
  /** @param {string} tip @returns {string} */
  const forkPointOf = (tip) => (target === "" ? "" : git(["merge-base", target, tip]));

  /* ── 形态一：合成合并预览（两个父，`CNB_COMMIT` 是其中一父）──
   * `HEAD === CNB_COMMIT` 是「PR 头检出」的充要条件，与父数无关 —— 源分支 tip 自己可能是
   * merge commit（同步主干后推上去），此时 HEAD 也有两个父，但 CNB_COMMIT 就是 HEAD 自己、
   * 不会是它的某一父。这种形态要留给下面的「PR 头检出」那一支，不能在这里被父数截住再
   * 误记成「认不出本 PR」。合成预览的 CNB_COMMIT 必然是 HEAD 的某一父（HEAD ≠ CNB_COMMIT），
   * 两者互斥，加这一道守卫不改变合成预览那一支的原有行为。 */
  if (parents.length >= 2 && head !== source) {
    const other = parents.find((sha) => sha !== source);
    if (!other || !parents.includes(source)) {
      return {
        ok: false,
        reason: `HEAD 的父提交里认不出本 PR（CNB_COMMIT ${source.slice(0, 8)}）⇒ 没有可用的判决面`,
      };
    }
    /* ⚠️ **终点取 `source`（本 PR 那一侧的 tip），不是 `HEAD`（合成提交）**：
     * `另一父..HEAD` 正好是**整个 PR 区间** —— 它把「本 PR 那条线」与「这次合并带进来的
     * 主干那一批」混成一段，`report()` 的汇总口径按整段算分母（现场 `cnb-o9p-1k6d5ohhj`：170 份里 118 份
     * 被判纯格式化，而同一区间逐提交复算只有一条 offender）。 */
    const forkPoint = forkPointOf(source);
    /* landed = 另一父（目标分支那一侧的 tip，ISSUE #3035）—— 汇总分母取它，
     * 主干在分叉点之后落过的那批就不进分母。 */
    return { ok: true, range: `${forkPoint === "" ? other : forkPoint}..${source}`, landed: other };
  }

  /* ── 形态二：PR 头检出（`HEAD` 就是本 PR 那一侧的 tip）── */
  if (head !== "" && head === source) {
    if (target === "") {
      return {
        ok: false,
        reason:
          "PR 头检出但没有 CNB_PULL_REQUEST_TARGET_SHA，算不出这个 PR 的区间 ⇒ 没有可用的判决面",
      };
    }
    const forkPoint = forkPointOf(head);
    if (forkPoint === "") {
      return {
        ok: false,
        reason: `算不出 ${target.slice(0, 8)} 与 HEAD 的分叉点（浅克隆 / 不在同一部历史里）⇒ 没有可用的判决面`,
      };
    }
    if (git(["rev-parse", "--verify", "--quiet", `${head}^{commit}`]) === "") {
      return {
        ok: false,
        reason: `HEAD（${head.slice(0, 8)}）不是一个提交对象 ⇒ 没有可用的判决面`,
      };
    }
    return { ok: true, range: `${forkPoint}..${head}`, landed: target };
  }

  return {
    ok: false,
    reason: `HEAD（${head.slice(0, 8)}）与 CNB_COMMIT（${source.slice(0, 8)}）对不上，认不出这一跑的形态 ⇒ 没有可用的判决面`,
  };
}

/**
 * 「目标分支那一侧的 tip」—— `--range` 那一档的 `landed`（ISSUE #3035）。
 *
 * `previewRangeEnds()` / `syntheticMergeRange()` 在各自的返回里带了 `landed`，但
 * 显式 `--range` 那一路（复合档换发 / 本地复盘）只有一个 `A..B`，区间本身不含
 * 目标侧 —— 平台工作区里它仍在 env 与 `HEAD` 的父关系里，这里按与
 * `syntheticMergeRange()` **同一套形态判据**把它取出来：
 *
 *   · **合成合并预览**（`HEAD` 父数 ≥ 2、`CNB_COMMIT` 是其中一父）⇒ 另一父；
 *   · **PR 头检出**（`HEAD` 就是 `CNB_COMMIT`）⇒ `CNB_PULL_REQUEST_TARGET_SHA`；
 *   · 认不出（本地没有平台 env / 拓扑对不上）⇒ 空串 —— 调用方退回「区间起点」
 *     那一侧（与改动前逐字一致），读数不冒充。
 *
 * 与 `syntheticMergeRange()` 分两份写是刻意的：那一份答「区间是什么」（认不出要
 * 记成没判），这一份只答「landed 是谁」（认不出就退回旧行为）—— 失败语义不同，
 * 收在同一个函数里就要靠旗标分叉。
 *
 * @param {{env?: Record<string, string | undefined>, gitOrEmpty: (args: string[]) => string}} deps
 * @returns {string} 认不出给空串
 */
export function landedTipOf({ env = process.env, gitOrEmpty }) {
  const source = String(env["CNB_COMMIT"] ?? "").trim();
  const row = gitOrEmpty(["rev-list", "--parents", "-n", "1", "HEAD"]).trim();
  const parts = row.split(/\s+/).filter(Boolean);
  const head = parts[0] ?? "";
  const parents = parts.slice(1);
  /* 形态一：合成合并预览 —— 另一父就是目标分支那一侧。 */
  if (source !== "" && parents.length >= 2 && parents.includes(source)) {
    return parents.find((p) => p !== source) ?? "";
  }
  /* 形态二：PR 头检出 —— 平台给的目标 sha 就是目标侧的 tip。 */
  const target = String(env["CNB_PULL_REQUEST_TARGET_SHA"] ?? "").trim();
  if (target !== "" && source !== "" && head === source) {
    return target;
  }
  return "";
}
