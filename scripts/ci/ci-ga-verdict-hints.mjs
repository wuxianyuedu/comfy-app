#!/usr/bin/env node
/**
 * `ci-ga-verdict-hints.mjs` —— GA 回读族里**「这一档是谁、下一动作是什么」的人读读数**
 * 中，专治「认不出归属」那几档的那一份（ISSUE #6477）。
 *
 * ## 为什么单独一份
 *
 * 与 `ci-ga-verdict-status.mjs` / `ci-ga-verdict-probe.mjs` 拆出来时同一个理由：
 * `ci-ga-verdict-readout.mjs` 是那条链的**机制层**（轮询、归属、折三态），而这几档
 * 是**声明层**（每多一种缺席就多一段散文，长的是数据不是逻辑）。混在一份里时，
 * 后者会先把前者推到 `check-infra-file-size.cjs` 的 900 行硬闸上 —— 而那一闸没有
 * 基线可登记（§12.6 R5），撞上去就是阻断。
 *
 * ## 判据一个字都不在这里
 *
 * 本模块只把**调用方已经判完的**几枚布尔折成句子：`absent` / `denied` /
 * `unrecognizedTerminal` 全是 `ci-ga-verdict-status.mjs` 的输出面。这里不读平台、
 * 不改退码、不决定收不收工（那些在 `ci-ga-verdict-readout.mjs` 的轮询里）。
 *
 * @module scripts/ci/ci-ga-verdict-hints — 「认不出归属」那几档的人读读数
 */

import { identityMarkLines } from "./ci-ga-verdict-identity-hints.mjs";

/**
 * @typedef {import("./ci-ga-verdict-identity-hints.mjs").Why} Why
 */

/**
 * 「这笔回调已经是终态，但本跑一个 sha 都没读到」那一档的人读读数（ISSUE #6477）。
 *
 * 与 {@link unverifiedLines} / {@link absentLines} / {@link ownersDeniedLines} 同档
 * （都是 `2`、都是 fail-closed 拦合），差别在**它能收工**：前三档要等预算走满，是因为
 * 归属读数「可能下一眼就答出来」；而本跑 sha 三个来源（`--sha` / 平台注入 / 应答信封）
 * **全空**这件事不会因为多等而改变，status 又已经是终态 ⇒ 再等只是重复同一句读数。
 *
 * 现场（PR #6466 · `cnb-tvv-1k9fpk6im`）：每 10s 一行 `state=error（未终态…继续等）`
 * 打满 70m 才收工，而那一笔从一开始就是终态。这句话把它读不出归属的两个成因分开念。
 *
 * @param {{sn: string, sha: string, state: string, context: string, updatedAt?: string}} status 本族读数
 * @param {string} mergeSha 本跑的预合并 sha（缺失时为空串）
 * @param {{absent?: boolean, denied?: boolean}} [why] 归属链为什么读不到
 *   （执行者缺席 / 读权被拒）—— 两档的下一动作不同，话术要分开念
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）
 */
export function unrecognizedTerminalLines(status, mergeSha, why = {}) {
  /** @param {string} v 原值 @returns {string} 前 8 位（空串明写未标） */
  const short = (v) => (v === "" ? "(未标)" : v.slice(0, 8));
  return [
    /* 本跑绿红未知 ≠ 本跑判红（ISSUE #6545）：终态落定而认不出归属时，读者此前会把
     * 这一行读成「一重跑就失败 / 代码红了」，而同一时刻 GA 侧可能已判绿（#6545 现场：
     * 回读格退 2 与 GA success 相隔十几秒）。话术把「本跑的判决未知」与「本跑判红」
     * 在字面上分开，退码一个字不改（仍是 2，fail-closed 拦合）。 */
    "[ga-readout] 结论：exit 2 —— 本跑那一笔**绿红未知**（认不出归属，且本跑 sha 一个都没读到；不是本跑判红）",
    `[ga-readout]   回调 build=${status.sn || "(未标)"} · state=${status.state || "(空)"} · ` +
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      `绑 sha=${short(String(status.sha ?? ""))} · 本跑 sha=${short(String(mergeSha ?? ""))}`,
    "[ga-readout] 成因：这一笔回调**已经是终态**，而本跑的预合并 sha 三个来源全空",
    "  （`--sha` / `CNB_PULL_REQUEST_MERGE_SHA` / 应答信封顶层 `sha`）⇒ 归属判据没有",
    "  比对的那一端，既折不成红（读不出来 ≠ 它是本跑的），也无从「等下一个回调」——",
    "  平台对这一笔已经报出终态，再等一眼也还是同一行读数。",
    why.absent === true
      ? "[ga-readout]   本格没有 `cnb` CLI（执行者不在场）⇒ 归属链一条请求都发不出去，" +
        "「等一等就有归属读数」这条路在这里根本不存在。"
      : why.denied === true
        ? "[ga-readout]   归属链三环被读权挡回来（403）⇒「等一等就有归属读数」这条路不成立。"
        : "[ga-readout]   归属链问过平台但没给出记录 ⇒ 这一眼先收工，预算不再走满。",
    "[ga-readout] 下一动作：让派发侧把预合并 sha 送进 `env`（`GA_CALLBACK_SHA`），",
    "  或让本格的 `cnb` 与读权到位；在那之前这一格仍是 exit 2（fail-closed 拦合）。",
  ];
}

