#!/usr/bin/env node
/**
 * ship-merge-state.mjs —— 阶段 0 的**合并态复算**（ISSUE #5560）：
 * 「一处登记、人人改同一行」的那几份清单，在 `git merge` 之后会不会红 ——
 * 在本地就量出来，而不是等平台合成的合并态告诉人。
 *
 * ## 立案现场（#5548）
 *
 * 并行两支各改 `scripts/gates/.ts-nocheck-baseline.json`，合到一起之后本仓的
 * 那张台账「对不对」只有 CI 回答得了：本地把 `origin/master` 并进源分支得到的那棵树，
 * `check-ts-nocheck-ledger.cjs` 退 0、台账与源分支逐字节相同；而平台合成的合并态
 * `804bcc20` 上同一份判据红在「台账是旧的」。原因不是哪边写错了，是这类清单的每一格
 * 都是「路径 ⇄ 分类 ⇄ 理由」的三元组 —— 两边在**文本**上不冲突、在**语义**上互相
 * 撤销时，git 一声不响。
 *
 * 同样的问题对任何「一处登记、人人改同一行」的清单都成立，所以判据面按脚本名登记
 * （`MERGE_STATE_GATES`），不按「那个 JSON 长什么样」登记。
 *
 * ## 形状：只取清单、造合并态、跑**既有判据**
 *
 *   · 树：`git merge-tree --write-tree <base> HEAD` —— 只读，不建 worktree、不动工作区、
 *     不动暂存区、不写任何 ref、没有清理动作要做（与 `ship-stage.mjs` 的冲突面探测同一手）；
 *   · 面：只把**这一簇登记的清单**从合并树里取出来覆盖到一份临时快照上（其余文件按
 *     `base` 侧取，见下），判据自己扫源码算事实那一半仍然成立；
 *   · 结论：红不红只看判据自己的退出码（硬规则 28 红线 ③：不另立判定）。
 *
 * **刻意不量 HEAD 那一侧**：本地树「绿」正是 #5548 骗人的那个读数 —— 拿它做对照
 * 只会把「本检出绿的判据」全拉进来，把那 5 秒换成「说了等于没说」。这一格只回答
 * 一个问题：**合并态下这几份判据红不红**。
 *
 * ## 退出码与「不许冒充结论」
 *
 * `red` ⇒ 阶段 0 落 RED 停手（与 D0 预跑同权：这是提交钩子看不见、只有平台看得见的红）；
 * `ok` ⇒ 绿；`unmeasurable` ⇒ **没结论**（老 git 没有 `--write-tree` / 基线取不到 /
 * 合并冲突建不出树 / 快照装配失败），落「没跑起来」家族，**不念成红、也不念成绿**。
 *
 * @module scripts/ship/ship-merge-state — 合并态复算（取清单 + 跑判据 + 读数排版）
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { runGateStep } from "../lib/proc.mjs";
import { removeTreeWithRetry } from "../lib/rm-tree.mjs";
import { mergeStateVerdict } from "./ship-preflight-parts.mjs";

/**
 * 一次外部命令的最小形状（与 `ship-exec.mjs` 的 `ExecResult` / 装配层那把 `run` 同一形）。
 * 收成一个本地类型是为了让「这里只要 `status` / `stdout` / `stdoutBytes`」这句话写在
 * 一处 —— 调用方（装配层的 `run`、用例里的假执行者）不必逐字对上同一个 JSDoc 选项表。
 *
 * @typedef {(cmd: string, args: string[], opts?: {encoding?: "utf8" | "buffer"}) => {
 *   status: number, stdout: string, stderr?: string, error?: string | null,
 *   stdoutBytes?: Buffer,
 * }} RunLike
 */

/**
 * 判据面：**只有「判据 + 它读的那几份清单」都登记在案**的那几条才进得来。
 *
 * 入表条件（三条缺一不可）：
 *   ① 判据判的是一份**一处登记、人人改同一行**的清单 —— 并行分支在它上面
 *      「文本不冲突、语义互相撤销」时，git 不会红；
 *   ② 判据**纯读文件**（不起子进程、不摸网络、秒级）—— 这一格每轮 ship 都要跑；
 *   ③ 判据的位置与读法**实测过**（`tests/ship-merge-state.test.ts` 钉住路径存在
 *      与「源码里确实读这个路径」），不靠印象登记。
 *
 * `reads` 是判据会读的清单（相对仓库根）。**判据本体与判据自己的扫描面不进快照**：
 * 它们在合并态里的版本由 `base` 那一侧给 —— 这一格问的是「合并之后的清单对不对」，
 * 不是「合并之后的判据对不对」（后者是 `base-check --merge-state` 的事）。
 *
 * @type {ReadonlyArray<{script: string, label: string, reads: string[]}>}
 */
