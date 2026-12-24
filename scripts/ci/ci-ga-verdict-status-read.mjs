#!/usr/bin/env node
/**
 * ci-ga-verdict-status-read.mjs —— 本族 commit-status 读数归属（从 ci-ga-verdict-status.mjs 拆出）。
 */
import { field, pipelineIdOf, snOfTargetUrl, STATUS_PREFIX } from "./ci-ga-verdict-ids.mjs";
import { belongsToOtherRun, ownerOf } from "./ci-ga-verdict-owner.mjs";
import { callbackSnOf } from "./ci-ga-verdict-probe.mjs";

const NON_TERMINAL_STATES = new Set(["", "pending", "running", "queued", "waiting"]);

/**
 * 平台真的报了终态的那几个词。
 *
 * 与 {@link NON_TERMINAL_STATES} 刻意**不是**补集：前者是「还没轮到 / 在跑」的白名单，
 * 后者只认这三个 —— 平台将来多出一个没人见过的状态词时，它既不算终态、也不进白名单，
 * 回读格于是照旧等（证据不全不作恶），而不是凭空替它收工。
 */
const TERMINAL_MARKERS = new Set(["success", "failure", "error"]);

/**
 * 从 `ListPullCommitStatuses` 的应答里取本族 context 的**本跑终态**。
 *
 * 同一条 context 平台按「后写覆盖前写」收（探针 `cnb-edc-1k6subhok` 一族）；
 * 多条并存时取 `updated_at` 最新的那条，不按数组顺序猜。非终态（pending /
 * running）也算一条读数，由调用方继续等。
 *
 * 两处收窄：
 *
 *   · **先按归属筛**（{@link belongsToOtherRun}）：`owners` 里认得出「这笔回调绑的是
 *     哪个 sha」、而它**不是**本跑的 sha 时，这条 status 不计入候选 —— 它是「平台上
 *     另有一笔旧判决」，不是「本跑判了什么」；
 *   · **再判「同一跑里的新旧」**：候选里认得出流水线 id 时只跟**同一 id** 的候选比
 *     时间。换了代（本跑的回调挂在一笔被判成 `cancel-in-progress` 的旧 sha 上）时，
 *     旧代那条可能比新代**晚写** —— 跨代比时间会把新代的绿被旧代的红翻掉。
 *
 * `others` 是本读数**看见了但没入账**的那些，只作日志读数用；它不参与退码判定 ——
 * 不入账与「没有」在判决上是同一档（继续等 / 没判过）。
 *
 * @param {unknown} payload 平台应答（数组 / `{data:[]}` / `{data:{statuses:[]}}`）
 * @param {{sha?: string, headSha?: string, pr?: string}} [run] 本跑读数：预合并 sha、本分支头 sha、本 PR 号
 * @param {Map<string, string | {sha?: string, title?: string, eventUrl?: string, selfReported?: boolean}>} [owners]
 *   构建号 → 那笔回调 build 的归属读数（sha / title / eventUrl；老的纯 sha 串兼容）
 * @param {{payloadSha?: string, ownersRead?: boolean, ownersUnanswered?: Set<string>,
 *   byRunSha?: Map<string, {sha?: string, title?: string, eventUrl?: string}>,
 *   fromTargetUrl?: number, denied?: boolean, absent?: boolean, runStartMs?: number,
 *   sawAbsentBefore?: boolean,
 *   identityOf?: (sn: string) => {pr: string, sha: string}}} [evidence]
 *   认不出来时该怎么说 ：`payloadSha` 是应答信封顶层的
 *   sha（本跑的预合并 sha，与这次请求同源），`ownersRead` 表示归属链**跑过**
 *   （哪怕是空表），`ownersUnanswered` 是**真发过请求、平台没给出可用记录**的那几串
 *   sn。三枚只服务 `unverified` 那一个读数，一律不参与「入不入账」的判定。
 *   `absent` 表示**这一格根本没有 `cnb`**：它比 403 更前一层，下一动作是
 *   「把工具装上」而不是「换证据 / 补读权」。
 *   `denied` 表示归属链**被读权挡回来了**：这一档不许被读成「问过、
 *   平台没给出记录」（那是「认不出归属」，处置是收工），而是「这条路走不通」（处置是
 *   照旧等满预算）。
 *   `identityOf(sn)` 是**不依赖构建历史读权**的归属证据：按构建号读回
 *   回调 build 自己的日志、从里面认出它自报的 `pr=` / `sha=`。调用方带缓存注入；不给
 *   就整条退回原来的三层判据。
 *   `runStartMs` 是**本跑回读格的起始时刻**：终态行的 `updated_at` 早于它 ⇒
 *   那一行不是本跑写的（重建复用同一枚预合并 sha 时，看到的是上一跑的结论），对本跑当作没有行、
 *   继续等覆盖。不给 / 读不出那一枚时间 ⇒ 不挡，行为与改动前逐字相同。
 *   `sawAbsentBefore`= 本进程**上一眼曾看见这一族一行都没有**。它与本格自己算出的
 *   终态合起来 ⇒ 「这一行是在本跑期间出现并落终态的」= 归属证据（那条 context 只由本跑的回调写，
 *   GA 判完才派发）：此时 `unverified` 不成立，红照旧折红、不再降级成「没判过」。
 *   不给（第一眼就已是终态行 —— 来路不明， 那一形）⇒ 处置一字不改。
 *   `byRunSha` / `fromTargetUrl` 只服务「按本跑 sha 枚举出来的那一笔」：
 *   前几环都从 `target_url` 起头，而平台那份 status 项可以不带它 —— 于是 status 项
 *   既认不出构建号、又说不出归属，此时**按本跑预合并 sha 枚举命中的那几笔**就是本跑
 *   的身份读数。两枚都只是读数，判决仍走 `verdictFromStatus` 那一个出处。
 * @returns {{present: boolean, state: string, context: string, sha: string, sn: string, callbackSn: string, pr: string, updatedAt: string, mergeSha: string, denied: boolean, absent: boolean, terminal: boolean, unrecognizedTerminal: boolean, ownerShaMissing: boolean, selfReported: boolean, stale: {at: string, sn: string, state: string} | null, emerged: boolean, others: Array<{context: string, state: string, sha: string, sn: string, pr: string}>, unverified: boolean}}
 *   `mergeSha` 是**本跑的预合并 sha**（`run.sha` 缺席时取应答信封那一份，该次现场）：
 *   判红那一行的归属读数靠它，别让「--sha 与平台注入都缺席」把一条认得出的读数念成
 *   「归属不可判」。
 */