/**
 * 「来的回调不是本跑的」那一档的人读读数（ISSUE #6372）。
 *
 * 这一档**不是**判红、也不是判绿：读到的那几笔回调都认得出绑的 sha，而一笔都不是
 * 本跑的预合并 sha。把它印成红是拿别人的失败拦本 PR 的合（#6365 现场），印成绿是
 * 更坏的放行 —— 所以它和「没判过」同档（退码 `2`），但**话术**必须说清是哪一种没
 * 判过，否则读者只看到「status 缺席」会去查错误的方向。
 *
 * 只读：不改三态退码、不发网络请求，也不进 `--json` 那一行机器读数。
 *
 * @param {{others: Array<{sn: string, sha: string, state: string, context: string}>}} status 本族读数
 * @param {string} mergeSha 本跑的预合并 sha（缺失时为空串）
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）
 */
export function notOursLines(status, mergeSha) {
  /** @param {string} v 原值 @returns {string} 前 8 位（空串明写未标） */
  const short = (v) => (v === "" ? "(未标)" : v.slice(0, 8));
  const seen = Array.isArray(status.others) ? status.others : [];
  const lines = [
    `[ga-readout] 结论：exit 2 —— 没判过本跑的结论（平台上那 ${seen.length} 笔回调都不是本跑的）`,
  ];
  for (const other of seen) {
    lines.push(
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      `[ga-readout]   回调 build=${other.sn || "(未标)"} · 绑 sha=${short(String(other.sha ?? ""))} · ` +
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        `state=${other.state || "(空)"} ⇒ 与本跑 sha=${short(String(mergeSha ?? ""))} 不同源，不入账`,
    );
  }
  lines.push(
    "[ga-readout] 为什么不折红/折绿：别人的红折成本 PR 的红 = 拿别人的失败拦合，别人的绿折成本 PR 的绿 = 更坏的放行。",
    "[ga-readout] 下一动作：核 GA 收尾 job 送回来的那笔回调绑的是不是本 PR 的预合并 sha" +
      "（派发侧读 `CNB_PULL_REQUEST_MERGE_SHA`，见 `scripts/ci/ci-ga-verdict-callback.mjs`）。",
  );
  return lines;
}

/**
 * 「本跑那一笔认不出是谁的」那一档的人读读数（ISSUE #6372 第三跑）。
 *
 * 与 {@link notOursLines} 同档（都是 `2`、都是 fail-closed 拦合），但**下一步不同**：
 * 那一档是「来的不是本跑的，等本跑那笔」；这一档是「来的可能就是本跑的，可我没有
 * 证据链把它认下来」—— 等下去不会变出证据。
 *
 * 现场（`cnb-3n3-1k9b8ijmj`）：环 1 定向查与环 2 翻页都 403（PR 档令牌没有
 * `repo-cnb-history:r`，#3491），归属表是空的；而 status 里那笔 `state=error`
 * 就是本跑自己的回调。上一版把它折成了红 —— 判决站在「读不出来 = 它是本跑的」
 * 这一边，而同一进程下一行 `attributionLines` 念的是「归属不可判：缺 sha 读数」。
 *
 * **「下一动作」那半句改过一版**（ISSUE #6538）：原先这里写「要补的是**读权**」，
 * 与 {@link ownersDeniedLines} 同批改掉的正是这一句 —— 那一枚读权在 PR 事件上
 * **没有开关可改**（#2551），印成下一动作只把人指向一条走不通的路。
 *
 * @param {{sn: string, sha: string, state: string, context: string, updatedAt?: string}} status 本族读数
 * @param {string} mergeSha 本跑的预合并 sha（缺失时为空串）
 * @param {Why} [why] 可选读数（`identity` 是「自报身份」这条路的缺席形态）
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）
 */
