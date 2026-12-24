/**
 * ship-push-failure.mjs — `git push` 失败时的**现场分型**（唯一的判定面）。
 *
 * 为什么单独一份：它跟着「git 那一跳吐回来的原话」动，而 `ship-core.mjs` 跟着
 * 「平台 build / PR 的读数形状」动 —— 两个变化方向。加上 ISSUE #5490 那一支
 * （远端 ref 抢先）之后 `ship-core.mjs` 顶到 938 行、撞上 `check-infra-file-size.cjs`
 * 的 900 硬闸（无基线、无 `--update`，出口只有「拆」，见 #2189 同一条纪律）。
 *
 * 拆出来的这一份只做一件事：**把原文读成哪一类**，不碰平台、不起进程、不改退码。
 * 落码（`1` 还是 `8`）仍归调用点（`ship-local.mjs` 的 `pushFailureCode`），
 * 因为它同时要知道「预算被砍」那一形（ISSUE #4753）。
 *
 * @module scripts/ship/ship-push-failure — push 失败分型（纯函数，不摸世界）
 */

/**
 * 「远端在本地看不到的那几笔」说成一句读数：`3 笔` / `1 笔` / `? 笔`。
 *
 * 取不到笔数时照实念 `?`，不拿 `0` 顶（`0 笔` 会读成「远端其实没多东西」，
 * 而那一形恰恰是读数没发生）。
 *
 * @param {number | null | undefined} count 远端领先的提交数（取不到给 null）
 * @returns {string}
 */
function aheadBehindReadout(count) {
  return `${typeof count === "number" && Number.isInteger(count) && count > 0 ? count : "?"} 笔`;
}

/**
 * push 失败的**现场分型** —— 只读 push 自己吐回来的原话，不猜。
 *
 * 为什么要分型（ISSUE #2825 的现场）：远端回 `Repository Not Found`（exit 128）的那一跳，
 * pre-push 复算根本没跑过 —— 固定说「多半是 premerge」会把人引去查一条没执行的门禁，
 * 而真因（git 凭据失效）藏在被顶掉的输出里。几类失败的修法完全不同：
 *   · `remote` —— 服务端拒了（凭据 / 仓库可达性）：stderr 带 `remote:` 前缀，或
 *     `Repository Not Found` / `仓库不存在` / `Authentication failed` /
 *     `could not read Username` 这类原话；
 *   · `non_fast_forward` —— **ref 冲突**（ISSUE #5490）：远端那条 ref 已经往前走过，
 *     本地这一笔接不上。指纹是 git 自己的 `! [rejected] … (fetch first)` /
 *     `(non-fast-forward)` / `[remote rejected]`，另加 `Updates were rejected because` /
 *     `failed to update ref` 一类原话。**这一形与钩子无关** —— push 根本没走完，
 *     pre-push 复算红不红是另一件事，念成「复算没放行」会把人引去修一个没报错的判据；
 *   · `hook` —— pre-push 钩子拒了：钩子的输出（本仓钩子带 `[pre-push]` 抬头）会
 *     被 git 原样转发到 push 的输出里；
 *   · `unknown` —— 上面几类特征都没有 ⇒ 不编因，让读的人看原话。
 *
 * 优先级是 `remote` → `non_fast_forward` → `hook`，每条都对应「终止原因在哪一跳」：
 * 服务端连都没连上时，ref 拒绝与钩子拒绝都不会发生；ref 拒绝发生在钩子**放行之后的
 * 传输**那一跳。反过来的组合（钩子真拒了）不会产生 `rejected` 那些行。
 *
 * @param {string | null | undefined} stdout push 的 stdout
 * @param {string | null | undefined} stderr push 的 stderr（远端 / 钩子的原话都在这一侧）
 * @param {{remote?: string | null, branch?: string | null, aheadCount?: number | null}} [ctx]
 *   ref 冲突话术要的两件事实（远端名 / 分支名 / 远端领先几笔）。**都是可选**：
 *   取不到就念占位写法，不猜一个远端名（与 `conflictAdviceLines` 同一条口径）
 * @returns {{kind: "remote" | "non_fast_forward" | "hook" | "unknown", note: string}}
 *   分型与给人看的下一动作
 */
export function classifyPushFailure(stdout, stderr, ctx = {}) {
  const text = `${stdout ?? ""}\n${stderr ?? ""}`;
  const remoteHit =
    /(?:^|\n)\s*remote:/.test(text) ||
    text.includes("Repository Not Found") ||
    text.includes("仓库不存在") ||
    text.includes("Authentication failed") ||
    text.includes("could not read Username");
  if (remoteHit) {
    return {
      kind: "remote",
      note:
        "远端拒了（凭据 / 仓库可达性那一类）⇒ premerge 与本仓门禁都无关；" +
        "先查 git 凭据与远端权限（cnb：可走 `cnb git-credential` helper），别去翻门禁日志。",
    };
  }
  const rejectedHit =
    /\(\s*(?:fetch first|non-fast-forward|stale info|needs force)\s*\)/i.test(text) ||
    /Updates were rejected because/i.test(text) ||
    /failed to update ref/i.test(text) ||
    /cannot lock ref/i.test(text);
  if (rejectedHit) {
    const remote = ctx.remote ?? "<远端>";
    const ref = ctx.branch ?? "<分支>";
    return {
      kind: "non_fast_forward",
      note:
        `远端 ${remote}/${ref} 已经往前走过，本地这一笔接不上（远端比本地多 ` +
        `${aheadBehindReadout(ctx.aheadCount)}）—— 这是 **ref 冲突，不是判据红**：` +
        "push 根本没走完，pre-push 复算红不红与这句话无关。" +
        `先 \`git fetch ${remote}\` 看一眼远端那几笔（git log ${remote}/${ref} --not HEAD / git show ${remote}/${ref}）：` +
        "**若远端已经是同一处修复（同文件 / 同根因），不要重写、不要并轨，直接复用远端那笔**；" +
        `只有确认是不同的改动才并轨（脚本不自动 pull / merge）：` +
        `git fetch ${remote} && git merge ${remote}/${ref}（或 git rebase ${remote}/${ref}）→ git push。`,
    };
  }
  if (text.includes("[pre-push]")) {
    return {
      kind: "hook",
      note: "pre-push 的合并前复算没放行（钩子原话在上面）。先修，或按 §13.6.2 复算归属。",
    };
  }
  return {
    kind: "unknown",
    note: "输出里没有可分辨的远端 / 钩子特征 ⇒ 看上面的 push 原话定因，不猜。",
  };
}

/**
 * `classifyPushFailure` 的 `kind` 是不是「远端 ref 抢先」（调用点据此选退码）。
 *
 * 抽成一个谓词只因调用点要读它两次（话术一次、退码一次）；分型本身仍只有
 * {@link classifyPushFailure} 一份。
 *
 * @param {{kind: string} | null | undefined} verdict 分型结果
 * @returns {boolean} true ⇒ 远端那条 ref 已经往前走过，本地这一笔接不上
 */
export function pushRejectedKind(verdict) {
  return verdict?.kind === "non_fast_forward";
}