export const MERGE_STATE_GATES = [
  {
    script: "scripts/gates/check-ts-nocheck-ledger.cjs",
    label: "`@ts-nocheck` 台账",
    reads: ["scripts/gates/.ts-nocheck-baseline.json"],
  },
  {
    script: "scripts/gates/check-gate-thresholds.cjs",
    label: "判据自身的数值 ⇄ 账",
    reads: ["scripts/gates/.gate-thresholds.json"],
  },
];

/**
 * 判据要不要在这一轮跑（纯函数，用例直接钉）。
 *
 * 跳过条件只留「没有对象」那一类：`--dry-run` 只念计划、取不到基线 ⇒ 无树可造。
 * 依赖没装**不跳**：这一簇判据是 `node` + `fs` 的静态脚本，不起 vitest、不碰
 * `node_modules`；拿「依赖没装」跳过它等于把 #5548 那一形留在原地。
 *
 * @param {{dryRun: boolean, baseRef: string | null}} input
 * @returns {{run: boolean, why: string | null}}
 */
export function decideMergeStateRecheck({ dryRun, baseRef }) {
  if (dryRun) {
    return { run: false, why: "--dry-run 只念计划（复算的结论留给真跑）" };
  }
  if (!baseRef) {
    return { run: false, why: "取不到合并态的基线（上游不存在）⇒ 没有树可造" };
  }
  return { run: true, why: null };
}

/**
 * 造合并态树（`git merge-tree --write-tree`）。
 *
 * 退码的真实形状（实测，git 2.39）：**0 = 干净合并**（stdout 第一行是 tree OID）、
 * **1 = 有冲突**（第一行仍是 tree OID —— 带未解冲突的树，后面才是冲突文件名）、
 * 128/129 = 老 git 没有 `--write-tree` / 对象缺失。冲突那一形**不当成结论**：
 * 平台同样解不动那棵树，那时该看的是 `pnpm ship` 的冲突面那一格。
 *
 * @param {RunLike} run 装配层那把只读执行者
 * @param {{baseRef: string}} input
 * @returns {{ok: true, tree: string} | {ok: false, why: string}}
 */
export function mergeStateTree(run, { baseRef }) {
  const r = run("git", ["merge-tree", "--write-tree", baseRef, "HEAD"]);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const tree = (r.stdout ?? "").split("\n")[0]?.trim() ?? "";
  if (r.status === 0 && /^[0-9a-f]{40,64}$/.test(tree)) {
    return { ok: true, tree };
  }
  if (r.status === 1) {
    return {
      ok: false,
      why: `与 ${baseRef} 有冲突（合并态建不出来 —— 平台同样解不动，先解冲突）`,
    };
  }
  return {
    ok: false,
    why:
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      `\`git merge-tree --write-tree\` 没跑成（exit ${r.status ?? "?"}` +
      `${(r.stderr ?? "").trim() ? `：${(r.stderr ?? "").trim().split("\n")[0]}` : ""}）` +
      "—— 要 git ≥ 2.38",
  };
}

/**
 * 把合并态里那几份清单取出来，覆盖到一份临时快照上。
 *
 * **其余文件按 `base` 侧取**（`git archive <base>`，一条命令、一份干净的基线树）：
 * 判据「扫源码算事实」那一半（`@ts-nocheck` 散落在哪些文件里、判据里的数值是多少）
 * 在基线上成立，而在 HEAD 上与合并态上本就该一样 —— 拿基线当底再把这一簇清单换成
 * 合并态的版本，判的就是「合并之后这份清单对不对」。
 *
 * 快照落在系统临时目录（自动化探针的一次性快照，AGENTS 硬规则 30 允许这一类），跑完即删
 * （Windows 上 `git add` 会把 `.git/objects` 落成只读文件，删除走 {@link removeSnapshotDir}
 * 的 chmod 重试，删不动在 stderr 留一行）；**不链 `node_modules`** —— 这一簇判据不碰依赖。
 * 任何一步取不到（`git archive` / `tar` / `git cat-file`）都落 `ok: false`：**快照不完整时
 * 不许跑判据** —— 那种跑法最典型的失效形态是「扫到 0 份 ⇒ 判据自己退 2」，读数与「真的
 * 没违规」很像。
 *
 * @param {RunLike} run
 * @param {{baseRef: string, tree: string, gates: ReadonlyArray<{reads: string[]}>, tar?: TarInvocation}} input
 * @returns {{ok: true, dir: string, why?: undefined} | {ok: false, dir?: undefined, why: string}}
 */