export function unverifiedLines(status, mergeSha, why = /** @type {Why} */ ({})) {
  /** @param {string} v 原值 @returns {string} 前 8 位（空串明写未标） */
  const short = (v) => (v === "" ? "(未标)" : v.slice(0, 8));
  return [
    "[ga-readout] 结论：exit 2 —— 本跑那一笔**绿红未知**（认不出归属：读不出来 ≠ 它是本跑的，不是本跑判红）",
    `[ga-readout]   回调 build=${status.sn || "(未标)"} · state=${status.state || "(空)"} · ` +
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      `绑 sha=${short(String(status.sha ?? ""))} · 本跑 sha=${short(String(mergeSha ?? ""))}`,
    "[ga-readout] 归属链没给出这一笔的记录：定向查 `build get-build-logs --sn <构建号>`、",
    "  按本跑 sha 定向枚举（`--sha <预合并 sha>`）与翻页 `--event api_trigger_ga_verdict`",
    "  三环共用 `repo-cnb-history:r` 那一枚读权。",
    /* ⚠️ 这两句是一次**指错方向**的读数修掉的（ISSUE #6538）：
     *   · 「补读权」—— 该枚读权在 PR 事件上**没有开关可改**（`#2551`），把它印成下一动作
     *     等于把人指向一条走不通的路。`ownersDeniedLines()` 同批早就改掉了这半句，这一档
     *     漏了，于是同一格日志里两处对「下一动作」各说各话。
     *   · 「派发侧把预合并 sha 送进 `env`」—— `GA_CALLBACK_SHA` 早就在送了
     *     （`ci-ga-verdict-callback.mjs` 的 `SHA_ENV_KEY`），回读侧的按 sha 枚举也早就在跑
     *     （`ci-ga-verdict-status.mjs` 的 `readCallbackOwners` 环 3）。那枚 sha 解决的是「问什么」，
     *     **不解决「问得出去」**——枚举那一问与另两环是同一枚读权、同一个 403。 */
    "[ga-readout] 所以「补读权」与「把 `GA_CALLBACK_SHA` 送进来」都**不是**下一动作：前者在",
    "  PR 事件上没有开关（#2551），后者早已在送、而它换不来读权。走得通的只剩回调 build",
    "  自己的日志（`get-build-stage`，走 `repo-cnb-trigger:r`）—— 那条路的读数见下一行。",
    ...identityMarkLines(why.identity, why.identityText ?? ""),
  ];
}

/**
 * 「归类条目读回来的身份没认出来」那两行（ISSUE #6487）。
 *
 * 这两行此前**写死了一种成因**（「它读到了 sha 却没有 `pr=`」）。现场（PR #6487 ·
 * `cnb-65t-1k9gc0eg4`）那一跑的自报行却是完整的
 * `[ga-verdict] callback self sha=dfe7c1d4… pr=6487` —— 认不出来的原因压根不是缺 `pr=`，
 * 而是那几格日志里**没有这一行**（平台对已过清理期的跑只回骨架）。把成因写死等于留一句
 * 「指错方向」的读数，而这里正是被派来「说清为什么没走通」的那一处。
 *
 * 所以按 {@link identityMarkLines} 的同一枚词表分档念：认没认出、以及认出的形态
 * （`read` 那一枚）决定用哪种写法；其余成因一律退回旧的兜底句（那一句对
 * `no-line` / `no-content` / `denied` / `broken` 都还成立，逐条读数由
 * `identityMarkLines` 自己补在下面）。
 *
 * @param {string} [mark] {@link identityReadingOfCallbackLog} 的那一枚读数
 * @returns {string[]} 逐行（两行，与旧形状同长度）
 */
