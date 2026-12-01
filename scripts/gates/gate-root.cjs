#!/usr/bin/env node
/**
 * gate-root.cjs —— 判据「跑在哪棵树上」的唯一入口（ISSUE #5560）。
 *
 * ── 它为什么存在 ────────────────────────────────────────────────
 *
 * `pnpm ship` 的阶段 0 要在**合并态**（`git merge-tree --write-tree <base> HEAD` 合出来的
 * 那棵树）上复算「一处登记、人人改同一行」的那几份清单 —— 那个读数是本地树给不了的，
 * #5548 的现场正是「本地这棵树全绿、平台合并态红」。复算要能把那几条判据指向一棵
 * **不是本检出**的树，而它们此前一律 `path.resolve(__dirname, "../..")`。
 *
 * 所以入口只有一个：`--root <dir>` 给了就用它当仓库根，没给就仍是本检出（钩子、
 * CI、人肉跑的那几跳逐字不变）。**不给别处再写一份 `--root` 解析** —— 散在七八份
 * 脚本里必然漂，而漂出来的形态是「某一条静默地仍然在读本检出」，那正是这一格要
 * 消灭的假绿。
 *
 * 给的是**仓库根**（含 `scripts/` 的那一层），不是判据文件所在的目录。
 *
 * @param {string[]} argv `process.argv.slice(2)`
 * @param {string} defaultRoot 本检出判据所在的仓库根（调用方 `path.resolve(__dirname, "../..")`）
 * @returns {{root: string, explicit: boolean}} `explicit=true` ⇒ 这一跑被指到了另一棵树
 */
function resolveGateRoot(argv, defaultRoot) {
  const i = argv.indexOf("--root");
  if (i === -1) {
    return { root: defaultRoot, explicit: false };
  }
  const value = argv[i + 1];
  /* 缺值 / 下一位是另一枚旗标 ⇒ 不许猜一个根出来：拿拼错的旗标去跑判据，
   * 绿的读数与「真的没违规」长得一模一样。 */
  if (!value || value.startsWith("-")) {
    process.stderr.write(`[gate-root] --root 缺一个目录参数（收到 ${JSON.stringify(value)}）\n`);
    process.exit(2);
  }
  return { root: value, explicit: true };
}

module.exports = { resolveGateRoot };
