#!/usr/bin/env node
/**
 * `ci-ga-verdict-attribution.mjs` —— 判红 / 判绿那一行的**身份读数**（「这条 status
 * 属于哪一跑」）。
 *
 * ## 为什么单独一份
 *
 * 与 `ci-ga-verdict-hints.mjs` / `ci-ga-verdict-probe.mjs` 同一个理由：这是**声明层**
 * （每多一种归属形态就多一段散文），而 `ci-ga-verdict-readout.mjs` 是机制层（轮询、
 * 归属、折三态）。混在一份里时声明层会先把机制层推到 R5 的 900 行硬闸上
 * （`check-infra-file-size.cjs`，没有基线可登记）。
 *
 * ## 判据一个字都不在这里
 *
 * 它只把 `readCallbackStatus()` 已经折完的那几枚读数摆成一句话：`sha` / `pr` /
 * `selfReported` 全是那一层的输出面。**同一判据、同一顺序**（先看自报 PR 号，再退回
 * sha）是 ISSUE #6442 的要求 —— 两处各判一份正是当时那个「一处折 2、另一处说缺 sha
 * 读数」的自相矛盾。
 *
 * @module scripts/ci/ci-ga-verdict-attribution — 「这条 status 属于谁」的人读读数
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
 * @param {{context?: string, sn?: string, sha?: string, pr?: string, updatedAt?: string, mergeSha?: string, selfReported?: boolean}} status 本族读数
 *   `selfReported: true` 表示 `sha` 是**回调自报**的那一份（合并态合成提交），不许拿它与
 *   本跑预合并 sha 做等号（ISSUE #6473）
 * @param {string} mergeSha 本跑的预合并 sha（缺失时为空串）
 * @param {string} [myPr] 本 PR 号（ISSUE #6442：自报 PR 号才是主证据，缺省时退回只看 sha）
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）；没得念时为空数组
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
   * 认得出是本跑的读数念成「归属不可判」。
   *
   * ⚠️ **不许取 `status.mergeSha` 之外的任何兜底**（ISSUE #6473）：`status.sha` 可能是
   * 回调自报的合并态合成提交，拿它当「本跑的 sha」会让等号两侧永远是同一个值，于是
   * 这一行恒定念「本跑」—— 那是把判据的缺席读成了结论。 */
  const mine = String(mergeSha || status?.mergeSha || "")
    .trim()
    .toLowerCase();
  /** @param {string} v 原值 @returns {string} 前 8 位（空串明写未标） */
  const short = (v) => (v === "" ? "(未标)" : v.slice(0, 8));
  /* 归属结论与 `belongsToOtherRun` **同一判据、同一顺序**（ISSUE #6442）：先看自报的
   * PR 号，再退回 sha。两处各判一份正是 #6442 记的那个「一处折 2、另一处说缺 sha
   * 读数」的自相矛盾 —— 这里是它的人读面，判据只能有一个出处。
   *
   * 这一枚 sha **是回调自报的**时（`status.selfReported`）不拿它做等号（ISSUE #6473）：
   * 它是合并态合成提交，与本跑预合并 sha 天然不同源，等号必然不等 —— 于是同一笔在
   * 折码那一侧被认作本跑、在这一侧却念「不是本跑」，两行打架。读不出自报 PR 号时
   * 明写「缺 sha 读数」，别把「这枚 sha 不同源」冒充成「它是别人的」。 */
  const comparable = sha !== "" && mine !== "" && status?.selfReported !== true;
  const relation =
    pr !== "" && shownPr !== ""
      ? shownPr === pr
        ? "本跑"
        : `**不是本跑**（自报 PR #${shownPr}）`
      : comparable
        ? sha.toLowerCase() === mine
          ? "本跑"
          : "**不是本跑**"
        : "(归属不可判：缺 sha 读数)";
  return [
    `[ga-readout] 这条读数属于：context=${context || "(空)"} · 回调 build=${sn || "(未标)"} · ` +
      `绑 sha=${short(sha)}${shownPr ? ` · 自报 PR #${shownPr}` : ""}` +
      `${updatedAt ? ` · 写入 ${updatedAt}` : ""} · ${relation}`,
  ];
}