export function identityNotRecognizedLines(mark = "") {
  /** 旧兜底句（只改掉那句写死的成因）：成因由下一行 `identityMarkLines` 那条读数补齐。 */
  const noLine = [
    "  那条走得通的路（回读侧认回调自报的身份：它自己日志里那句 `callback sha=… pr=…`，",
    "  走 `get-build-stage` 的 `repo-cnb-trigger:r`，见 `identityOfCallbackLog`）**这一跑没认出",
    "  这一笔** —— 那几格日志里没有可供认出的那一行（成因见下一行读数），于是归属判据只剩",
    "  「sha 等不等」这一端，而自报的 sha 是合并态合成提交、与本跑预合并 sha 天然不同源（ISSUE #6473）。",
  ];
  /* 「认出来了却仍走到这一档」是**另一件事**（自报那份被判成别人的 / 归户没认下它），
   * 那时该指的不是补读权、也不是再读日志。其余成因（`no-line` / `no-content` / `denied` /
   * `broken` / `no-input`）一律落兜底句，逐条的成因读数由 `identityMarkLines` 补在下面。 */
  if (mark === "(read)") {
    return [
      "  那条出路**这一跑其实认出来了**（回调自报的身份读得到），而本跑那一笔仍没入账 ——",
      "  下一动作不是补读权、也不是再读日志，而是等本跑那笔回调送到（或 `pnpm ship --rerun-ci`）。",
    ];
  }
  return noLine;
}

/**
 * 「归属链被读权挡回来了」那一档的人读读数（ISSUE #6452）。
 *
 * 与 {@link unverifiedLines} 同档（都是 `2`、都是 fail-closed 拦合），但**下一动作
 * 完全不同**：那一档要的是「补读权」，而 PR 事件那枚令牌（`#3491`）上
 * `repo-cnb-history:r` **没有开关可改**（`#2551` 的实测表：PR 事件那枚 `CNB_TOKEN` 上
 * `repo-cnb-history` 一行是「未获授权 · 平台点名缺 repo-cnb-history:r」；官方
 * `build-in-env.md` §CNB_TOKEN 写明权限按事件可信度分档，`.cnb.yml` 里也记过
 * 同一件事）—— 把它印成「下一动作」等于把人指向一条走不通的路。可走的那两条是：
 *
 *   · 回读侧认**回调自报的身份**（它自己日志里那句 `callback sha=… pr=…`，
 *     `get-build-stage` 走 `repo-cnb-trigger:r` —— 派发那一跳用的就是它）；
 *   · 派发侧把预合并 sha 直接送进 `env`（`GA_CALLBACK_SHA`），回读侧按它定向枚举。
 *
 * ①这条出路**这一跑走没走通**由 `why.identity` 补一句（ISSUE #6476）：只把路线印成
 * 「可走的」而不说它为什么没走通，读者会照着去查一个「什么都读不回来」的函数。
 *
 * @param {{sn: string, sha: string, state: string, context: string, updatedAt?: string}} status 本族读数
 * @param {string} mergeSha 本跑的预合并 sha（缺失时为空串）
 * @param {Why} [why] 可选读数（`identity` 是「自报身份」这条路的缺席形态）
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）
 */
