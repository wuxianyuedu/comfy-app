import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { performance } from "node:perf_hooks";
import { git, ROOT } from "../base-check/git-ref.mjs";
import { runGate } from "../base-check/hook-steps.mjs";
import {
  nextStepsMany,
  printMergeStateReport,
  summarizeRows,
} from "../base-check/merge-state-report.mjs";
import { didNotRunSide, judge, judgeMergeState, nextSteps } from "../base-check/verdict.mjs";
import { linkDependencies, unlinkDependencies } from "../base-check/snapshot-link.mjs";
import { snapshotArgvResolver } from "../base-check/snapshot-argv.mjs";

/**
 * 同步退让等待（一次性 CLI，阻塞无害；Atomics.wait 在 Node 主线程可用）。
 * @param {number} ms
 */
export function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * 临时目录清理：Windows 上杀软 / 索引器 / 残留句柄会让 `rmSync` 偶发 `EPERM`
 * （相关记录现场：44 条判据全部跑完、结论已算出，清理这一下抛错把整趟
 * 复算吞成「没跑成」）。这里做**有限次退让重试**；仍失败则记一条警告读数、
 * **不抛** —— 清理成败不参与判决，调用方（`baseCheck` 的 `finally`）拿到的
 * 永远是已算完的复算结论，残留目录由读数指给人工去删。
 * @param {string} dir
 * @param {{ attempts?: number, baseDelayMs?: number }} [options]
 * @returns {boolean} 是否清理成功（含目录本就不存在）。
 */
export function removeTempDirQuietly(dir, { attempts = 4, baseDelayMs = 250 } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return true;
    } catch (error) {
      if (attempt >= attempts) {
        process.stderr.write(
          `[base-check] 临时目录清理失败（不影响复算结论），请手工删除：${dir}\n` +
            `[base-check] 最后一次错误：${error instanceof Error ? error.message : String(error)}\n`,
        );
        return false;
      }
      sleepSync(baseDelayMs * 2 ** (attempt - 1));
    }
  }
  return false;
}

/**
 * 复算一次（编排本体）。
 *
 * 临时 worktree 建在系统临时目录（**不在仓库旁边**）：§13.6.2 的示例写
 * `../.wt-base-check`，那会把 worktree 留在仓库的父目录里，忘记删就永久占位
 * （而且会被某些工具的目录遍历扫到）。放 `os.tmpdir()` 下不会有这个问题。
 *
 * @param {{argv: string[], label: string, ref: string, keep?: boolean, json?: boolean, mergeState?: {into: string} | null}} input
 *   （`mergeState` 是 `--merge-state` 那一档的输入：`into` 是合并目标 ref。只接
 *   单命令档；给它的那一跑问的是「分支 ⊕ 目标」那棵树，见 `evaluateMergeState()`。）
 * @returns {number} 退出码（0 = 事实已复算；1 = 复算过程失败）
 */
export function baseCheck({ argv, label, ref, keep = false, json = false, mergeState = null }) {
  /* `--merge-state`（相关记录）：本检出绿、平台红的现场要量的是**合并态**那棵树
   * （分支 ⊕ 目标分支），不是本地这棵。它接在单命令档上：本地有红的现场五态归因
   * 已经够用，只有「本地全绿」才轮得到第三种树。 */
  if (mergeState) {
    return evaluateMergeState({
      commands: [{ argv, label }],
      into: mergeState.into,
      ref,
      keep,
      json,
    });
  }
  return baseCheckMany({
    commands: [{ argv, label }],
    ref,
    keep,
    json,
    /* 单命令档的输出形状是**既有契约**（`--json` 的三个字段被用例与碎片里的
     * 那句事实引用着）：一批那条入口给的是行表，这一档仍给
     * `{label, verdict, currentCode, baseCode, commit}`。 */
    shape: "single",
  });
}