export function materializeMergeSnapshot(run, { baseRef, tree, gates, tar = null }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "comfy-ship-merge-state-"));
  /* `encoding: "buffer"`：tar 是二进制，`stdout` 那一路是 utf8 解过的副本（回不去了）。 */
  const archive = run("git", ["archive", "--format=tar", baseRef], { encoding: "buffer" });
  if (archive.status !== 0) {
    removeSnapshotDir(dir);
    return {
      ok: false,
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      why: `取不出基线树 \`git archive ${baseRef}\`（exit ${archive.status ?? "?"}）`,
    };
  }
  const untar = runGateStep(tar?.command ?? "tar", [...(tar?.prefixArgs ?? []), "-x", "-C", dir], {
    input: archive.stdoutBytes,
    maxBuffer: 256 * 1024 * 1024,
    echo: false,
  });
  if (untar.status !== 0) {
    removeSnapshotDir(dir);
    return {
      ok: false,
      why: `解基线树失败（tar exit ${untar.status ?? "?"}）—— 这一格没有结论`,
    };
  }
  for (const rel of new Set(gates.flatMap((g) => g.reads))) {
    const file = run("git", ["cat-file", "blob", `${tree}:${rel}`], { encoding: "buffer" });
    if (file.status !== 0) {
      /* 合并态里这份文件不存在：那不是「清单是空的」，是这一格判不出 —— 原样念出来。 */
      removeSnapshotDir(dir);
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      return { ok: false, why: `合并态里取不到 ${rel}（git cat-file exit ${file.status ?? "?"}）` };
    }
    const target = path.join(dir, rel);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.stdoutBytes ?? Buffer.from(file.stdout, "utf8"));
  }
  /* 合并态相对基线**改动过的其它文件**也要覆盖进来（ISSUE #6511 暴露的盲区）：
   * 只覆盖账本，会让「本次 PR 给门禁源码加了新常量并入了账」这种改动，在快照里退化成
   * 「基线的源码（没有该常量）+ 合并后的账（有该条目）」——判据据此报「账里定位不到源码」，
   * 是假红。以「基线 ↔ 合并树」的差异文件为准叠加，判的才是真合并态。账本仍走上面那条
   * 「取不到即无结论」的硬语义；这里对差异文件宽松：合并树里没有 = 本次删了它 → 从快照移除。 */
  /* `-c core.quotePath=false`：这一跳的输出是**文件路径**，默认的 C 风格转义会把非 ASCII
   * 路径折成八进制转义串（一串反斜杠 + 数字），下面的 `raw.split` 拿到的就不是路径了
   *（ISSUE #2272 的同一条判据，`tests/git-path-quoting.test.ts` 静态钉住）。 */
  const diff = run("git", ["-c", "core.quotePath=false", "diff", "--name-only", baseRef, tree], {
    encoding: "utf8",
  });
  if (diff.status === 0) {
    for (const raw of (diff.stdout || "").split(/\r?\n/).filter(Boolean)) {
      const rel = raw.split("\\").join("/");
      const file = run("git", ["cat-file", "blob", `${tree}:${rel}`], { encoding: "buffer" });
      const target = path.join(dir, rel);
      if (file.status !== 0) {
        rmSync(target, { force: true });
        continue;
      }
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, file.stdoutBytes ?? Buffer.from(file.stdout, "utf8"));
    }
  }
  /* 快照目录**自己就是一个 git 仓库**（ISSUE #6069）。
   *
   * 为什么需要它：`check-ts-nocheck-ledger` / `check-gate-thresholds` 要回答
   * 「这份路径在不在这一轮的对象树上」—— 那是一个 git 问题，不是 `fs` 问题。只解
   * tar 出来的目录没有仓库身份，判据只能回落成「照判陈旧」，于是本轮新增的源文件
   * 缺席时它报「陈旧豁免」，而人回本地怎么跑都复现不出来。
   *
   * **不能放 `.git` 文件指回真仓库**：那样 `git ls-files` 读的是真检出（工作区）的
   * 索引 —— 本轮新增的文件在索引里，判据于是以为「这一棵树有它」，而快照里根本没
   * 铺出来。要的是**这一棵树自己的**索引，所以这里 `git init` 一个空仓库、把它全部
   * 文件 `git add` 进去：之后 `git ls-files` 回答的就是「快照里此刻有什么」。
   * 只写索引、不提交（无用户身份要求，`git add` 也不需要）。 */
  try {
    const init = runGateStep("git", ["init", "--quiet"], {
      cwd: dir,
      encoding: "utf8",
      echo: false,
    });
    if (init.status !== 0) {
      throw new Error(init.stderr.trim().split("\n")[0] || "git init 失败");
    }
    const addAll = runGateStep("git", ["add", "--all"], {
      cwd: dir,
      encoding: "utf8",
      echo: false,
    });
    if (addAll.status !== 0) {
      throw new Error(addAll.stderr.trim().split("\n")[0] || "git add 失败");
    }
  } catch (error) {
    /* 建不出仓库身份 ⇒ 这份快照不构成判决（判据会在那两条上回落成「照判陈旧」，
     * 读数看起来像红、其实指向的是环境）。按「快照不完整」收口，与上面几步同一口径。 */
    removeSnapshotDir(dir);
    return {
      ok: false,
      why: `快照目录建不出仓库身份（${error instanceof Error ? error.message : String(error)}）—— 这一格没有结论`,
    };
  }
  return { ok: true, dir };
}

