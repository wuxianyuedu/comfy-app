#!/usr/bin/env node
/**
 * base-check.mjs — 「被门禁拦下时，先复算 master 基线」这件事的执行者
 * （规范 §13.6.2 第 1 步）。
 *
 * ── 为什么要有它 ──────────────────────────────────────────────────────
 *
 * `pre-commit` 拦的是**提交**，而 PR 在平台侧是 **squash 合并**、不跑本地钩子，
 * 且 ISSUE #623 之后**没有 CI 兜底**。两条合起来：**违规可以直接落进 `master`**，
 * 成为所有人接下来的基线。硬闸类（须为 0、没有基线文件可登记）落到主干之后，
 * **凡是从 `master` 分出的提交都被拦住**，包括与之无关的改动 —— 被拦的人第一
 * 反应是「我改坏了」。
 *
 * 规范 §13.6.2 把处置口径写得很清楚（先复算、再判断挡不挡路、修了要写清归属），
 * 但**这三步此前只靠人记得**：那段 `git worktree add … && node scripts/check-*.cjs
 * … && git worktree remove …` 写在文档与注释里，没有执行者。于是「这一条本身
 * 还没有机器判据」（§13.6.2 末段原话）。
 *
 * 本脚本把第 1 步变成一条命令：**把你被拦住的那条判据，在干净的上游提交上再跑一遍**，
 * 给出可归因的结论，并把碎片里要写的那句事实（哪个上游提交、命中几处）打出来。
 *
 * ── 第二条入口：合并前那一档（ISSUE #1591）───────────────────────────
 *
 * 上面那条是**事后**的（被拦下才知道）。而「最近又提交内容会导致 tsc 红」这件事的
 * 根子是**事前**那一跳没有人：平台侧 squash 合并**不跑本地钩子**（§13.6.2）、
 * 而 #623 之后**已无 CI 兜底**（§13.5.3）。于是「我的分支绿」→「`master` 绿」
 * 之间**没有任何判据**，违规可以直接落进主干 —— §13.6.2 末段那句
 * 「合并前跑一遍 `pnpm check:all`：这一条没有自动执行者」就是它。
 *
 * `--base` 补的就是那一跳，且**不新开一条通道**：它把「被拦下时复算一条」用的
 * 同一套事实（干净快照 + 五态归属）扩成一批 —— 面从 `.githooks/pre-commit` 的步骤
 * 里现算（`resolveMergeBatch`），所以不会漂；快照只建一次（50 条判据共用一份
 * `git worktree`，逐条建等于把同一个快照检十几遍）；快照里链上本检出的
 * `node_modules`（否则近一半判据会以「红」的形态报错）。
 *
 * **顺带的收益**：它不需要 CI、不花核时、零事件 —— 人点合并前跑一次，或在 PR 里
 * `@` 评审 NPC 唤起一轮（§13.5.4 的「按需召唤」那一层，不 `@` 就不跑）。
 *
 * ── 它判什么 ──────────────────────────────────────────────────────────
 *
 * 五态，各对应一个明确动作：
 *
 *   · `baseline-red`  —— 干净基线上**同样命中** ⇒ 别线的红，与你的改动无关。
 *     动作：挡路的（硬闸类）就地修掉，不挡路的按 §11.12 登记；**不许**为它放宽
 *     判据，也不许 `--no-verify`。
 *   · `yours`         —— 干净基线上**绿**、你的检出上红 ⇒ 你的改动引入的。
 *     动作：修你自己的代码，别去动基线。
 *   · `current-green` —— 你的检出上已经不红了 ⇒ 没什么可复算的（已修 / 判据只在
 *     特定输入面触发）。
 *   · `inconclusive`  —— 命令在其中一侧**没跑起来 / 没跑出结论** ⇒ 不构成证据。三条入口：
 *     ① 退出码 127（找不到模块 / 命令）；② **一条用例都没收集到**（`DID_NOT_RUN_SIGNATURES`，
 *     ISSUE #1652）：基线那一侧因依赖解析失败时，退出码是 1（vitest 收集失败 / Node 的
 *     `MODULE_NOT_FOUND`）—— 与「判据跑了且红」逐字同形，只读退出码必然读成
 *     `baseline-red`。最典型的成因是那条判据只存在**本检出未提交的改动**里：基线的
 *     worktree 是一个干净的上游快照，看不到工作区的未提交文件（这是正确语义，不是缺陷
 *     —— 本判据要复算的就是「干净的线上基线」）；③ **退出码 2**（ISSUE #2791）：判据
 *     跑了，但它按本仓三态口径自己答「这一跳没有结论」（前提不成立 / 取不到读数），
 *     而它自己的输出里通常逐字写着「不算绿也不算红」—— 过去 2 与 1 在代码层面逐字同权，
 *     于是这一格被报成 `baseline-red`，下一动作被指到「就地修或登记 `KNOWN_FAILED_FILES`」，
 *     而事实是什么都没判。三种入口都**不许**读成「别线的红」；③ 的下一动作还与 ①② 不同
 *     （①② 是"让命令能跑起来"，③ 是"清掉它点名的那个前置再复算"）。
 *   · `load-flake`    —— **两侧都红、且两侧的输出都是超时形态** ⇒ 高度疑似
 *     「机器太满」而不是代码（ISSUE #1641）。它既不是别线的红、也不是你的红，
 *     是这一刻机器的红 ⇒ **不照 `baseline-red` 的动作走**（那会把一次调度抖动
 *     登记进历史），而是先隔离复跑定性（`--no-file-parallelism`）。
 *     指纹见 `TIMEOUT_SIGNATURES`：**指纹不是结论**，命中只说明「值得再验一次」。
 *
 * **优先级**（`judge()` 逐条判的顺序，也是整批 `summarizeRows` 的档位高低）：
 *
 *     current-green > inconclusive > yours > load-flake > baseline-red
 *
 * 即：绿压过一切；「没跑出结论」压过一切红（127、「一条用例都没收集到」与退 **2** 都算）。
 *
 * ⚠️ 「`current-green` 压过一切」只在**被判的就是本地这棵树**时成立（ISSUE #3043）：
 * 平台 PR 建的是**合并态**（分支 ⊕ 目标分支），「本地绿 + 平台红」这一形下绿压不出证据 ——
 * 平台红的那格建的是另一棵树。`--merge-state` 把那棵树真量一遍（`evaluateMergeState()`），
 * 结论多一档 `merge-red`（红来自组合，不是基线的红、也不是本检出的红）；
 * 没给这个输入时行为与从前逐字一致。
 *
 * ── 第三条入口：Windows 上的 `pnpm exec …` 形态（ISSUE #1652 顺带）──────
 *
 * `pnpm` 在 Windows 上是 `.cmd` 垫片 —— Node 直接 spawn 它必然 `ENOENT` / `EINVAL`
 * （⇒ 127 ⇒ `inconclusive`）。这不算判错（它确实跑不起来），但话术里必须直接说出口，
 * 否则人以为是自己命令写错了。出路是**经唯一形态判据** `pnpmInvocation()`
 * （`runGate` → `resolveGateInvocation`）：它会选中 PowerShell 宿主的 `.ps1` 形态，
 * 找不到时给一条点名 `pnpm check:toolchain` 的可读出口。
 *
 * **不做的事**（都写进 §13.6.2 了）：不替你决定「挡不挡路」、不自动登记
 * `KNOWN_FAILED_FILES`、不自动改判据 —— 那是判断，本脚本只保证**事实**这一半可复算。
 *
 * ── 用法 ──────────────────────────────────────────────────────────────
 *
 *   node scripts/gates/base-check.mjs <门禁命令…>        # 复算（默认不清远端）
 *   node scripts/gates/base-check.mjs --fetch <门禁命令…> # 先 git fetch 再复算
 *   node scripts/gates/base-check.mjs --json <门禁命令…>  # 机器可读（碎片/脚本消费）
 *   node scripts/gates/base-check.mjs --keep <门禁命令…>  # 保留临时 worktree（人工排查）
 *
 * **合并前那一档**（ISSUE #1591）：
 *
 *   node scripts/gates/base-check.mjs --base               # 复算「钩子里那批全仓判据」
 *   node scripts/gates/base-check.mjs --base --json        # 机器可读（逐条给归属）
 *   node scripts/gates/base-check.mjs --base "tsc --noEmit" # 只复算点名的那几条
 *
 * `<门禁命令…>` 是**你被拦住的那一条**，按它在文档/钩子里的写法给，例如：
 *
 *   node scripts/gates/base-check.mjs check-ui-primitives
 *   node scripts/gates/base-check.mjs node scripts/gates/check-ui-primitives.cjs
 *   node scripts/gates/base-check.mjs pnpm exec vitest run tests/check-title-bar-clearance.test.ts
 *
 * 也支持「只给等宽标签」的简写：`.githooks/pre-commit` 里 `run "<标签>" <命令>`
 * 的标签可以直接当参数（脚本自己去钩子里查那条命令 —— 标签是唯一的，
 * 不抄第二份命令清单）。
 *
 * 退出码：`0` = 事实已复算（三态都算成功，结论在输出里）；`1` = 复算过程本身失败
 * （不是 git 检出 / 取不到上游引用 / 命令拼不出来）—— 与「判据红了」分开，
 * 因为后者是本脚本要**报告**的事实、不是它的失败。
 */