/**
 * 在**干净的上游快照**上跑一组命令（`baseCheck` 的单命令档是它的一个特例）。
 *
 * 为什么要把「建/收临时 worktree」从单命令那档里提出来：合并前的复算面不是一条判据，
 * 而是**门禁里所有硬闸类**（tsc / eslint / 结构硬规则 / 棘轮…）。每条命令各建一次
 * worktree 等于把同一个快照 `git worktree add` 十几遍 —— 而 `git worktree add` 的
 * 代价随检出大小走（本仓库实测每条命令一次是分钟量级）。这里一次建、多条命令共用，
 * 收尾仍然一次。
 *
 * 四种情形（`summary` 逐字对应）：
 *   · 全部绿 ⇒ `base-green`（上游基线干净，这一批没有要复算的事实）；
 *   · 任一条**没跑出结论**（127 / 退 2 / 一条用例都没收集到）⇒ `inconclusive`，且**整批**
 *     不构成证据 —— 127 与「跑了且红」在退出码上同形（Node 的 `MODULE_NOT_FOUND` 也是 1），
 *     而退 **2** 与退 1 只差一个码位（相关记录）：拿它们当「别线的红」是把人往错方向送；
 *   · 有红、且红的那些在基线上**同样命中** ⇒ `baseline-red`（别线的红，逐条列出）；
 *   · 有红、但基线上绿 ⇒ `yours`（本检出的红）。
 *
 *   `onTiming` 是**可选的逐格计时回调**（相关记录）：本检出每条门、快照建树、快照侧每条门
 *   各回调一次（`label` 带「本检出:/快照:」前缀区分两侧，快照建树单独一格）。只记账、
 *   不参与任何判决 —— 不给就是没有这一格，行为与改动前逐字一致。
 * @param {{commands: Array<{argv: string[], label: string, baseSide?: boolean}>, ref: string, keep?: boolean, json?: boolean, shape?: "single" | "batch", onTiming?: (label: string, ms: number) => void, onProgress?: (label: string, index: number, count: number) => void}} input
 * @returns {number} 退出码（0 = 事实已复算；1 = 复算过程失败）
 */