export function ownersDeniedLines(status, mergeSha, why = /** @type {Why} */ ({})) {
  /** @param {string} v 原值 @returns {string} 前 8 位（空串明写未标） */
  const short = (v) => (v === "" ? "(未标)" : v.slice(0, 8));
  return [
    "[ga-readout] 结论：exit 2 —— 本跑那一笔**绿红未知**（认不出归属：读不出来 ≠ 它是本跑的，不是本跑判红）",
    `[ga-readout]   回调 build=${status.sn || "(未标)"} · state=${status.state || "(空)"} · ` +
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      `绑 sha=${short(String(status.sha ?? ""))} · 本跑 sha=${short(String(mergeSha ?? ""))}`,
    "[ga-readout] 归属链那条列表路读不出来：PR 档令牌没有 `repo-cnb-history:r`（#3491），",
    "  而这一枚在 PR 事件上**没有开关可改**（#2551）—— 所以「补读权」不是下一动作；",
    "  #6606 起 PR 档**一次都不发**这类查询（注定 403 的请求不该每跑重发六次再念两行同义日志）。",
    /* 构建号已经在手上就念出来（ISSUE #6477 复核第二跑）：下面那几条可走的路都要先
     * 认出回调 build 是哪一笔、再读它的日志 —— 而那串号本格早就读到了。 */
    ...(buildNo(status)
      ? [`[ga-readout]   本跑那一笔的构建号已在手上：\`${buildNo(status)}\``]
      : []),
    /* 「这一跑也没认出这一笔」那句与它的**成因**必须一起变（ISSUE #6487 · PR #6487 现场）：
     * 旧话术把后半句写死成「它读到了 sha 却没有 `pr=`」，而现场那一跑的自报行是
     * `[ga-verdict] callback self sha=dfe7c1d4… pr=6487` —— 两枚都好好的，日志里那句
     * 「没认出来（那几格日志里没有这一行）」才是现场读数。写死一种成因 = 下一跑拿到的
     * 是一句**指错方向**的读数，而这里恰恰是被派来「说清为什么没走通」的那一处。 */
    ...identityNotRecognizedLines(why.identity),
    "  剩下的一条：派发侧把预合并 sha 直接送进 `env`",
    "  （`GA_CALLBACK_SHA`，见 `scripts/ci/ci-ga-verdict-callback.mjs`），回读侧按它定向枚举。",
    "  本笔已是终态 ⇒ 等的只可能是归属读数，而 403 下那一份**结构性**到不了（ISSUE #6477）。",
    /* ①这条路**这一跑**走到了哪一步（ISSUE #6476）：上面那句「也没认出这一笔」只说结论，
     * 成因有四种、下一步各不相同（换证据 / 换通路 / 看一眼执行者），逐条念。 */
    ...identityMarkLines(why.identity, why.identityText ?? ""),
  ];
}

/**
 * 本跑那一笔回调 build 的构建号（ISSUE #6477 复核第二跑）。
 *
 * 两处来源都认：`status.callbackSn`（`readCallbackStatus` 折好的那一枚，`target_url`
 * 缺席时它会退回 `callbackSnOf()`）、以及老的 `status.sn`（只认 `target_url`）。
 * 空串就是认不出 —— 调用方据此**不写**那条 `get-build-stage` 命令（不印一个空号）。
 *
 * @param {{callbackSn?: string, sn?: string}} status 本族读数
 * @returns {string} 构建号；认不出时空串
 */
export function buildNo(status) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  return String(status?.callbackSn ?? "").trim() || String(status?.sn ?? "").trim();
}

/**
 * 「这一格根本没有 `cnb` CLI」那一档的人读读数（ISSUE #6461）。
 *
 * 与 {@link ownersDeniedLines} 同档（都是 `2`、都是 fail-closed 拦合），但成因更前一层：
 * **执行者不在场**。此前它与「平台没答」共用同一句读数（`cnb` 不可用 / 平台没答），
 * 于是读的人去查令牌、查端点、查读权 —— 三条都不是病因，真正要做的只有一件事：
 * 把 `cnb` 装上（`.cnb/ci-image/Dockerfile` 里那一步，只有平台池那几条流水线吃它）。
 *
 * 这一档同样是「读不到 ≠ 它是本跑的」，退码一个字不改。
 *
 * @param {{sn: string, sha: string, state: string, context: string, updatedAt?: string}} status 本族读数
 * @param {string} mergeSha 本跑的预合并 sha（缺失时为空串）
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）
 */