/**
 * 合并态复算的**整段执行**（树 → 快照 → 判据 → 读数行 → 快照清理）。
 *
 * 快照清理在本函数 `finally` 收口（Windows 只读 `.git` 走 {@link removeSnapshotDir}
 * 的 chmod 重试，删不动在 stderr 留声）；调用方只按返回的 `action` 压码：
 * `red` ⇒ 阶段 0 落红停手（判据在合并态上真的红了）；`green` ⇒ 记绿；
 * `unmeasurable` ⇒ 不压码（量不出来不改变这一轮的结论，读数行已由本函数念出）。
 *
 * @param {{
 *   run: RunLike,
 *   log: (s: string) => void,
 *   relay: (r: {stdout: string, stderr?: string}) => void,
 *   baseRef: string,
 *   gates?: ReadonlyArray<{script: string, label: string, reads: string[]}>,
 *   tar?: TarInvocation,
 * }} ctx
 * @returns {{ action: "red" | "green" | "unmeasurable" }}
 */
export function runMergeStateRecheck({
  run,
  log,
  relay,
  baseRef,
  gates = MERGE_STATE_GATES,
  tar = null,
}) {
  const tree = mergeStateTree(run, { baseRef });
  const snapshot = tree.ok
    ? materializeMergeSnapshot(run, { baseRef, tree: tree.tree, gates, tar })
    : { ok: /** @type {const} */ (false), why: tree.why };
  if (!snapshot.ok) {
    log(
      formatMergeStateLine({
        failures: 0,
        total: 0,
        ms: 0,
        skippedLine: null,
        why: snapshot.why,
        base: baseRef,
      }),
    );
    return { action: "unmeasurable" };
  }
  try {
    const merged = runMergeStateGates({ gates, dir: snapshot.dir, run, relay, log });
    log(
      formatMergeStateLine({
        failures: merged.failures.length,
        total: gates.length,
        ms: merged.ms,
        skippedLine: null,
        why: null,
        base: baseRef,
      }),
    );
    const verdict = mergeStateVerdict(merged.failures);
    return { action: verdict === null ? "unmeasurable" : verdict };
  } finally {
    removeSnapshotDir(snapshot.dir);
  }
}

/**
 * tar 调用形态（可注入：Windows 的 `spawnSync` 按 PATHEXT 解析不到无扩展名的
 * sh shim，用例注入 `node <stub>` 形态；缺省 = 系统栈上的 `tar`）。
 *
 * @typedef {{ command: string, prefixArgs?: string[] } | null} TarInvocation
 */

/**
 * 快照目录删除的唯一出口：Windows 上 `git add` 落的只读 `.git` 对象会让裸
 * `rmSync` 退 EPERM 半途而废 ⇒ 改走 `removeTreeWithRetry` 的 chmod 重试；
 * 仍删不动时在 stderr 留一行（不静默 —— 那个目录就是一次泄漏），并把
 * 「怎么扫残留」指给使用者。
 *
 * @param {string} dir
 * @param {{ stderr?: { write(s: string): void } }} [options]
 * @returns {boolean} `true` = 删干净
 */