import path from "node:path";
import process from "node:process";

/* git 与 ref 层、钩子解析层、判决层各自拆成同目录模块（ISSUE #1811 拆 R5
 * 超限文件）：主文件只留编排与 CLI。下面**只 import 编排层真正用到的**，
 * 其余一律走 `export … from` —— 那两件事别混着写：一条 `import` 名单与一条
 * `export` 名单各抄一份「谁是公开面」，早晚会漂开（漂开时 tsc 报的是
 * 「未使用 import」，而它看起来像「清掉的死代码」）。 */
import {
  git,
  isGitCheckout,
  resolveAttributionRef,
  resolveMergeBaseRef,
} from "../base-check/git-ref.mjs";
import { resolveGateCommand, resolveMergeBatch } from "../base-check/hook-steps.mjs";
import { baseCheck, baseCheckMany, fail } from "./base-check-parts.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

export { removeTempDirQuietly } from "./base-check-parts.mjs";
export { baseCheck, baseCheckMany };

export {
  chooseAttribution,
  git,
  isGitCheckout,
  resolveAttributionRef,
  resolveMergeBaseRef,
  resolveUpstreamRef,
  ROOT,
} from "../base-check/git-ref.mjs";
export {
  commandTargetState,
  groupSteps,
  mayDecideOnCleanSnapshot,
  normalizeRun,
  PLATFORM_ONLY_IN_BASE,
  readHookSteps,
  resolveGateCommand,
  resolveMergeBatch,
  runGate,
  STAGED_TO_FULL_TREE,
  tokenize,
} from "../base-check/hook-steps.mjs";
export {
  isDidNotRunShaped,
  isTimeoutShaped,
  judge,
  judgeMergeState,
  nextSteps,
  runState,
} from "../base-check/verdict.mjs";