export function absentLines(status, mergeSha, why = /** @type {Why} */ ({})) {
  /** @param {string} v 原值 @returns {string} 前 8 位（空串明写未标） */
  const short = (v) => (v === "" ? "(未标)" : v.slice(0, 8));
  const sn = buildNo(status);
  return [
    "[ga-readout] 结论：exit 2 —— 本跑那一笔**绿红未知**（认不出归属：读不出来 ≠ 它是本跑的，不是本跑判红）",
    `[ga-readout]   回调 build=${sn || "(未标)"} · state=${status.state || "(空)"} · ` +
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      `绑 sha=${short(String(status.sha ?? ""))} · 本跑 sha=${short(String(mergeSha ?? ""))}`,
    "[ga-readout] 成因：**这一格没有 `cnb` CLI**（spawn 层 ENOENT）—— 不是令牌、不是端点、",
    "  也不是读权：归属链与开跑前取证都经 `makeRunner()` 在 PATH 上找 `cnb`，找不到就一条请求",
    "  都发不出去。这一档此前与「平台没答」共用一句读数，读者会被指去查错的方向。",
    /* 构建号已经在手上时把它念出来（ISSUE #6477 复核第二跑）：现场那一跑的两条可走路线
     * 都要「先认出回调 build 是哪一笔、再读它的日志」—— 而那串号本格早就读到了，
     * 让读者自己去翻 status 是白付一次成本。认不出（`target_url` 缺席）就不写这行。 */
    ...(sn
      ? [
          `[ga-readout]   回调 build 的构建号已在手上：\`${sn}\` —— 装上 \`cnb\` 之后，`,
          // 格 id **不写死**：那条流水线不止一格，而 `stage-0` 通常是 `Prepare`（它把整段 sh
          // 回显一遍，读起来「有正文」却不是判定格 —— 规范里那条现场记过这件事）。加进归属绑定格
          // 之后判定格更不再固定是 `stage-0`，所以这里只给命令形状 + 按名字找 id 的方法。
          `  \`cnb build get-build-status --sn ${sn} -v\` 在 \`stages[]\` 里按格名 \`GA 结论判定\` 取它的 id，`,
          `  再 \`cnb build get-build-stage --sn ${sn} --pipelineId ${sn}-001 --stageId <那一格的 id> -v\`，`,
          "  读得到它自己日志里那句 `[ga-verdict] callback sha=… pr=…`（`repo-cnb-trigger:r`，",
          "  PR 档就有），归属链断掉时那条路走得通。",
        ]
      : []),
    "  下一动作：让本格的容器/节点上真的有 `cnb`（平台池那几条流水线吃的是",
    "  `.cnb/ci-image/Dockerfile`，那里已经装过：`npm install -g @cnbcool/cnb-cli`）。",
    "  装好之前退码仍是 2（fail-closed 拦合）；预算走不走满看本笔状态（ISSUE #6477）：",
    "  本笔已报终态 ⇒ 一眼收工（等下去的唯一指望是归属读数，而它与执行者同居一条链），",
    "  未终态 ⇒ 照旧等满（执行者缺席不是「本跑的回调不会来」）。",
    ...identityMarkLines(why.identity, why.identityText ?? ""),
  ];
}

/**
 * 「这一笔的 PR 号读到了、但归属链没给出它绑的 sha」那一档的人读读数（ISSUE #6472）。
 *
 * 与 {@link unverifiedLines} **判的不是同一件事**：那一档是「连这笔是谁都读不出来」，
 * 而这一档的形态是**认出来了**（`build get-build-logs --sn <构建号>` 回了一条记录、
 * 自报的 PR 号就是本跑，见 `belongsToOtherRun` 那一层），只是那条记录里**没有 sha
 * 字段** —— 少一枚「能对上号」的证据，不等于来路不明。
 *
 * 现场（PR #6466 · `cnb-9kj-1k9fvtout5`）这一跑退 `2` 的读数正是这样：记录带
 * `title`（`… (#6466)`）、sha 为 null ⇒ `ownerOf().sha` 空 ⇒ 上一版把它算进
 * 「认不出归属」，一笔终态的本跑回调既折不成红也别无下一步。
 *
 * 收工时说清「认得出、但缺哪一枚」，下一动作是**补那条记录上的 sha**（派发侧把
 * 预合并 sha 送进 `env`，`GA_CALLBACK_SHA`）—— 不是补读权、不是等下一个回调。
 *
 * @param {{sn: string, sha: string, state: string, context: string, updatedAt?: string}} status 本族读数
 * @param {string} mergeSha 本跑的预合并 sha（缺失时为空串）
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）
 */
export function ownerShaMissingLines(status, mergeSha) {
  /** @param {string} v 原值 @returns {string} 前 8 位（空串明写未标） */
  const short = (v) => (v === "" ? "(未标)" : v.slice(0, 8));
  return [
    "[ga-readout] 结论：exit 2 —— 这一笔回调**认得出是本跑的**，但它绑的 sha 读不到",
    `[ga-readout]   回调 build=${status.sn || "(未标)"} · state=${status.state || "(空)"} · ` +
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      `绑 sha=${short(String(status.sha ?? ""))} · 本跑 sha=${short(String(mergeSha ?? ""))}`,
    "[ga-readout] 归属链回了一条记录、自报的 PR 号就是本跑（`belongsToOtherRun` 已认下），",
    "  可那条记录里**没有 sha 字段** —— 少的是一枚能对上号的证据，不是「来路不明」。",
    "  判红 / 判绿要的正是那一枚（读不出来 ≠ 它是本跑的），所以这一笔仍走 exit 2。",
    "[ga-readout] 下一动作：让派发侧把预合并 sha 直接送进 `env`（`GA_CALLBACK_SHA`，见",
    "  `scripts/ci/ci-ga-verdict-callback.mjs`），或让回调记录带上它自己的 `sha`；",
    "  补读权不是这一档的出路（记录读到了，缺的是记录里那个字段）。",
  ];
}

