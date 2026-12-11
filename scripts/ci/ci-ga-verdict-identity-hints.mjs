#!/usr/bin/env node
/**
 * `ci-ga-verdict-identity-hints.mjs` —— GA 回读族里**「回调自报身份」这条出路**
 * 那一段人读读数（ISSUE #6476）。
 *
 * ## 为什么单独一份
 *
 * 与 `ci-ga-verdict-hints.mjs` 拆开时同一个理由（那份自己已经 300 行、而
 * `ci-ga-verdict-readout.mjs` 撞过 900 行硬闸）：每多一种「这条出路走不通」的形态，
 * 长的都是**数据**（散文），不是逻辑。混在一份里时前者会把机制层推到
 * `check-infra-file-size.cjs` 的 R5 上 —— 那一闸没有基线可登记，撞上去就是阻断。
 *
 * ## 判据一个字都不在这里
 *
 * 本模块只把调用方读到的**那枚标记**（`ci-ga-verdict-owner.mjs` 的
 * `identityReadingOfCallbackLog` 输出面）折成句子：不读平台、不改退码、不决定
 * 收不收工。认不出仍是 `2`（fail-closed 拦合）。
 *
 * @module scripts/ci/ci-ga-verdict-identity-hints — 「自报身份」那条出路走到了哪一步
 */

/**
 * 「这一档为什么读写不出来」那几枚**可选**读数（与 `status` 的判据分开）。
 *
 * `identity` 是「回调自报身份」这条出路的缺席形态（{@link identityMarkLines}）——
 * 它只喂话术，不参与任何判决。
 *
 * `identityText` 是那一格**实际读到的日志正文**（已剥色，ISSUE #6487）—— 只在
 * `(no-line)` 那一档用得上：它把「那儿真没有那一行」与「有、只是判据没认下」分开。
 *
 * @typedef {{identity?: string, identityText?: string}} Why
 */

/**
 * 「自报身份没认出来」时，那一格**到底是哪种没读到**（ISSUE #6490）。
 *
 * 旧读数只有一句「那几格日志里没有 `callback sha=… pr=…` 这一行」，而它也被用在
 * `(no-content)`（平台只回骨架）与 `(denied)`（读权 403）上 —— 读者照着去查「那一笔
 * 没跑到判定格 / 日志被截断」，查的是一个没有病因的方向。成因不同、下一步不同，
 * 所以按 `ci-ga-verdict-owner.mjs` 那几枚 `IDENTITY_*` 标记逐个给一句。
 *
 * **只喂话术，不参与判定**：认不出仍是 `2`（fail-closed 拦合）。
 *
 * @param {string} mark {@link identityReadingOfCallbackLog} 的那一枚读数（认得出时是 `(read)`）
 * @returns {string} 这一档的人读成因（认得出 / 空串时给「成因未标」）
 */
export function missReasonOf(mark = "") {
  /** 标记 → 这一档的人读成因。 */
  const reasons = {
    "(no-content)": "那几格只回了骨架、没读到日志正文",
    "(no-line)": "读到的日志里没有 `callback sha=… pr=…` 这一行",
    "(denied)": "那一次读被读权挡回来了（403）",
    "(no-input)": "连构建号都没有，这一路根本没跑",
    "(broken)": "读不成（执行者出错 / 平台非 403 地回了个别的）",
  };
  return /** @type {Record<string, string>} */ (reasons)[mark] ?? "成因未标";
}

/**
 * 「自报身份」那条路这一眼读成了什么 —— 那一行汇总读数的正文（ISSUE #6490）。
 *
 * 拆出来是因为回读格本体已经顶到 R5 之前的行数上限（`ci-ga-verdict-readout.mjs`
 * 402 行），而这一行**是话术**、不是机制：把它与 {@link missReasonOf} 放在一起，
 * 那一格就只剩一个调用点。
 *
 * @param {{pr: string, sha: string}} identity 自报的身份（认不出时两枚空串）
 * @param {string} mark 这条路走到了哪一步（`(read)` / `(no-content)` / …）
 * @param {string} [shape] 那一格的读数（`stage-0 · 89 行 · 自报行 命中`／`· 自报行 未见`），
 *   见 {@link shapeOf}：**格名 / 行数 / 自报行命中与否**是同一件事的三半，拆两行念时
 *   读的人得先自己对齐才知道它们打不打架（ISSUE #6494 现场：一行说「没读到 content」、
 *   另一行说「里面没有那一行」，而同一次读其实回得来 89 行）
 * @returns {string} 一行读数正文（不含 `[ga-readout]` 前缀）
 */