export function removeSnapshotDir(dir, { stderr = process.stderr } = {}) {
  const result = removeTreeWithRetry(dir);
  if (!result.ok) {
    stderr.write(
      `[ship] ⚠ 合并态快照清理失败：${dir}（${result.error ?? "unknown"}）—— ` +
        "残留目录可手动删除，或跑 `pnpm temp:sweep` 扫描本仓临时前缀\n",
    );
  }
  return result.ok;
}

/**
 * 逐条跑这一簇判据，红不短路（这一轮要把红一次报齐）。
 *
 * 每条判据拿到 `--root <快照目录>` 作为**唯一**的输入面；读不到那个目录的判据
 * （没有 `--root` 这一档）就不该登记在 `MERGE_STATE_GATES` 里 —— 那个约定由
 * `tests/ship-merge-state.test.ts` 对真判据源码钉住。
 *
 * @param {{
 *   gates: ReadonlyArray<{script: string, label: string}>,
 *   dir: string,
 *   run: RunLike,
 *   relay: (r: {stdout: string, stderr?: string}) => void,
 *   log: (s: string) => void,
 *   now?: () => number,
 * }} ctx
 * @returns {{failures: Array<{label: string, status: number | null}>, okCount: number, ms: number}}
 */
export function runMergeStateGates({ gates, dir, run, relay, log, now = Date.now }) {
  const started = now();
  /** @type {Array<{label: string, status: number | null}>} */
  const failures = [];
  let okCount = 0;
  for (const gate of gates) {
    const r = run("node", [gate.script, "--root", dir]);
    if (r.status === 0) {
      okCount += 1;
      continue;
    }
    failures.push({ label: gate.label, status: r.status });
    log(
      `[ship] ✗ 合并态复算红：「${gate.label}」在 git 合出来的那棵树上不成立` +
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        `（exit ${r.status ?? "?"}）—— 判据原话：`,
    );
    relay(r);
  }
  return { failures, okCount, ms: Math.max(0, now() - started) };
}

/**
 * 复算的读数那一行（形状只有这一处）。
 *
 * 三种形态：**没跑**（说清为什么没有对象）、**不可测**（没结论 —— 既不念成红、
 * 也不念成绿）、**红 / 全绿**。红的那一行的下一动作写死在这里：合并态的清单是
 * `git merge` 的结果，本地把 `base` 并进分支再按判据原话修，比「去平台取文件比字节」
 * 少一整轮往返（#5548 那一轮走的就是后者）。
 *
 * @param {{failures: number, total: number, ms: number, skippedLine: string | null, why: string | null, base: string}} readout
 * @returns {string} 给 `log` 的单行读数
 */
export function formatMergeStateLine({ failures, total, ms, skippedLine, why, base }) {
  if (skippedLine !== null) {
    return `[ship] 合并态复算：没跑（${skippedLine}）。`;
  }
  if (why !== null) {
    return `[ship] 合并态复算：不可测（${why}）⇒ 这一格**没有结论** —— 既不念成红、也不念成绿。`;
  }
  const sec = (ms / 1000).toFixed(1);
  if (failures === 0) {
    return (
      `[ship] 合并态复算：${total} 条判据在 ${base} ⊕ HEAD 上全绿（${sec}s）` +
      "—— 这一格判的是「一处登记的清单在合并之后对不对」。"
    );
  }
  return (
    `[ship] 合并态复算：${failures}/${total} 条红（${sec}s）⇒ 上面每一条都是平台合并态会红、` +
    "而本地这棵树看不见的事实。下一动作：`git merge " +
    `${base}\` 把合并态解出来，按判据原话修清单（这是本地能复现它的唯一路径）。`
  );
}

/**
 * `--root <dir>` 的解析（判据侧的唯一入口，见 `scripts/gates/gate-root.cjs`）。
 *
 * 移到一个模块里而不是每条判据各写一份：这一簇判据要能被指到「一棵不是本检出的树」，
 * 而路径解析散在七八份脚本里必然漂。`undefined` = 没给，判据按本检出跑（钩子 / CI
 * 那一跑逐字不变）。
 *
 * @param {string[]} argv 本进程收到的脚本参数
 * @returns {string | null} 显式点名的仓库根；没给 ⇒ `null`
 */
export function parseRootArg(argv) {
  const i = argv.indexOf("--root");
  if (i === -1) {
    return null;
  }
  const value = argv[i + 1];
  if (!value || value.startsWith("-")) {
    return "";
  }
  return value;
}