/**
 * 「看见的那一笔回调是**别的跑的**」那一档的人读读数。
 *
 * 与 {@link ownersDeniedLines} / {@link ownerShaMissingLines} 的**现场形态不同**：
 * 那两档是「本跑那一笔读不出来」，而这一档是**读出来了、并且认得出它不是本跑的**
 * （`belongsToOtherRun` 已按自报 PR 号 / 绑的 sha 认下）—— 归属链与回调自报身份
 * **都工作了**，缺的是「本跑自己的那笔回调」还没送到。
 *
 * 现场（PR #6466 · `cnb-6fk-1k9g1p35t` · stage-0）：回调 `b40a63d8` 自报 `pr=6466`，
 * 而入账判据比的是 PR 号这一端 —— 它是本 PR 的、只是不是**这一跑**（那一笔挂在
 * 被 `cancel-in-progress` 换代的上一代 run 上）。此前这一档落到 `ownersDeniedLines`，
 * 念成「本跑那一笔**认不出归属**」并把人指去补读权 / 送 `GA_CALLBACK_SHA` —— 那两条
 * 在「已经认出来了」的现场都不成立。判据一个字不改（退码仍是 `2`，fail-closed 拦合），
 * 变的只是成因与下一动作。
 *
 * @param {{sn: string, sha: string, state: string, context: string, updatedAt?: string}} status 本族读数
 * @param {string} mergeSha 本跑的预合并 sha（缺失时为空串）
 * @param {Array<{sn?: string, sha?: string, pr?: string, state?: string}>} [others] 认得出不属于本跑的那几笔
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）
 */
export function otherRunLines(status, mergeSha, others = []) {
  /** @param {string} v 原值 @returns {string} 前 8 位（空串明写未标） */
  const short = (v) => (v === "" ? "(未标)" : v.slice(0, 8));
  const seen = (Array.isArray(others) ? others : []).slice(0, 3).map(
    (item) =>
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      `  · build ${String(item?.sn ?? "").trim() || "(未标)"} · ` +
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      `自报 pr=${String(item?.pr ?? "").trim() || "(未标)"} · ` +
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      `绑 sha=${short(String(item?.sha ?? ""))} · state=${String(item?.state ?? "").trim() || "(空)"}`,
  );
  return [
    "[ga-readout] 结论：exit 2 —— 平台上那一笔回调**是本 PR 的、但不是本跑的**",
    `[ga-readout]   回调 build=${status.sn || "(未标)"} · state=${status.state || "(空)"} · ` +
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      `绑 sha=${short(String(status.sha ?? ""))} · 本跑 sha=${short(String(mergeSha ?? ""))}`,
    ...(seen.length > 0 ? ["[ga-readout]   认得出不属于本跑的那几笔："] : []),
    ...seen,
    "[ga-readout] 归属链与回调自报身份都工作了：回读格认得出它是谁、也认得出它不是这一跑的",
    "  （`belongsToOtherRun` 按自报 PR 号 / 绑的 sha 认下）—— 缺的不是读权、也不是 sha 读数，",
    "  而是**本跑自己的那笔回调还没送到**。",
    "[ga-readout] 下一动作：等本跑那笔回调（`pull_request` build 被 `cancel-in-progress` 换代之后，",
    "  上一代 run 的回调会挂在一笔永远等不到 PR 事件的旧 sha 上，这个窗口可以很长）；",
    "  `pnpm ship --diagnose` 看本跑那一笔的构建终态，必要时 `pnpm ship --rerun-ci` 重派流水线。",
    "  这一档判红没有依据、判绿更没有，所以退码仍是 2（fail-closed 拦合）。",
  ];
}