export function baseCheckMany({
  commands,
  ref,
  keep = false,
  json = false,
  shape = "batch",
  onTiming = undefined,
  onProgress = undefined,
}) {
  /* 本检出那一侧：**先跑、先收**（不建 worktree 就能判掉的情形不付这笔 —— 同
   * `baseCheck` 的旧口径）。 */
  /** @type {Array<{code: number, output: string}>} */
  const current = [];
  for (const [i, c] of commands.entries()) {
    onProgress?.(`本检出:${c.label}`, i + 1, commands.length);
    const t0 = performance.now();
    current.push(runGate(c.argv, ROOT));
    onTiming?.(`本检出:${c.label}`, performance.now() - t0);
  }
  if (current.every((r) => r.code === 0)) {
    return reportMany(
      {
        ref,
        /* 「本检出全绿」这件事本身有两种读法（已修 / 判据只在别的输入面触发），
         * 由 `nextSteps` 按 `current-green` 的话术说 —— 与单命令档同一个词，
         * 免得同一个事实在两条入口上说成两回事。 */
        summary: "current-green",
        rows: commands.map((c, i) => ({
          label: c.label,
          currentCode: current[i]?.code ?? 127,
          baseCode: null,
        })),
      },
      { json, shape },
    );
  }

  /** 本次尝试过的候选目录（成功那个是 worktree，其余都只是空目录）—— 收尾一律清。 */
  const attempts = [];
  let worktreePath = null;
  /** 本检出 `node_modules` 链进快照的那个 reparse point（见 `linkDependencies`）。 */
  let dependencyLink = null;
  try {
    // `--detach` 是必须的：上游 ref 是 remote-tracking 分支，直接 checkout 会
    // 让 git 拒绝（「already checked out」/ 进不了分离态）。复核只需一个只读快照。
    //
    // **建一次、失败了换一个目录再建一次**：这一层在并发跑门禁时是环境噪声的受害者
    // （实测 `.git/index: index file open failed: Not a directory`，见 `GIT_ENV_DENY`
    // 那段）。两次都失败才是真失败 —— 不许把它读成「复算不出结论」。
    const snapshotT0 = performance.now();
    for (let attempt = 0; attempt < 2 && !worktreePath; attempt++) {
      const candidate = fs.mkdtempSync(path.join(os.tmpdir(), "comfy-base-check-"));
      attempts.push(candidate);
      // `mkdtempSync` 建出的目录必须为空，而 `git worktree add` 要求目标**不存在**。
      // 删除偶发 EPERM 也不放弃：还有第二个候选（相关记录同族的清理健壮性）。
      removeTempDirQuietly(candidate);
      const add = git(["worktree", "add", "--detach", candidate, ref]);
      if (add.ok) {
        worktreePath = candidate;
      } else if (attempt === 1) {
        fail(`建临时 worktree 失败（${ref}）：${add.stderr}`);
        return 1;
      }
    }
    if (!worktreePath) {
      /* 循环保证到不了这里（两次都失败已在上面的 `attempt === 1` 分支 return 1）——
       * 显式收口只是让类型收窄，不是判据。 */
      fail(`建临时 worktree 失败（${ref}）：两次都没成功`);
      return 1;
    }
    /* 快照里**没有 `node_modules`**（`git worktree` 只检出受版本控制的文件），
     * 而这一批里有近一半判据要它 —— tsc / eslint / 走 TS AST 的那几条。
     * 缺了它的表现是**最坏的一种**：`Cannot find module 'typescript'` 退出 1，
     * 与「判据跑了且红」逐字同形（`commandTargetState` 只认得 `node <相对路径>`
     * 那一形态，`pnpm exec` 的目标在文件系统上不存在）。实测漏这一手时，
     * `--base` 全批里有 9 条这样「红」着报出来。
     *
     * 处置：把本检出的 `node_modules` **符号链接**进快照。方向是只读那一侧
     * （判据在快照里跑，不写依赖树），而 pnpm 自己的 `node_modules/<pkg>` 本来就
     * 是指向 store 的链接 —— 这一手不改变任何既有语义，只是让快照看得见依赖。
     * 刻意**不**用 `cp`：那是把依赖树整份复制（本仓库实测 GB 量级），而它每次
     * 复算都要付一遍。 */
    dependencyLink = linkDependencies(ROOT, worktreePath);
    onTiming?.("快照建树(worktree add + 链依赖)", performance.now() - snapshotT0);
    const commit = git(["rev-parse", "--short", "HEAD"], worktreePath).stdout;

    const rows = [];
    for (const [i, c] of commands.entries()) {
      const cur = current[i]?.code ?? 127;
      onProgress?.(`快照:${c.label}`, i + 1, commands.length);
      /* `baseSide: false` ⇒ **不在快照上跑**（理由见 `CHAINED_STEPS` 那条注释）：
       * 它的 `baseCode` 记 `null`（= 未跑），判决只看本检出那一侧。 */
      const baseT0 = performance.now();
      const base =
        c.baseSide === false
          ? null
          : runGate(snapshotArgvResolver(worktreePath)(c.label, c.argv), worktreePath);
      if (base !== null) {
        onTiming?.(`快照:${c.label}`, performance.now() - baseT0);
      }
      /* 两侧的输出都要传给 `judge`：`load-flake` 那一档看的正是「两边是不是**都**
       * 超时形态」—— 本检出那一次的输出原本只在 `current` 里躺着、判完就丢，
       * 于是这一档在 `--base` 这一批里判不出来（相关记录）。 */
      const curOutput = current[i]?.output;
      const baseOutput = base === null ? undefined : base.output;
      /* `load-flake` 那一档要看**两侧**的输出，而 `summarizeRows` 会把整批再判
       * 一遍（它只看「这一行是不是超时形态」，不看上一轮的 `verdict`）—— 所以
       * 两份输出都要落进行里，不能只在 `judge()` 那一次调用里传一下就丢。
       * `output` 是**本检出**这一次的全文：行里已经有 `baseOutputTail`（末 20 行），
       * 但本检出那一侧此前一个字都没留（相关记录）。 */
      const rowVerdict = judge({
        currentCode: cur,
        baseCode: base === null ? null : base.code,
        currentOutput: curOutput,
        baseOutput,
      });
      rows.push({
        label: c.label,
        currentCode: cur,
        baseCode: base === null ? null : base.code,
        /* `base === null` ⇒ 这一条只在单侧跑（`baseSide: false`）：`judge` 认得
         * `null`，把它读成 `yours`（「没比较过」不是「别线上也红」）。 */
        verdict: rowVerdict,
        ...(curOutput ? { output: curOutput } : {}),
        ...(baseOutput ? { baseOutput } : {}),
        /* 127 与「一条用例都没收集到」在退出码上是同形的，行里只看得见那个数字 ——
         * 所以把「哪一侧、为什么」写进行里（相关记录），报告才能直接点名，
         * 而不是让人自己去翻 `baseOutputTail`。 */
        ...(rowVerdict === "inconclusive"
          ? { didNotRun: didNotRunSide({ cur, curOutput, base, baseOutput }) }
          : {}),
        ...(base && base.code !== 0 ? { baseOutputTail: tail(base.output) } : {}),
      });
    }
    return reportMany({ ref, commit, summary: summarizeRows(rows), rows }, { json, shape });
  } finally {
    /* 未成为 worktree 的候选目录（建失败那一次留下的空目录）直接删。
     * 清理一律走「退让重试 + 失败只记读数」（相关记录）：判决已在 try 里算完，
     * 清理再抛错就会把「44 条判据的结论」吞成「复算没跑成」。 */
    for (const candidate of attempts) {
      if (candidate !== worktreePath) {
        removeTempDirQuietly(candidate);
      }
    }
    if (worktreePath && !keep) {
      /* 顺序要紧：**先摘掉那条指回本检出 `node_modules` 的链接**，再让 git 摘登记。
       * 两个清理动作在 Windows 上都会**穿 junction 走进目标目录**逐个删，而目标就是
       * 调用者的工作树 —— 实测一次 `git worktree remove --force` 之后，主树的
       * `node_modules/.bin` 连根上的受版本控制文件一起没了（复算工具销毁了它正在
       * 复算的那棵树）。摘不掉就**不摘 worktree**：宁可留下一个临时目录并说清楚，
       * 也不拿销毁工作树换一次复算的整洁。 */
      const linkGone = unlinkDependencies(dependencyLink);
      if (dependencyLink && !linkGone) {
        process.stderr.write(
          "[base-check] 快照里的 node_modules 链接没摘掉 —— **跳过 worktree 清理**：" +
            "继续删会穿链接删进本检出。请手工删除这个目录：" +
            `${worktreePath}\n`,
        );
      } else {
        // 先让 git 摘掉登记，再兜底 rm —— `git worktree remove` 在目录已被删时
        // 会失败，所以两条都要（顺序不能反）。两步的失败都只记读数、不改判决
        //（相关记录：EPERM 崩在清理段会把结论吞成「没跑成」）。
        try {
          git(["worktree", "remove", "--force", worktreePath]);
        } catch (error) {
          process.stderr.write(
            `[base-check] git worktree remove 失败（不影响复算结论），目录与登记请人工核对：` +
              `${worktreePath} · ${error instanceof Error ? error.message : String(error)}\n`,
          );
        }
        removeTempDirQuietly(worktreePath);
      }
    } else if (worktreePath) {
      process.stdout.write(`[base-check] 保留临时 worktree：${worktreePath}\n`);
    }
  }
}