export function identityLine(identity, mark = "", shape = "") {
  const pr = String(identity.pr);
  const sha = String(identity.sha);
  const read =
    pr !== "" || sha !== ""
      ? `pr=${pr || "(未标)"} · sha=${sha.slice(0, 8) || "(未标)"}`
      : `没认出来（${missReasonOf(mark)}）`;
  return `${read}${shape === "" ? "" : ` · ${shape}`}`;
}

/**
 * 那一格**这一次读到了什么**：格名 / 有没有正文 / 几行 / 自报行命中没命中（ISSUE #6494）。
 *
 * 现场（PR #6487 · `cnb-294-1k9gdda6d`）这一格的两行读数是分开念的：
 *
 *   [ga-readout] 自报身份：build cnb-294-… ⇒ 没认出来（那几格日志里没有 `callback …` 这一行）· 第二格 · 没读到 content
 *
 * 两句话**同时成立就是自相矛盾** —— 自报行在不在，只有「读到没读到正文」与「那一行
 * 命中没命中」摆在一起才读得出来。所以合成一枚：
 *
 *   · `ok=false` ⇒ `没读到 content`（此时**不**说「里面没有那一行」）；
 *   · `ok=true`  ⇒ `<n> 行 · 自报行 命中`／`· 自报行 未见`（`lines` 与 `hit` 一起念）。
 *
 * 只喂话术、不参与判决（认不出仍是 `2`，fail-closed 拦合）。
 *
 * 「这一格叫什么」一并念（ISSUE #6500）：平台答回来的 `name` 是 `GA 结论判定` 时，那一格
 * 就是判定格本身 —— 现场（PR #6499 · `cnb-u38-1k9hepfvb`）三条读数因此看着打架：`stage-0`
 * 是判定格（有 89 行、第 86 行就是自报行），而回读格念「`stage-0` · 没读到 content」。
 * 格名只在平台真的答了它时才念，答不上来就说「平台没答名字」，不猜。
 *
 * @param {{stageId?: string, ok?: boolean, lines?: number, hit?: boolean,
 *   stageName?: string}} one 那一格的读数
 * @returns {string} 一行人读读数（格名缺席时也照念其余两半，不吞掉）
 */
export function shapeOf(one = {}) {
  const stage = `${String(one.stageId ?? "") || "(未标)"}${stageTitleOf(one.stageName)}`;
  if (one.ok !== true) {
    return `${stage} · 没读到 content`;
  }
  /* 有正文才谈「那一行在不在」：`hit` 缺省按「未见」念 —— 那是保守的一侧，
   * 与 `(no-line)` 这一档本身的含义一致（认不出就是没命中）。 */
  return `${stage} · ${Number(one.lines ?? 0)} 行 · 自报行 ${one.hit === true ? "命中" : "未见"}`;
}

/**
 * 格名那半截读数（ISSUE #6500）：`"GA 结论判定"` → `` `（GA 结论判定）` ``。
 *
 * 平台没答名字时回空串 —— 「答了个没名字的格」与「没问过」在读数上必须分得开，
 * 所以不写「(未标)」那一档（那是 `stageId` 的写法，两者不是同一件事）。
 *
 * @param {string} [name] 平台答回来的格名（`get-build-stage` 应答的 `data.name`）
 * @returns {string} 括号那一段，或空串
 */
function stageTitleOf(name) {
  const text = String(name ?? "").trim();
  return text === "" ? "" : `（${text}）`;
}

/**
 * 「回调自报身份」那条出路这一跑走到了哪一步（ISSUE #6476）。
 *
 * 现场（PR #6466 · `cnb-qfp-1k9g0vhg2` · stage-0，2m11s 后 exit 2）这一格一边把
 * 「回读侧认回调自报的身份」印成**可走的**两条出路之一，一边又说不出它为什么没走通
 * —— 读的人照着那句去查 `identityOfCallbackLog`，只会看见它确实什么都没读回来。
 *
 * 三种「认不出」在旧读数上长得一模一样，下一步却完全不同，所以逐条分开念：
 *
 *   · `(denied)` —— 那一次读被读权挡回来了（与归属链 403 同源）⇒ 换证据，别再指望日志；
 *   · `(no-content)` / `(no-line)` —— 读到了、里面没有那一行（平台对已过清理期的跑
 *     回骨架 / 这一笔的日志里没有 `[ga-verdict] callback …`）⇒ 换通路（派发侧送
 *     `GA_CALLBACK_SHA`），等下一笔也不会把那一行等出来；
 *   · `(broken)` / `(no-input)` —— 读不成 / 连构建号都没有 ⇒ 看一眼执行者。
 *
 * 判据一个字不改：认不出仍是 `2`（fail-closed 拦合），这里只补一句**这条路自己**
 * 的读数（与 `absent` / `denied` 两枚同一族：证据缺席要分得开）。
 *
 * @param {string} [mark] {@link identityReadingOfCallbackLog} 的那一枚读数
 * @param {string} [text] 那一格**已剥色**的日志正文（ISSUE #6487）：只在 `(no-line)`
 *   那一档用 —— 给了它，话术才说得出「读到的正文里到底有没有那一行」，而不是一律念
 *   「里面没有这一行」。空串照旧按「没读到正文」念，不猜。
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）；认出来了或是空串时为空数组
 */
