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
 * @param {{decided: boolean, sn: string, build: string, pr: string} | null} [binding]
 *   绑定注解通道的最近读数（定案时 sha 凭据那一支改念「归属已由绑定定案」，不念「不可判」）
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）；没得念时为空数组
 */
export function attributionLines(status, mergeSha, myPr = "", binding = null) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const sn = String(status?.sn ?? "");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const sha = String(status?.sha ?? "");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const context = String(status?.context ?? "");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const shownPr = String(status?.pr ?? "");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const pr = String(myPr ?? "").trim();
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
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
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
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
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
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
        : binding?.decided
          ? `(归属已由绑定注解定案${binding.pr ? `，自报 PR #${binding.pr}` : ""}；sha 凭据 PR 档结构性缺席)`
          : "(归属不可判：缺 sha 读数)";
  return [
    `[ga-readout] 这条读数属于：context=${context || "(空)"} · 回调 build=${sn || "(未标)"} · ` +
      `绑 sha=${short(sha)}${shownPr ? ` · 自报 PR #${shownPr}` : ""}` +
      `${updatedAt ? ` · 写入 ${updatedAt}` : ""} · ${relation}`,
  ];
}

/**
 * 判绿那一行的**凭据**（ISSUE #6478）：这条 `success` 是本格**认出了归属**之后收下的，
 * 还是「结论到了、归属没认出」放行的？
 *
 * ## 为什么绿档也要念
 *
 * `unverifiedStatus()` 刻意**不拦绿**（fail-closed 拦的是「没结论」，而 `success` 是
 * 结论已经送到了，见 `ci-ga-verdict-fold.mjs`）—— 这条决定是对的，但它的代价是：
 * 「归属读不出来」这件事在绿档上**零信息量**。`#6478` 的现场正是如此：整个跑的归属链
 * 三环全 403、回调自报身份那条路也没认出，而这一格照样绿着放行 —— 于是同一条零信息量
 * 的绿连着几天长出了三次红（#6469 / #6472 / #6479 那一族）。
 *
 * 所以这里把「凭什么是绿的」明写出来。**这是读数、不是判据**：它不参与退码、不改三态
 * （绿仍是 `0`）、不进 `--json` 那一行机器读数。分档依据全是 `readCallbackStatus()`
 * 已经折好的那几枚（同一判据、同一出处，§12.18）：
 *
 *   · `verified` —— 认出了归属（自报 PR 号是本跑，或绑的 sha 对得上）；
 *   · 其余四档 —— 各说各的成因与下一动作，与判红那几支话术同一套词（{@link
 *     attributionLines} 那一行紧跟其后，读者不必翻两处）。
 *
 * @param {{present?: boolean, state?: string, sn?: string, sha?: string, pr?: string,
 *   unverified?: boolean, ownerShaMissing?: boolean, unrecognizedTerminal?: boolean,
 *   absent?: boolean, denied?: boolean}} status 本族读数
 * @param {{decided: boolean, sn: string, build: string, pr: string} | null} [binding]
 *   绑定注解通道的最近读数（定案时凭据改念定案那一行，不误报「归属未认出」）
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）；未认出归属时**恒有一行**
 */
export function greenCredentialLines(status, binding = null) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const sn = String(status?.sn ?? "");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  const verified = status?.present === true && status?.pr !== "" && status?.pr !== undefined;
  if (verified) {
    return [
      `[ga-readout] 凭什么是绿的：认出了归属 —— 这笔 \`success\` 自报 PR #${String(status.pr)}` +
        `${sn === "" ? "" : `（回调 build=${sn}）`}，是本跑送回来的结论（不是「恰好等到绿」）。`,
    ];
  }
  /* 绑定注解已定案（主证据在）：绿不是零信息量，凭证链（自报 PR 号 /
   * sha 比对）缺席只是 PR 档的结构性形态 —— 一行中性陈述，不摆成待办。 */
  if (binding?.decided) {
    const bindSn = String(binding.sn ?? "");
    const bindPr = String(binding.pr ?? "");
    return [
      `[ga-readout] 绿的凭据：归属已由绑定注解定案（回调 build=${bindSn || "(未标)"}` +
        `${bindPr ? ` · 自报 PR #${bindPr}` : ""}）—— 凭证链在 PR 档结构性缺席，属常态。`,
    ];
  }
  /* 五档的成因与下一动作：与判红那几支同一套词（`ci-ga-verdict-hints.mjs`）。
   * 用有序表而不是嵌套三元（`no-negated-condition` 那一族判据在这个形状上是清零档）。
   * 最后一档是兜底：本跑那一笔在、就是认不出与它对号的那张工牌。 */
  const causes = [
    [
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      status?.denied === true,
      "归属链被读权挡回来了（403：PR 档令牌按平台形态没有 `repo-cnb-history:r`，结构性缺省、无开关）",
    ],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    [status?.absent === true, "这一格没有 `cnb` CLI（spawn 层 ENOENT），归属链一条请求都发不出去"],
    [
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      status?.unverified === true,
      "认得出的那条记录里没有能与本跑对号的 sha（归属链问过、平台没给出能比的读数）",
    ],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    [status?.ownerShaMissing === true, "归属链认出了这一笔、但记录里没有 sha 字段"],
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    [status?.present === true, "没有能与本跑对号的自报 PR 号（回调自报身份那条路也没认出）"],
  ];
  const why =
    causes.find(([hit]) => hit)?.[1] ?? "平台那份 status 项里没有本跑这一笔可认的归属读数";
  return [
    "[ga-readout] 凭什么是绿的：**归属未认出** —— 绿来自 GA 送回来的结论恰好是 " +
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      `\`${String(status?.state ?? "success")}\`，成因：${why}。` +
      "这是读数、不是判据：绿按结论收下（fail-closed 只拦「没结论」），但零信息量、要记账。",
  ];
}
