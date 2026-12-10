/**
 * `ci-ga-verdict-lines.mjs` ——「GA 回调结论回读」那一格的人读读数（话术层）。
 *
 * ## 为什么单独一份
 *
 * `ci-ga-verdict-readout.mjs` 贴着全规则档的 `max-lines` 400 行口径（跳过空行与注释）
 * 与 R5 的 900 行硬闸 —— 判据与轮询链留在主文件，**只说给人听的那一层**切出来：
 * 归属行、判红时取日志的提示，以及「没判过 / 别人的 / 认不出」几档话术。它们都是纯
 * 函数（输入读数、输出若干行文本），不发请求、不改退码，与网络和轮询主循环无关。
 *
 * 主文件把这些名字原样再导出，既有 import（用例、`pnpm ship --diagnose` 那一族）逐字
 * 不变 —— 一份实现、多个出口（§12.18）。
 *
 * ## 判据不在这里
 *
 * 折码（绿 / 红 / 没判过）与归属判据住在主文件与 `ci-ga-verdict-status.mjs`。本文件
 * 里任何一行文字的变化都不该改变退码：改「哪一种没判过」的话术改这里，改「算不算
 * 没判过」改那一侧。
 *
 * @module scripts/ci-ga-verdict-lines — GA 回读格的人读读数与话术
 */

/**
 * 本条读数**归属于谁**（ISSUE #6369）：判红 / 判绿那一行后面补的身份读数。
 *
 * 这一格的读数此前只有一句 `state=failure ⇒ 红`：红的时候读者拿不到「这条 status
 * 属于哪笔回调、绑的是哪个 sha、什么时候写的」—— 于是 #6365 现场只能翻另一张单子的
 * 日志才知道「那是 #6367 的 failure」。而这三件读数**本来就在手上**：`context` 与
 * `updated_at` 是 status 项自带的，`target_url` 的那串 sn 还能回查到它绑的 sha
 * （{@link readCallbackOwners} 已经查过一轮）。
 *
 * 只读、不改三态、不进 `--json` 那一行机器读数（机器消费方读的是字段，不是散文）。
 *
 * @param {{context?: string, sn?: string, sha?: string, pr?: string, updatedAt?: string, mergeSha?: string}} status 本族读数
 * @param {string} mergeSha 本跑的预合并 sha（缺失时为空串）
 * @param {string} [myPr] 本 PR 号（缺省时退回只看 sha）
 * @returns {string[]} 逐行；没得念时为空数组
 */
export function attributionLines(status, mergeSha, myPr = "") {
  const sn = String(status?.sn ?? "");
  const sha = String(status?.sha ?? "");
  const context = String(status?.context ?? "");
  const shownPr = String(status?.pr ?? "");
  const pr = String(myPr ?? "").trim();
  const updatedAt = String(status?.updatedAt ?? "");
  if (sn === "" && sha === "" && context === "") {
    return [];
  }
  /* 本跑的预合并 sha：显式传的是第一来源，`status` 自己带着的那一份（`readCallbackStatus`
   * 从应答信封 / 按本跑 sha 枚举里读回来的）是第二来源 —— ISSUE #6437 现场这一格
   * 在 `--sha` 与平台注入都缺席时，只有 status 上那一份取得到；不认它就会把一条
   * 认得出是本跑的读数念成「归属不可判」。 */
  const mine = String(mergeSha || status?.mergeSha || "")
    .trim()
    .toLowerCase();
  /** @param {string} v 原值 @returns {string} 前 8 位（空串明写未标） */
  const short = (v) => (v === "" ? "(未标)" : v.slice(0, 8));
  /* 归属结论与 `belongsToOtherRun` **同一判据、同一顺序**（ISSUE #6442）：先看自报的
   * PR 号，再退回 sha。两处各判一份正是 #6442 记的那个「一处折 2、另一处说缺 sha
   * 读数」的自相矛盾 —— 这里是它的人读面，判据只能有一个出处。 */
  const relation =
    pr !== "" && shownPr !== ""
      ? shownPr === pr
        ? "本跑"
        : `**不是本跑**（自报 PR #${shownPr}）`
      : sha === "" || mine === ""
        ? "(归属不可判：缺 sha 读数)"
        : sha.toLowerCase() === mine
          ? "本跑"
          : "**不是本跑**";
  return [
    `[ga-readout] 这条读数属于：context=${context || "(空)"} · 回调 build=${sn || "(未标)"} · ` +
      `绑 sha=${short(sha)}${shownPr ? ` · 自报 PR #${shownPr}` : ""}` +
      `${updatedAt ? ` · 写入 ${updatedAt}` : ""} · ${relation}`,
  ];
}

/**
 * 判红那一眼补的人读提示：本格只读 GA 结论，失败 job 的日志正文怎么取。
 *
 * 日志正文由 GA 收尾 job 搬到 CNB（附件 + PR 评论/描述镜像），本地取回入口是
 * `pnpm ship --gh-logs pr:<号>`（站内读、无需出站 github.com）。提示只在**明确判红**
 * 时打（绿 / 没判过都不打），且只读：不改三态、不改退码、不发网络请求。命令形状与
 * `ci-ga-logs-relay.mjs` 评论/描述里那条同源，由用例逐字对账，别两处各写一份形状。
 *
 * @param {string} pr PR 号（IID；前提齐全时必是数字串）
 * @returns {string[]} 逐行日志（每行自带 `[ga-readout]` 前缀）
 */
export function errorLogsHint(pr) {
  return [
    "[ga-readout] 判红了：本格只站内回读 GA 送回的结论（commit-statuses），这里没有失败 job 的日志正文。",
    `[ga-readout] 错误日志怎么取：\`pnpm ship --gh-logs pr:${pr}\`（优先从 CNB 站内读判红日志附件，无需出站 github.com，也不需要 GitHub 令牌）。`,
    "[ga-readout] 同一份附件链也挂在本 PR 的评论与描述里，可直接点开；CNB 侧缺席会如实念一行并退回 GitHub 链路。",
  ];
}