/**
 * 合并态那一档的报告打印（这一档有**自己的 JSON 形状**，不挤进 `--base` 那份契约）。
 *
 * @param {{json: boolean, summary: "current-green" | "inconclusive" | "merge-red", into: string, intoSha: string, headSha: string, rows: Array<{label: string, currentCode: number, mergeCode: number | null, verdict: string, didNotRun?: string, mergeOutputTail?: string}>}} input
 */
/* 依赖链接那一层在 `base-check/snapshot-link.mjs`（ISSUE #3043 拆出：本文件加合并态
 * 那一档后越过 900 行硬闸，而这一对自包含、有自己的用例）。re-export 保留：
 * `tests/base-check-snapshot-link.test.ts` 与碎片里引用的名字不变。 */
export { linkDependencies, unlinkDependencies } from "../base-check/snapshot-link.mjs";
/* 「没跑出结论」的**哪一侧、哪一种**是判决话术，实现在 verdict.mjs（ISSUE #3043 拆出，
 * 理由同上）。re-export 保留：tests 与 `reportMany` 引用的名字不变。 */
export { didNotRunSide } from "../base-check/verdict.mjs";
/* 整批结论 / 下一动作 / 合并态报告（ISSUE #4832 拆出：清理健壮性加上去后本文件
 * 第二次越过 900 行硬闸）。re-export 保留：tests 与碎片里引用的名字不变。 */
export { nextStepsMany, summarizeRows } from "../base-check/merge-state-report.mjs";

/**
 * `--merge-state` 与 `--merge-into` 旗标用法校验（纯函数，便于不起子进程钉死话术）。
 *
 * @param {{isBatch: boolean, mergeState: boolean, mergeInto: string | null}} input
 * @returns {string | null} 错误话术；`null` 表示用法合法。
 */
export function modeFlagError({ isBatch, mergeState, mergeInto }) {
  if (mergeState && isBatch) {
    return "--merge-state 只接单命令档；--base 那一批已经是合并语义，不需要它";
  }
  if (mergeInto !== null && !mergeState) {
    return "--merge-into 要跟 --merge-state 一起用（它只回答「合并态那棵树红不红」）";
  }
  if (mergeState && mergeInto === "") {
    return "--merge-into 后面要带一个 ref（例：--merge-into origin/master）";
  }
  return null;
}