/**
 * 合并态复算（`--merge-state`，相关记录）—— 本检出绿、平台红的现场要量的**第三种树**。
 *
 * 平台 PR 建的是**合并态**（分支 ⊕ 目标分支），而 `baseCheckMany` 的短路在「本检出全绿」
 * 时给 `current-green`（「无需复算」）—— 那句话的隐含前提是「本地这棵树就是被判的那棵树」，
 * 合并态恰恰不是。这里把那棵树真建出来量一遍：临时 worktree 落在 `into` 上，
 * `git merge --no-commit --no-ff <HEAD>` 合出「分支 ⊕ 目标」的工作树与索引
 * （与平台合并预览同一内容；不加 `--no-ff` 会被快进吞掉本分支），然后跑同一组命令。
 *
 * 判决走 `judgeMergeState()`（三档：current-green **带证据** / merge-red / inconclusive）；
 * 冲突建不出树 ⇒ 整档 `inconclusive` 并点名冲突面 —— 平台同样解不动（那一形 PR 不派生 CI）。
 *
 * 本地有红的现场不进这一档：退回 `baseCheckMany` 的五态归因（那条路早就能回答「谁的红」）。
 *
 * @param {{commands: Array<{argv: string[], label: string}>, into: string, ref: string, keep?: boolean, json?: boolean}} input
 * @returns {number} 退出码（0 = 事实已复算；1 = 复算过程失败）
 */