export function identityMarkLines(mark = "", text = "") {
  const suffix = "（这一枚只改读数，不改判决：退码仍是 2，fail-closed 拦合）";
  /** @param {string} body 正文 @returns {string} 正文 + 统一后缀 */
  const withSuffix = (body) => `${body}${suffix}`;
  if (mark === "(denied)") {
    return [
      "[ga-readout]   回读侧那条「认回调自报身份」的路**这一跑也被读权挡回来了**（403）⇒",
      withSuffix(
        "  同一条读权、同一个成因，别再指望它；改走派发侧（`GA_CALLBACK_SHA` 送进 `env`）。",
      ),
    ];
  }
  if (mark === "(no-content)") {
    return [
      "[ga-readout]   回读侧那条「认回调自报身份」的路**这一次读到了应答、里面没有日志正文**",
      "  ⇒ 平台对已过清理期的跑只回骨架的情形下那一行 `callback sha=…` 已经不在了、等下一笔也等不到，",
      withSuffix("  改走派发侧（`GA_CALLBACK_SHA` 送进 `env`）。"),
      /* ISSUE #6500：骨架**不等于**那一行不在了。回调 build 的判定格一启动就挂在排行榜上
       * （`duration=0`），那时它当然没有正文；而格式 `stage-0（GA 结论判定）` 那一行读数
       * 已经把「这一格就是判定格」摆出来了 —— 两种情况一个已过清理期、一个还没跑到，
       * 下一步是反的（换通路 vs 再等一眼）。 */
      "[ga-readout]   而格名是 `GA 结论判定` 时，骨架另有成因：这一笔**还没跑到那一格**",
      withSuffix("  ⇒ 别照「已过清理期」处置（等一眼，见 ISSUE #6500）。"),
    ];
  }
  if (mark === "(no-line)") {
    /* 「读到了日志、里面没有那一行」这句话此前是**推定**，不是读数（ISSUE #6487）：
     * 现场（PR #6484 · `cnb-9j5-1k9ga3dpm`）那一格回来 89 行执行日志，自报行形状完全
     * 正确，话术却念「里面没有这一行」—— 把人指向「没跑到判定格 / 日志被截断」这个
     * 没有病因的方向。正文在手（`text` 非空）就按正文念：认得出那一行就明说「有、只是
     * 没认下」（判据那一侧的问题），认不出才继续念「真没有」。 */
    const seen = text.split("\n").filter((line) => line.includes("[ga-verdict] callback self"));
    if (seen.length > 0) {
      return [
        "[ga-readout]   回读侧那条「认回调自报身份」的路**读到了日志、里面确有** `[ga-verdict] callback self …`",
        `  ${seen.length} 行（首行照录）：\`${(seen[0] ?? "").trim()}\``,
        "  ⇒ 那是**认它的判据**在这一形上没认下，不是「那一笔没跑到判定格」——",
        withSuffix("  查 `selfReportedOf` 那一行正则，别去查日志有没有落地。"),
      ];
    }
    return [
      "[ga-readout]   回读侧那条「认回调自报身份」的路**读到了日志、里面没有** `[ga-verdict] callback …`",
      withSuffix(
        "  那一行（那一笔可能没跑到判定格，或日志被截断）⇒ 它答不出归属，改走派发侧" +
          "（`GA_CALLBACK_SHA` 送进 `env`）。",
      ),
    ];
  }
  if (mark === "(broken)") {
    return [
      "[ga-readout]   回读侧那条「认回调自报身份」的路**这一次没读成**（执行者出错 / 平台非 403 地",
      withSuffix("  回了个空的）⇒ 先看一眼那一笔与执行者，别按「读权没有」处置。"),
    ];
  }
  if (mark === "(no-input)") {
    return [
      withSuffix(
        "[ga-readout]   回读侧那条路连构建号都没有（`target_url` 认不出 sn）⇒ 它根本没跑。",
      ),
    ];
  }
  return [];
}