/**
 * 本跑窗口里两条「归属从哪来」的读数，连「只说一次 + 不掺机器档」的策略一起住这里：
 *   · **这一行比本跑还老** ⇒ 很可能是上一跑复用同一枚预合并 sha 的结论（ISSUE #6624）；
 *   · **这一行在本跑期间从不存落到终态** ⇒ 反过来，它就是本跑那一笔（ISSUE #6627）。
 *
 * ## 为什么有这一格
 *
 * 预合并 sha 是「分支 tip ⊕ 目标分支」的函数：网页点「重新构建」**不改 tip** ⇒ CNB 复用同一枚
 * 合成提交 ⇒ **上一跑**那笔回调写的终态行在 sha 上与本跑逐字相同，`belongsToOtherRun`
 * （比自报 PR 号、比绑的 sha）两层全都分不出来。现场（PR #6571 · 重建 `cnb-uqb-1k9l82tsj`，
 * 13:46:40 起跑、33s 收工）：拿的是 12:32 那一跑的行 `cnb-02k-1k9l3ufqb`，而同一时刻 GA 侧
 * 新派发的 run 48981600142 **还在跑** —— 用户原话「GA 那边还在跑，cnb 这边已经判结束了」。
 *
 * ## 为什么只说不摘行
 *
 * 摘掉旧行（「早于本跑 ⇒ 当没有这行」）实测撞掉 33 条既有契约 —— #6477 那一族钉的就是
 * 「本笔已终态 + 归属结构性读不出 ⇒ 一眼收工」。根因是 PR 档上回读格**没有第二枚分辨器**：
 * 本跑早到的判决与上一跑的旧判决，除了时间之外读数完全同值，而时间两形同值。真要修，
 * 得让每一跑有自己的对号证据（派发侧送 `GA_CALLBACK_SHA`，或平台重建时换掉预合并 sha）。
 * 于是这一格做能做实的那一半：**把「手上的结论可能是旧的」与「怎样才拿得到新的」说出来**，
 * 判决与退码一个字不改。
 *
 * 策略（只说一次 / `--json` 不掺散文）也住在这里：回读格本体已贴着 `max-lines` 的余量
 * （ISSUE #6491），追加话术的方向就是往外搬。
 *
 * @param {{json?: boolean, log: (line: string) => void}} io 出口
 * @returns {(status: {emerged?: boolean, stale?: {at?: string, sn?: string, state?: string} | null}, runStartMs: number) => void}
 *   每轮调一次：`emerged` 只在第一次成立时念一句；`stale` 只在第一次在场时念那三行；
 *   `--json` 那一档一个字都不吐（机器读数仍只有一行）
 */
export function makeRunWindowObserver({ json = false, log }) {
  let warned = false;
  let announced = false;
  return (status, runStartMs) => {
    /* 归属由「本跑期间出现」证明 ⇒ 说一次（ISSUE #6627）。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    if (status?.emerged === true && !announced && !json) {
      announced = true;
      log(
        "[ga-readout] 归属：这一行在本跑期间从「一行都没有」落到终态 ⇒ 认定是本跑那一笔" +
          "（那条 context 只由本跑的回调写；出现时机即在手的证据，ISSUE #6627）",
      );
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    const stale = status?.stale;
    if (stale === null || stale === undefined || warned) {
      return;
    }
    warned = true;
    if (json) {
      return;
    }
    /** @param {unknown} v 任一整读数 @returns {string} 空值念成「未标」 */
    const short = (v) => String(v ?? "").trim() || "(未标)";
    log(
      `[ga-readout] ⚠️ 这一行写在本跑开跑之前（行 ${short(stale.at)} ＜ 本跑 ${new Date(runStartMs).toISOString()}）` +
        "⇒ 很可能是**上一跑**对同一枚预合并 sha 的结论（ISSUE #6624）",
    );
    log(
      `[ga-readout]   那一笔回调 build=${short(stale.sn)} · state=${short(stale.state)}；` +
        "网页「重新构建」不改分支 tip ⇒ CNB 复用同一枚合成提交",
    );
    log(
      "[ga-readout]   判决照旧入账（本单不摘行：摘它会改掉 #6477 那一族「一眼收工」的契约）——" +
        "要拿属于本跑的新结论，请推一笔换 tip（`pnpm ship --rerun-ci`），再点重建只会再看见这一行。",
    );
  };
}