export function evaluateMergeState({ commands, into, ref, keep = false, json = false }) {
  /* 本检出那一侧：先跑、先收（与 `baseCheckMany` 同口径）。 */
  /** @type {Array<{code: number, output: string}>} */
  const current = [];
  for (const c of commands) {
    current.push(runGate(c.argv, ROOT));
  }
  if (!current.every((r) => r.code === 0)) {
    return baseCheckMany({ commands, ref, keep, json, shape: "single" });
  }
  const headSha = git(["rev-parse", "HEAD"]).stdout;
  const intoSha = git(["rev-parse", "--verify", "--quiet", into]).stdout;
  if (!headSha || !intoSha) {
    fail(
      `取不到合并态的两端（HEAD=${headSha || "无"}，${into}=${intoSha || "无"}）—— ` +
        "先 `git fetch`，或用 `--merge-into <ref>` 点名另一条目标 ref",
    );
    return 1;
  }
  process.stdout.write(
    `[base-check] 合并态：本检出绿（${commands.length} 条），复算跑在 ` +
      `${into}@${intoSha.slice(0, 8)} ⊕ HEAD ${headSha.slice(0, 8)} 这棵树上 —— ` +
      "本地绿证明不了它绿（相关记录）\n",
  );
  /** @type {string[]} */
  const attempts = [];
  let worktreePath = null;
  let dependencyLink = null;
  try {
    for (let attempt = 0; attempt < 2 && !worktreePath; attempt++) {
      const candidate = fs.mkdtempSync(path.join(os.tmpdir(), "comfy-base-check-merge-"));
      attempts.push(candidate);
      fs.rmSync(candidate, { recursive: true, force: true });
      const add = git(["worktree", "add", "--detach", candidate, intoSha]);
      if (add.ok) {
        worktreePath = candidate;
      } else if (attempt === 1) {
        fail(`建合并态 worktree 失败（${into}@${intoSha.slice(0, 8)}）：${add.stderr}`);
        return 1;
      }
    }
    if (!worktreePath) {
      /* 循环保证到不了这里（两次都失败已在上面的 `attempt === 1` 分支 return 1）——
       * 显式收口与 `baseCheckMany` 同一个用途：让类型收窄，不是判据。 */
      fail(`建合并态 worktree 失败（${into}@${intoSha.slice(0, 8)}）：两次都没成功`);
      return 1;
    }
    dependencyLink = linkDependencies(ROOT, worktreePath);
    /* `--no-commit`：要的是「合并后的树」，不是一笔合并提交 —— 停在提交之前，
     * 工作树与索引已经是那棵树，跑判据足够。 */
    const merge = git(["merge", "--no-commit", "--no-ff", headSha], worktreePath);
    if (!merge.ok) {
      const conflicts = git(
        ["-c", "core.quotePath=false", "diff", "--name-only", "--diff-filter=U"],
        worktreePath,
      ).stdout;
      const conflictFiles = conflicts.split("\n").filter(Boolean);
      const conflictList = `${conflictFiles.slice(0, 5).join("、")}${conflictFiles.length > 5 ? " …" : ""}`;
      const why =
        conflictFiles.length > 0
          ? `与 ${into} 有冲突（${conflictFiles.length} 份）：${conflictList}`
          : `git merge 失败：${tail(merge.stderr, 5)}`;
      process.stdout.write(`[base-check] 合并态建不出来 —— ${why}\n`);
      printMergeStateReport({
        json,
        summary: "inconclusive",
        into,
        intoSha,
        headSha,
        rows: commands.map((c, i) => ({
          label: c.label,
          currentCode: current[i]?.code ?? 0,
          mergeCode: null,
          verdict: "inconclusive",
          didNotRun: why,
        })),
      });
      return 0;
    }
    const rows = [];
    for (const [i, c] of commands.entries()) {
      const run = runGate(snapshotArgvResolver(worktreePath)(c.label, c.argv), worktreePath);
      const verdict = judgeMergeState({
        currentCode: current[i]?.code ?? 0,
        mergeCode: run.code,
        mergeOutput: run.output,
      });
      rows.push({
        label: c.label,
        currentCode: current[i]?.code ?? 0,
        mergeCode: run.code,
        verdict,
        ...(run.code === 0 ? {} : { mergeOutputTail: tail(run.output) }),
        ...(verdict === "inconclusive"
          ? {
              didNotRun: didNotRunSide({
                cur: current[i]?.code ?? 0,
                curOutput: current[i]?.output,
                base: run,
                baseOutput: run.output,
              }),
            }
          : {}),
      });
    }
    const summary = rows.some((r) => r.verdict === "inconclusive")
      ? "inconclusive"
      : rows.some((r) => r.verdict === "merge-red")
        ? "merge-red"
        : "current-green";
    printMergeStateReport({ json, summary, into, intoSha, headSha, rows });
    return 0;
  } finally {
    for (const candidate of attempts) {
      if (candidate !== worktreePath) {
        fs.rmSync(candidate, { recursive: true, force: true });
      }
    }
    if (worktreePath && !keep) {
      /* 顺序与 `baseCheckMany` 同一条铁律：先摘 node_modules 链接再摘登记 ——
       * `git worktree remove --force` 会穿 junction 删进本检出（那次实测连根拔了
       * 主树的 node_modules）。摘不掉链接就跳过清理并点名，不拿工作树换整洁。 */
      const linkGone = unlinkDependencies(dependencyLink);
      if (dependencyLink && !linkGone) {
        process.stderr.write(
          "[base-check] 快照里的 node_modules 链接没摘掉 —— **跳过 worktree 清理**：" +
            `继续删会穿链接删进本检出。请手工删除这个目录：${worktreePath}\n`,
        );
      } else {
        /* 合并失败的那一档树上有 MERGE_HEAD / 未合并条目，先 abort（失败忽略）再摘。 */
        git(["merge", "--abort"], worktreePath);
        git(["worktree", "remove", "--force", worktreePath]);
        fs.rmSync(worktreePath, { recursive: true, force: true });
      }
    } else if (worktreePath) {
      process.stdout.write(`[base-check] 保留临时 worktree：${worktreePath}\n`);
    }
  }
}