export function readCallbackStatus(payload, run = {}, owners = new Map(), evidence = {}) {
  const data = field(payload, "data");
  const raw =
    [payload, data, field(data, "statuses"), field(payload, "statuses")].find((candidate) =>
      Array.isArray(candidate),
    ) ?? [];
  const ours = raw.filter((item) => {
    const context = String(field(item, "context") ?? "");
    return context.startsWith(STATUS_PREFIX);
  });
  /** @type {Array<{context: string, state: string, sha: string, sn: string, pr: string}>} */
  const others = [];
  /* 「按本跑预合并 sha 枚举出来的那一笔」：status 项不带 `target_url`
   * 时认不出构建号，可这不等于「本跑没判过」—— 归属链的另一端已经按本跑 sha 问出了
   * 那笔回调。它的身份读数单独记下：只在这一条 status 自己能认出的证据全缺席时兜底，
   * 判决一个字不改（入账 / 折码仍走原有那一条链）。 */
  const byRun = new Map(
    [...(evidence.byRunSha instanceof Map ? evidence.byRunSha : new Map())].map(([sn, owner]) => [
      sn,
      ownerOf(owner),
    ]),
  );
  /** 兜底身份读数：本跑 sha 枚举只命中一笔时才用它（多笔时「这条 status 是哪一笔」无解）。 */
  const onlyOneEnum = byRun.size === 1 ? [...byRun].at(0) : undefined;
  /* status 项自己那一份自报身份：回调 build **自己的日志**里那句
   * `callback sha=… pr=…` —— 唯一一条**不要构建历史读权**的归属证据（三环都要
   * `repo-cnb-history:r`，PR 档拿不到，；而日志走 `repo-cnb-trigger:r`，就是派发
   * 那一跳用的那枚）。归属链没认出这一笔时用它补位，认出来了就以归属链那份为准
   * （同一判据、同一个 `belongsToOtherRun`）。 */
  /**
   * 认一条 status 对应的回调 build 是**谁**。
   *
   * 构建号只从 `target_url` 起头，而平台那份 status 项**不是总给它**（ 现场一条
   * 都没有； 那一跑靠 `onlyOneEnum` 兜的 `latestSn`）。旧写法在 `target_url`
   * 缺席时直接返回空 —— 于是注入的 `identityOf` **一次都没被调用**，那条唯一不要
   * 构建历史读权的自报身份路白放着，本跑那一笔终态被念成「认不出归属」、恒退 `2`
   * （PR  · `cnb-83-1k9g3eqtu` 现场）。
   *
   * 回落到 `onlyOneEnum` 的前提是「本跑 sha 只枚举出一笔」——那是同一条兜底
   * （`latestSn` 也用它），多笔时「这条 status 是哪一笔」本来就无解，不猜。
   *
   * @param {unknown} item 一条候选 commit-status
   * @returns {{pr: string, sha: string, selfReported: boolean}} 自报的身份；认不出时两枚空串
   */
  const describedOf = (item) => {
    const linked = snOfTargetUrl(field(item, "target_url"));
    const sn = linked === "" ? (onlyOneEnum?.[0] ?? "") : linked;
    /* `identityOf` 是注入面（调用方自己带缓存，别在这里每眼重读日志）；不给就不认，
     * 退回原来的三层判据 —— 与「证据缺席不作恶」同一条。
     * ⚠️ 这里**只借构建号、不借归属**：枚举出来的那一笔用它去问自报身份是安全的
     * （那一环本来就按本跑预合并 sha 收窄过），而 `belongsToOtherRun` 那一步照旧
     * 只看 `target_url` 认得出的那一笔 —— 别把「兜底读数」变成第二条入账路。 */
    if (sn === "" || !(evidence.identityOf instanceof Function)) {
      return { pr: "", sha: "", selfReported: false };
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const hit = evidence.identityOf(sn) ?? { pr: "", sha: "" };
    /* 这一份是**回调自己报的**（不是归属链查回来的）：它带的 sha 是合并态合成提交，
     * 与本跑预合并 sha 天然不同源 ⇒ {@link belongsToOtherRun} 的第二层不许拿它做等号
     * 。认不出来（两枚都空）时这一枚也就没有意义。 */
    return { pr: hit.pr, sha: hit.sha, selfReported: hit.pr !== "" || hit.sha !== "" };
  };
  const mine = ours.filter((item) => {
    const sn = snOfTargetUrl(field(item, "target_url"));
    const fromChain = ownerOf(owners.get(sn));
    const described = describedOf(item);
    /* 归属链没认出这一笔 ⇒ 用它自报的那一份；`selfReported` 一起带上，让第二层知道
     * 这枚 sha 不是归属链查回来的。归属链认出来了就以它为准 —— 那一份
     * 是同源的 sha，比自报的那一枚更能证明「是不是本跑」。 */
    const owner =
      fromChain.sha !== "" || fromChain.pr !== ""
        ? fromChain
        : {
            ...fromChain,
            pr: described.pr,
            selfReported: described.selfReported,
            sha: described.sha,
          };
    if (belongsToOtherRun(owner, run)) {
      others.push({
        context: String(field(item, "context") ?? ""),
        pr: owner.pr,
        sha: owner.sha,
        sn,
        state: String(field(item, "state") ?? field(item, "status") ?? "").toLowerCase(),
      });
      return false;
    }
    return true;
  });
  /** @param {unknown} item 一条候选 commit-status */
  const readOf = (item) => ({
    at: String(field(item, "updated_at") ?? field(item, "created_at") ?? ""),
    id: pipelineIdOf(field(item, "context")),
  });
  let latest;
  if (mine.length > 0) {
    latest = mine[0];
    for (const item of mine.slice(1)) {
      const candidate = readOf(item);
      const best = readOf(latest);
      const sameRun = candidate.id !== "" && candidate.id === best.id;
      /* 同一跑：后写覆盖前写；跨代：**先到者为准**（只让同 id 的候选互相比时间）。 */
      if (sameRun && candidate.at >= best.at) {
        latest = item;
      }
    }
  }
  /* 「这一行是谁写的」此前没人问。预合并 sha 是「分支 tip ⊕ 目标分支」的函数，
   * 而网页点「重新构建」**不改 tip** ⇒ 复用的还是同一枚合成提交，于是**上一跑**那笔回调写的终态行
   * 在 sha 上与本跑逐字相同 —— `belongsToOtherRun` 那两层（比 sha、比 PR 号）全都判不出它不是本跑的。
   * 现场（PR  · 重建 `cnb-uqb-1k9l82tsj`，13:46:40 起跑，33s 收工）：
   *   L17 `…state=error ⇒ 这一笔没有可用判决（已是终态，已等 0m / 预算 70m）`
   *   L20 `回调 build=cnb-02k-1k9l3ufqb · state=error · 绑 sha=(未标) · 本跑 sha=337450e8`
   * 而同一时刻 GA 侧那次新派发（run 48981600142，13:46）**还在跑**（conclusion 为空）——
   * 用户原话「GA 那边还在跑，cnb 这边已经判结束了」就是这一形。
   *
   * ⚠️ 这里**只出读数，不摘行、不改判决**（本单一度试过「早于本跑 ⇒ 当没有这行」，实测撞掉
   * 33 条既有契约 ——  那一族钉的就是「本笔已终态 + 归属结构性读不出 ⇒ 一眼收工」。根因是
   * PR 档上回读格**无从分辨**「本跑早到的判决」与「上一跑复用同一枚 sha 的旧判决」：唯一的
   * 分辨器是时间，而时间两形同值。要真正修掉它，得让**每一跑有自己的对号证据**（派发侧带上
   * `GA_CALLBACK_SHA` / 重建时平台换掉预合并 sha），不是在这里改严判据。
   * 于是这一格做能做实的那一半：**把「这行写在本跑开跑之前」说出来**，让读者知道手上的
   * 结论可能是旧的、以及怎样才拿得到新的（换 tip，不是点重建）。
   * `runStartMs` 缺席 / 那一枚时间读不出（空、非 ISO）⇒ 一律 `null`，行为与改动前逐字相同。 */
  const staleRow = (() => {
    const startMs = evidence.runStartMs;
    if (latest === undefined || typeof startMs !== "number" || !Number.isFinite(startMs)) {
      return null;
    }
    const at = readOf(latest).at;
    const writtenAt = Date.parse(at);
    if (!Number.isFinite(writtenAt) || writtenAt >= startMs) {
      return null;
    }
    return {
      at,
      sn: snOfTargetUrl(field(latest, "target_url")),
      state: String(field(latest, "state") ?? field(latest, "status") ?? "").toLowerCase(),
    };
  })();
  /* 本跑那一笔的**身份读数**（）：判红时「这条红是谁的」此前只能翻另一张单子的
   * 日志才拿得到 —— status 项自己带着 context / target_url / updated_at，那串 sn 还
   * 能回查到它绑的 sha。于是把「我读到的是哪一条」一并交出去，判红那一行就能自己说清。
   * 取不到（`latest` 缺席）时一律空串：认不出不是判据，只是读数缺席。 */
  const latestFromUrl = latest === undefined ? "" : snOfTargetUrl(field(latest, "target_url"));
  /* 这一条 status 自己认不出构建号（平台没给 `target_url`）、而归属链按本跑 sha
   * 恰好枚举出一笔 ⇒ 用那一笔的身份读数兜底。 */
  const latestSn = latestFromUrl === "" ? (onlyOneEnum?.[0] ?? "") : latestFromUrl;
  /* 「这一笔认不出是谁的」= 归属表里**没有它的读数**，而本跑的预合并 sha 与归属链
   * **都问过**（ 第三跑的现场）：那一跑环 1 定向查、环 2 翻页全 403（PR 档令牌
   * 没有 `repo-cnb-history:r`，§3491），于是 `owners` 是空的；而 `` 的安全边际
   * 把「认不出 ⇒ 照旧入账」当成了结论 —— 结果是**一笔来路不明的 status 直接判红**。
   *
   * 这与 `attributionLines` 对同一笔的读数**直接打架**：那边写的是「归属不可判：缺
   * sha 读数」，这边却折了红。认不出不是判据（读不出来 ≠ 它是本跑的），所以这一档
   * 与「别人的」同档：不入账、念清楚、退 `2`（fail-closed 拦合）。
   *
   * 只在**证据问过、而读不出来**时成立：本跑 sha 缺席、或归属链这一眼压根没问
   * （`ownersRead` 缺省 `true`，用例给假执行者时按「问过」算），一律保持从前的
   * 「照旧入账」—— 证据不全不许拿「我不知道」替读者判红。 */
  /* 「认不出」判的是**值**，不是键在不在：调用方会先把每串 sn 预付成空串（认过就不再
   * 翻列表的那份缓存），所以 `has()` 恒真 —— 拿它当判据等于这条判据永远不成立。
   *
   * 但「值是空的」还不够：归属链
   * 两环都跑了、都答了空，而本跑那一笔**明明是 `state=pending`**（未终态、该继续等
   * 那 70m 预算），却被判成「认不出归属」一秒收工，话术还把下一动作指到补读权 ——
   * `pending` 这一档从来不需要 sha 才能判：它没结论，等就是了。
   * 所以 `unverified` 只在**本笔已是终态候选**、且归属链**问过平台却没给出记录**
   * 时成立：两枚证据（`ownersUnanswered` 点名的 sn、或「一笔都没问成」这一整表缺席）
   * 任一在场即可。没问过（用例给假执行者 / 平台没答 / 本笔 pending）⇒ 保持从前的
   * 「照旧入账」，一个退码都不改。 */
  /* **回调自报的身份也算「认出来了」**：那一跑三环全 403（`owners` 为空），而 `identityOfCallbackLog` 从回调 build
   * **自己的日志**里读出了 `callback sha=7834f58e pr=6466` —— 归属其实认得出来，缺的
   * 只是「记录里那个 sha」这一条路。旧判据只看 `owners`，于是这条现成的自报身份被
   * 浪费掉，日志念的是「认不出归属」。所以身份读数提到前面算（`describedOf` 的缓存
   * 由调用方注入），`ownerAsked` / `ownerShaMissing` / `unknownOwner` 都改看它。
   *
   * 身份读数先看归属表的 sn 那一项；`target_url` 缺席时那一项根本查不到（`latestSn`
   * 是从「按本跑 sha 枚举出来的那一笔」兜底来的，不在 `owners` 里）⇒ 用它自己的读数。 */
  /* 身份读数提两层来源：先看回调**自己的日志**自报的那一份
   * （`describedOf`，上游 `` 已把它接上并带上 `selfReported`），再退回归属链那条
   * 记录里 `title` 自报的 PR 号（`ownerOf` 已折好）—— 后者是「记录读到了、只是没有
   * sha 字段」那一形（PR  · `cnb-9kj-1k9fvtout5`）唯一的对号证据。两处都认不出来
   * 才是真的「认不出」。 */
  const selfDescribed = (() => {
    const described =
      latest === undefined ? { pr: "", sha: "", selfReported: false } : describedOf(latest);
    if (described.pr !== "" || described.sha !== "") {
      return described;
    }
    const fromChain = ownerOf(latest === undefined ? undefined : owners.get(latestSn));
    return { pr: fromChain.pr, sha: fromChain.sha, selfReported: false };
  })();
  const latestOwner = (() => {
    if (latest === undefined) {
      return ownerOf("");
    }
    if (onlyOneEnum !== undefined && latestFromUrl === "") {
      const enrolled = onlyOneEnum[1];
      /* 记录读回来了、可它**没有 sha 字段**（PR  那一形）⇒ 这一项给不出对号
       * 证据，而回调**自己的日志**里那句自报身份就有。`selfReported` 一起带上，人读面
       * 据此不拿这枚 sha 做等号。 */
      if (enrolled.sha === "" && selfDescribed.pr !== "") {
        return selfDescribed;
      }
      return enrolled;
    }
    /* 归属表认出来了就以它为准（同一判据，`belongsToOtherRun` 已认下）；认不出来就
     * 退回回调**自己的日志**自报的身份—— 那是唯一一条不要
     * 构建历史读权的证据（`repo-cnb-trigger:r`），而归属表恰恰是在 403 那一档恒空的。
     * 判红 / 判绿那一行于是念得出「这笔绑的是哪个 sha、自报的是哪张 PR」，读者不必
     * 先去补一枚 PR 档上根本没有开关的读权。 */
    const fromChain = ownerOf(owners.get(latestSn));
    if (fromChain.sha !== "" || fromChain.pr !== "") {
      return fromChain;
    }
    /* `selfReported` 一起交出去：人读面（`attributionLines`）据此不拿这枚 sha 做等号
     * —— 自报的 sha 是合并态合成提交，等号必然不等。 */
    return {
      ...fromChain,
      pr: selfDescribed.pr,
      selfReported: selfDescribed.selfReported,
      sha: selfDescribed.sha,
    };
  })();
  const ownerValue = latestOwner.sha;
  const ownerAsked =
    latestSn !== "" &&
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    (evidence.ownersUnanswered?.has?.(latestSn) === true ||
      (evidence.ownersUnanswered === undefined && owners.size === 0));
  /* 读权被拒这一枚：三环里有任何一环 403 ⇒ 归属表为空这件事**不是**
   * 「问过没答」，而是「这条路走不通」。回读格据此不许提前收工、也不许把「补读权」
   * 印成下一动作 —— 判据在调用方，这里只把读数交出去。 */
  const denied = evidence.denied === true;
  /* 「这一格根本没有 `cnb`」：由调用方把 {@link ABSENT_MARK} 折成布尔再传进
   * 来。**读数自带这一枚**，不让调用方拿「归属表是不是空的」去猜 —— 现场（PR  ·
   * `cnb-tvv-1k9fpk6im`）那一跑里归属表**非空**（环 1 / 环 3 先认出了一笔，才在环 2 上撞到
   * `ENOENT`），于是「表空 ⇒ 没答 / 表非空 ⇒ 被挡」这个二分把它读成了「没答」，L660 念的
   * 是「认不出归属」而不是「这一格没有 cnb」。 */
  const absent = evidence.absent === true;
  /* 「归属链认得**这一笔**、但读不到它绑的 sha」：PR  现场
   * （`cnb-9kj-1k9fvtout5`）的形态 —— `get-build-logs --sn` 回了记录带 `title`
   * （`… ()`），而这条记录上**没有 sha 字段**；于是 `ownerOf` 的 `.sha` 空着，
   * `unknownOwner` 成立，整条判据把它读成「认不出是谁的」⇒ 一笔 `state=error` 的
   * 本跑终态既折不成红也收不了工，退 `2`。
   *
   * 认没认出归属与「读没读到 sha」是两件事：记录在、且自报的 PR 号就是本跑，那就
   * 已经认出来了 —— 少一枚 sha 只是少一条能对上号的路，不是「来路不明」。
   * 判据只加宽「认出」这一侧：真的没有记录（表里没有它）时 `unknownOwner` 照旧成立。 */
  const ownerIdentified = latestOwner.sha !== "" || latestOwner.pr !== "";
  const unknownOwner =
    latest !== undefined && latestSn !== "" && ownerValue === "" && ownerAsked && !ownerIdentified;
  /* 只有**已经报出终态**的那一笔才谈得上「认不出 ⇒ 不许折红」：`pending` / `running`
   * 这类本来就没有结论可折，它们的处置是「继续等」，与归属读没读到无关。 */
  const terminalish =
    latest !== undefined &&
    !NON_TERMINAL_STATES.has(
      String(field(latest, "state") ?? field(latest, "status") ?? "").toLowerCase(),
    );
  /* 本笔**是不是已经报出终态**。与 {@link terminalish} 的差别：
   * 后者是「不在非终态集合里」（空串 / `pending` / `running` / `queued` / `waiting`
   * 之外都算），而现场那一跑把 `state=error` 的**终态**回调念成「未终态，继续等」——
   * 收工判据全都没生效，70m 预算一眼一眼走满（`cnb-3jn-1k9fuqqso` · stage-0 · 2m27s 才是
   * 上一版收工后的读数）。所以把「终态」这一枚独立交出去，由回读格自己拿它看「还值不值得等」：
   * 回读格那一行的词表是 {@link TERMINAL_STATES}（`success` / `failure` / `error`），
   * 与折码那一个出处同源 —— 这里只做**读数**，不改任何判决。 */
  const latestState = String(
    latest === undefined ? "" : (field(latest, "state") ?? field(latest, "status") ?? ""),
  ).toLowerCase();
  const terminal = TERMINAL_MARKERS.has(latestState);
  /* 本跑的预合并 sha 有没有读到（ 的三层来源：`--sha` / 平台注入 / 应答信封）。
   * 它是「认不出归属」那一档的前提之一：连「本跑是哪一笔」都还不知道时，判「认不出」
   * 等于拿缺席当结论（证据不全不作恶）。 */
  const mineKnown =
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    String(run?.sha ?? "").trim() !== "" || String(evidence.payloadSha ?? "").trim() !== "";
  /* 「本笔已是终态，但我不认识它」。
   *
   * 与 {@link unverified} **不是**同一档，差别在 `mineKnown`：那里要求本跑 sha 读到过
   * （才有资格说「读回来这串 sha 不是我的」），而现场的形态恰恰是**本跑 sha 一个都没
   * 读到**（`--sha ""`、平台注入不进容器、信封顶层也没有）—— 于是 `mineKnown` 恒假、
   * `unverified` 恒假，这一笔 `state=error` 的终态回调既折不成红（认不出是谁的）、
   * 也收不了工，只能每一眼念一次「state=error（未终态）」把 70m 预算走满。
   *
   * 收工的依据不是「认出了它是谁的」，而是**再等下去也不会有新读数**：平台已经对这一笔
   * 报出终态（`error` / `failure` / `success`），status 不会因为多等 70m 而改变；变的只
   * 可能是「归属读数到了」—— 而归属链在**执行者缺席 / 全 403** 时结构性地到不了
   * （`absent` / `denied`），这两种都不是「等一等就有」。
   *
   * 退码一个字不改：这一档仍是 `2`（没判过、fail-closed 拦合）。差别只在「不必把预算
   * 花在一个已经落定、而我又认不出归属的读数上」，以及话术说得出成因。
   *
   * 三枚条件缺一不可（ 线上复核那一跑读出来的）：
   *   · `latest` 在场、且**平台真的报了终态**（{@link TERMINAL_MARKERS}）；
   *   · `ownerValue === ""` —— 归属读数没认出来；
   *   · `owners.size === 0` —— 归属表**一笔都没认出**。表非空说明归属链答得出东西
   *     （现场 `cnb-3jn-1k9fuqqso`：环 1 / 环 3 先认出了一笔），那时「认不出这一笔」
   *     就只是这一笔的问题，收工会把一条**读得出来**的读数关在门外（下一眼可能就答了）。
   *
   * 「已认出归属、只是缺 sha」**不进这一档**：`ownerIdentified` 为真时
   * 这句话就是错的（PR  · `cnb-9kj-1k9fvtout5` 现场：记录带着 `… ()`）。
   * 那一形由下面的 {@link ownerShaMissing} 单独念 —— 「认得出」与「缺一枚对号证据」
   * 是两件事，把后者念成「来路不明」会让人去补读权，而缺的是记录里那个字段。 */
  const unrecognizedTerminal =
    latest !== undefined &&
    ownerValue === "" &&
    terminalish &&
    !mineKnown &&
    owners.size === 0 &&
    !ownerIdentified;
  /* 「认得出是本跑的、只是它绑的 sha 读不到」：与上一档同一类收工依据
   * （终态 ⇒ 再等也还是同一行读数），成因不同 —— 归属链**回了记录**（自报的 PR 号就
   * 是本跑），少的只是记录里那个 `sha` 字段。现场 PR  · `cnb-9kj-1k9fvtout5`：
   * 记录带 `title`（`… ()`）、sha 为 null ⇒ 上一版把它算进「认不出归属」，
   * 于是「认得出」的现场被念成「来路不明」。 */
  const ownerShaMissing =
    latest !== undefined && latestSn !== "" && ownerValue === "" && terminalish && ownerIdentified;
  /* 「认出了归属、但缺 sha」那一档**不再算进「认不出」**：`unverified` 说的是
   * 「读回来那串 sha 不是我的」，这里根本没有可与不可比的那一端。
   *
   * ⚠️ 但**本跑期间亲眼看着它从不存落到终态**时，「认不出归属」也不成立。
   * 依据不是时间戳推断（ 那条方向实测撞掉 33 条契约），而是**本进程自己的观测序列**：
   * 上一眼那一族一行都没有，这一眼它落了终态 —— 那条 context 只由本跑的回调写（GA 判据要跑
   * 138–308s，回调在判完之后才派发），别跑的写不到本跑的 sha 上。现场三笔都是这一形被降级成
   * 「没判过」：PR （GA 判 lint 红）、 同族、（GA run 48996997293 判
   * `test-gates/固定结构用例` 红，回调 `cnb-0op-1k9lh2025` 绑的 sha 与本跑**逐字相同**，
   * 只是 PR 档读不到那两枚证据）⇒ 日志念「绿红未知」，而 GA 早有结论。
   * 第一眼就已是终态（来路不明， 的旧行那一形）⇒ 这一枚为假，处置一字不改。 */
  const emergedInRun = evidence.sawAbsentBefore === true && terminalish;
  const unverified =
    unknownOwner && terminalish && mineKnown && evidence.ownersRead !== false && !emergedInRun;
  return {
    absent,
    terminal,
    /* 本跑那一笔的构建号：`sn` 只认 `target_url`，而平台那份
     * status 项**可以不带那个链接**（ 现场一条都没有）。认不出时退回
     * `callbackSnOf()` —— 同一件事的另一份实现（`snOfTargetUrl` + 那一层归属筛），
     * 只是它不从 `latest` 起头。话术里那两条可走的路都要先知道这串号。 */
    callbackSn: latestSn === "" ? callbackSnOf(payload, run, owners) : latestSn,
    context: latest === undefined ? "" : String(field(latest, "context") ?? ""),
    denied,
    /* 这一笔的 sha 是**回调自报**的那一份：人读面据此不许拿它与本跑
     * 预合并 sha 做等号 —— 自报的 sha 本来就是合并态合成提交，等号必然不等。 */
    selfReported: latestOwner.selfReported === true,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    mergeSha: String(run?.sha ?? "").trim() || String(evidence.payloadSha ?? "").trim(),
    others,
    present: latest !== undefined,
    /* 「本跑期间亲眼看着它从不存落到终态」：只用来念清归属依据 + 给用例钉住。 */
    emerged: emergedInRun,
    pr: latestOwner.pr,
    /* 「看见了一行，但那不是本跑写的」：`{sn, state, at}` 或 `null`。
     * 它只喂人读那一行话术 —— 入账、退码、早收工三处一个字都不接它（旧行已从 `latest` 摘掉）。 */
    stale: staleRow,
    sha: latestSn === "" ? "" : latestOwner.sha,
    sn: latestSn,
    ownerShaMissing,
    unverified,
    unrecognizedTerminal,
    state:
      latest === undefined
        ? ""
        : String(field(latest, "state") ?? field(latest, "status") ?? "").toLowerCase(),
    updatedAt:
      latest === undefined
        ? ""
        : String(field(latest, "updated_at") ?? field(latest, "created_at") ?? ""),
  };
}

/**
 * 把应答里本族 status 的 `target_url` 摊成 sn 清单（去重、保序）。
 *
 * 归属链第一环：没有 sn 就没法问「绑的是哪笔 sha」。取不到（链接不是 build 日志页）
 * 的那几条不进清单 —— 它们在 {@link readCallbackStatus} 里同样入不了归属表，
 * 按「证据缺席 ⇒ 照旧入账」处置。
 *
 * @param {unknown} payload 平台应答
 * @returns {string[]} 构建号清单
 */