/** @param {string[]} argv */
function main(argv) {
  /* `--merge-into <ref>` 是**值旗标**：它的值要从 argv 里摘出来，不能混进 args
   * （args 是要复算的命令本身，混进去会被当成命令的第一个词）。 */
  let mergeInto = null;
  /** @type {string[]} */
  const cleaned = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    if (a === undefined) {
      /* `noUncheckedIndexedAccess` 下的形状兜底：进程给不出这一位时没有词可摘。 */
      continue;
    }
    if (a === "--merge-into") {
      mergeInto = argv[i + 1] ?? "";
      i++;
      continue;
    }
    if (a.startsWith("--merge-into=")) {
      mergeInto = a.slice("--merge-into=".length);
      continue;
    }
    cleaned.push(a);
  }
  const args = cleaned.filter((a) => !a.startsWith("--"));
  const flags = new Set(cleaned.filter((a) => a.startsWith("--")));
  const JSON_OUT = flags.has("--json");

  const isBatch = flags.has("--base");
  /* `--merge-state`：只接**单命令档**（被拦下时复算那一条）。
   * `--base` 那一批问的是「并进去会不会红」，它的对象本来就是合并语义 ——
   * 把两档混在一条命令上只会让「哪一档在判哪棵树」说不清。
   * 旗标用法校验放在 git 探测之前：写错旗标不该还去起一条 git 进程。 */
  const flagError = modeFlagError({ isBatch, mergeState: flags.has("--merge-state"), mergeInto });
  if (flagError) {
    fail(flagError);
    return 1;
  }
  if (!isGitCheckout()) {
    fail("当前目录不是 git 检出 —— 没有「上游基线」可复算");
    return 1;
  }
  if (flags.has("--fetch")) {
    const f = git(["fetch", "--prune"]);
    if (!f.ok) {
      fail(`git fetch 失败（可去掉 --fetch 用现有引用复算）：${f.stderr}`);
      return 1;
    }
  }
  /* `--base`：**合并前**那一档（空参数 = 「这次 PR 准备并的那一批」）。
   * 与「被拦下时复算一条」共用同一套事实与话术，只是面从一条变成一批。
   * 连**基线引用**都是两个问题：这一档要「并进去会不会红」⇒ 只认主干；
   * 事后那一档要「这红是不是本来就有的」⇒ 也优先主干，只有当主干与 HEAD 同义时
   * 才退回 `@{u}` 那套候选（理由与实测见 `resolveAttributionRef`）。 */
  const mergeStateMode = flags.has("--merge-state");
  /** 事后复算（单命令档）那条给 `{ref, why}`：基线该取主干还是 `@{u}` 是有条件的，
   *  而**选了哪一条**必须说出口 —— 不然一份写着 `origin/<自己的分支>` 的报告读起来
   *  像「与主干比过」，实际是拿自己跟自己比。
   *  `--merge-state` 在本检出全绿时只量「分支 ⊕ 目标」那棵树，不需要基线归因；
   *  只有回落到五态归因（本检出不绿）时才在 evaluateMergeState 里补解析，省掉
   *  每次合并态复算白起的几条 git 进程。 */
  const attribution = isBatch || mergeStateMode ? null : resolveAttributionRef();
  const ref = isBatch ? resolveMergeBaseRef() : mergeStateMode ? null : (attribution?.ref ?? null);
  if (!isBatch && !mergeStateMode && !ref) {
    fail("取不到上游 master 引用 —— 先 `git fetch`（或确认克隆带了远端分支）再复算");
    return 1;
  }
  if (isBatch && !ref) {
    fail("取不到要并进去的那条（各 remote 的 master / 本地 master）—— 先 `git fetch` 再复算");
    return 1;
  }
  if (attribution?.why) {
    writeStdout(`[base-check] ${attribution.why}\n`);
  }
  const base = isBatch ? resolveMergeBatch(args, undefined, ref) : null;
  if (base && !base.ok) {
    fail(base.error);
    return 1;
  }
  if (base && ref) {
    return baseCheckMany({
      commands: base.commands,
      ref,
      keep: flags.has("--keep"),
      json: JSON_OUT,
    });
  }
  const resolved = resolveGateCommand(args);
  if (!resolved.ok) {
    fail(resolved.error);
    return 1;
  }
  return baseCheck({
    argv: resolved.argv,
    label: resolved.label,
    ref,
    keep: flags.has("--keep"),
    json: JSON_OUT,
    mergeState: flags.has("--merge-state") ? { into: mergeInto ?? "origin/master" } : null,
  });
}

/* 只在被直接执行时跑 main（被 import 时只暴露纯函数给用例）。 */
if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  process.exit(main(scriptArgs()));
}