/**
 * 输出末 N 行（红线常在末尾；全量输出会把结论挤出屏幕）。
 *
 * @param {unknown} text
 * @param {number} [lines]
 * @returns {string}
 */
export function tail(text, lines = 20) {
  const all = String(text ?? "")
    .trimEnd()
    .split("\n");
  return all.slice(-lines).join("\n");
}

/**
 * 复算过程本身失败（与「判据红了」分开）。
 *
 * @param {unknown} message
 */
export function fail(message) {
  process.stderr.write(`[base-check] ${message}\n`);
}

/**
 * 一**批**判据的结论打印（`--base` 那条入口）。
 *
 * 逐行列出「本检出码 / 基线码 / 归属」，再给整批的下一动作 —— 合并前要看的是
 * 「这一批里哪几条会挡路、其中哪几条不是我的」，而不是每一条各自的散文。
 *
 * @param {{ref: string, commit?: string, summary: "current-green" | "inconclusive" | "baseline-red" | "yours" | "load-flake", rows: Array<{label: string, currentCode: number, baseCode: number | null, verdict?: string, didNotRun?: string, baseOutputTail?: string}>}} result
 * @param {{json: boolean, shape?: "single" | "batch"}} opts
 * @returns {number}
 */
export function reportMany(result, { json, shape = "batch" }) {
  const { ref, commit, summary, rows } = result;
  /* 单命令档：形状与 `baseCheck` 的既有契约逐字一致（见调用点那条注释）。 */
  if (shape === "single") {
    const only = rows[0] ?? {
      label: "（空）",
      currentCode: 127,
      baseCode: null,
    };
    const single = {
      label: only.label,
      ref,
      verdict: summary,
      currentCode: only.currentCode,
      baseCode: only.baseCode,
      ...(commit ? { commit } : {}),
      ...(only.didNotRun ? { didNotRun: only.didNotRun } : {}),
      ...(only.baseOutputTail ? { baseOutputTail: only.baseOutputTail } : {}),
    };
    if (json) {
      process.stdout.write(`${JSON.stringify(single, null, 2)}\n`);
      return 0;
    }
    process.stdout.write(`[base-check] 判据：${single.label}\n`);
    process.stdout.write(
      `[base-check] 结论：${single.verdict}` +
        `（本检出 ${single.currentCode}，${ref}${commit ? ` @ ${commit}` : ""} ${
          single.baseCode ?? "未跑"
        }）\n`,
    );
    if (only.didNotRun) {
      process.stdout.write(`[base-check] 没跑出结论：${only.didNotRun}\n`);
    }
    if (only.baseOutputTail) {
      process.stdout.write(`[base-check] 基线那次输出的末尾：\n`);
      process.stdout.write(
        `${only.baseOutputTail
          .split("\n")
          .map((l) => `    ${l}`)
          .join("\n")}\n`,
      );
    }
    for (const line of nextSteps(single.verdict, { ref })) {
      process.stdout.write(`[base-check] ${line}\n`);
    }
    return 0;
  }
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }
  const reds = rows.filter((r) => r.currentCode !== 0);
  process.stdout.write(
    `[base-check] 合并前复算：${rows.length} 条判据 —— ` +
      `红 ${reds.length} 条（基线 ${ref}${commit ? ` @ ${commit}` : ""}）\n`,
  );
  for (const r of rows) {
    const mark = r.currentCode === 0 ? "绿" : (r.verdict ?? "红");
    process.stdout.write(
      `  · ${mark}  ${r.label}（本检出 ${r.currentCode} / 基线 ${r.baseCode ?? "未跑"}）\n`,
    );
    /* 「没跑出结论」的三种形态在退出码上同形（127 / 收集不到 / 判据自己退 2），
     * 只有码位与输出里的指纹分得开 —— 而这一行决定了人是去修代码、去查环境，
     * 还是去清它点名的那个前置（相关记录与相关记录）。 */
    if (r.didNotRun) {
      process.stdout.write(`      ↳ 没跑出结论：${r.didNotRun}\n`);
    }
  }
  process.stdout.write(`[base-check] 结论：${summary}\n`);
  for (const line of nextStepsMany(summary, reds, { ref })) {
    process.stdout.write(`[base-check] ${line}\n`);
  }
  /* 基线那次输出的末尾只对**红的**那几条打（全绿时打出来只会把结论挤出屏幕，
   * 同 `tail()` 那条理由）。 */
  for (const r of reds) {
    if (!r.baseOutputTail) {
      continue;
    }
    process.stdout.write(`[base-check] 「${r.label}」基线输出末尾：\n`);
    process.stdout.write(
      `${r.baseOutputTail
        .split("\n")
        .map((l) => `    ${l}`)
        .join("\n")}\n`,
    );
  }
  return 0;
}
