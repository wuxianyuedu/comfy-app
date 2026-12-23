#!/usr/bin/env node
/**
 * `ci-ga-verdict-annotation.mjs` —— 回调归属的**绑定证据**：读预合并 sha 的 commit 元数据
 *
 * ## 它治的是哪一格
 *
 * 回读格判「这行 status 是不是本跑的」时，能权威区分的证据（构建列表 / 构建日志 / 构建记录）
 * 全在 `repo-cnb-history:r` 后面，而 PR 事件注入的令牌**结构性没有**那枚读权（实测表见规范
 * §13.10.16）⇒ 认不出归属时只能折 `2`（没判过）。现场反复出现「GA 明明判了红，回读格却念
 * 绿红未知」，就是这个降级被误当成结论。
 *
 * 回调 build 在判定格**之前**会把本次派发的原始事实写进那枚预合并 sha 的元数据
 * （`ga-build` / `ga-at` / `ga-raw` / `ga-pr`，见 `.cnb.yml` 的「归属绑定写入」格）。
 * 而元数据的读路径**不要那枚构建历史读权** —— 这是实测结论（规范 §13.5.33.15）。
 *
 * ## 为什么必须比时刻，不能只认键存在
 *
 * 预合并 sha 是「分支 tip ⊕ 目标分支」的函数，而网页点「重新构建」**不改 tip** ⇒ 复用同一枚
 * 合成 commit。上一跑留下的注解键名完全相同，只认「有 `ga-build`」就会把**上一跑的绑定**
 * 当成本跑 —— 那比没有证据更坏（假权威）。所以判定要求两件事同时成立：
 *
 *   ① `ga-build` 等于这行 status 的构建号（同一笔回调，不是别的派发）；
 *   ② `ga-at` 落在本读回格的运行窗口内（派发发生在本次回读开始之后）。
 *
 * 同 commit 上「同时只有一条回调在跑」由现有锁（`lock.key` 按 commit 分 + `cancel-in-progress`）
 * 保证，所以时刻单调可比，不需要额外序号。
 *
 * ## 四条边界
 *
 * - **它是归属的主证据，每轮先问（按 sn 只发一问）**：命中 ⇒ 调用方**不发**自报身份链那一问
 *   （若干次 hop + 读回调日志正文省掉，`consult` 的降级面），并且这一手要在日志里念出来；
 *   缺席 / 旧绑定 / 矛盾 ⇒ `decided=false`，时机证据与归属表照旧跑，判决与降级前逐字相同。
 *   时机证据**不降级**：它零网络，是主证据没答成时唯一免费的兜底。
 *   它**不是新承重锚**：读到才算数，读不到不许反过来加重判决。
 * - **命中要与那一行的旧行读数同向**：写侧「归属绑定写入」格排在「GA 结论判定」之前，
 *   同一条回调 build 的格按顺序跑 ⇒ 恒有 `ga-at <= 那一行的 updated_at`。绑定说 hit
 *   而那一行说自己写于本跑开窗之前 ⇒ 不可能形状（时钟偏移 / 注解被改写过）⇒ **不认下**，
 *   退回兜底并念出这处矛盾。
 * - **读不到就退回现状**：网络异常 / 无该键 / 令牌缺席 ⇒ 分类为 `unknown` / `absent`，
 *   判决与改动前逐字相同（取不到 ≠ 够得着，规范 §13.6.4）。
 * - **鉴权前缀是 `token`，不是 `Bearer`**：状态那一行用 `Bearer`，元数据这一路用 `token`
 *   （实测：缺 `accept: application/json` 会拿 406，而 406 不是权限结论 —— 别把它读成「读不到」）。
 */

/** 绑定注解里那四枚键名（写侧在 `.cnb.yml` 的「归属绑定写入」格）。 */
export const BIND_KEYS = ["ga-build", "ga-at", "ga-raw", "ga-pr"];

/** 传输失败时最多再问几次就按「没有这条证据」认账（预算 70m / 20s 一轮 ⇒ 不设上限会被问上百次）。 */
export const BIND_READ_RETRIES = 3;

/**
 * 一次绑定读数的分类结果。
 *
 * @typedef {"hit" | "stale" | "other-build" | "absent" | "unknown"} BindClass
 */

/**
 * 把元数据响应体解析成键值表。
 *
 * 平台回的是 `[{key, value}, …]`；认不出形状（不是数组 / 元素缺键）一律当「没有」，
 * 不猜 —— 猜错的后果是把别人的绑定认成本跑的。
 *
 * @param {unknown} body 已解析的响应体
 * @returns {Record<string, string>} 键值表（无有效条目时为空对象）
 */
export function annotationsToMap(body) {
  /* 候选条目数组：走 `Array.isArray` 收窄 + `Reflect.get` 取值，不做类型断言 ——
   * 在 `any` 上断言成员，平台那道零警告档是要计数的，而这里本来不必说服编译器。 */
  /** @type {unknown[]} */
  const list = [];
  let shaped = false;
  if (Array.isArray(body)) {
    shaped = true;
    list.push(...body);
  } else if (body && typeof body === "object") {
    const wrapped = Reflect.get(body, "data");
    if (Array.isArray(wrapped)) {
      shaped = true;
      list.push(...wrapped);
    }
  }
  if (!shaped) {
    return {};
  }
  /** @type {Record<string, string>} */
  const map = {};
  for (const item of list) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const rec = /** @type {{key?: unknown, value?: unknown}} */ (item);
    const k = typeof rec.key === "string" ? rec.key : "";
    if (k === "" || !BIND_KEYS.includes(k)) {
      continue;
    }
    map[k] = typeof rec.value === "string" ? rec.value : "";
  }
  return map;
}

/**
 * 分类：这枚绑定是不是**本跑**的。
 *
 * @param {Record<string, string>} map 键值表
 * @param {{sn?: string, runStartMs?: number, nowMs?: number}} win 本跑现场（status 的构建号 + 运行窗口）
 * @returns {{cls: BindClass, build: string, at: number}} 分类与读数（`at` 为 epoch 秒，缺为 0）
 */
export function classifyBind(map, win = {}) {
  const build = String(map["ga-build"] ?? "");
  const at = Number(map["ga-at"] ?? "");
  if (build === "" || !Number.isFinite(at)) {
    return { cls: "absent", build, at: Number.isFinite(at) ? at : 0 };
  }
  const sn = String(win.sn ?? "");
  // 键在但不是这一笔回调写的 ⇒ 别人的派发（或本跑换了 build）。不许拿来折本跑结论。
  // `sn` 缺席也走这一档：没有可比对象时「有个键」不构成证据，只认严格相等。
  if (build !== sn) {
    return { cls: "other-build", build, at };
  }
  const startSec = Math.floor(Number(win.runStartMs ?? 0) / 1000);
  /* 边界算在哪一侧：**同秒不算命中**（`at > startSec` 才过）。
   *
   * 依据是一条写侧给的排序事实：「归属绑定写入」格排在「GA 结论判定」**之前**（主干配置里
   * 那两格的顺序），而同一条回调 build 的格是按顺序跑的 ⇒ 恒有
   * `ga-at <= 这一行 status 的 updated_at`。于是：
   *
   *   · 本跑自己那笔回调：`ga-at` 落在派发之后、GA 判完才写行，通常比开跑晚**几分钟**，
   *     严格不等号一点代价都没有；
   *   · 上一跑那笔（重建复用同一枚预合并 sha 那一形）：只有当它的写入恰好与本跑开跑**同一秒**
   *     时才会被 `>=` 放过 —— 那正是唯一还会漏的缝，收紧到 `>` 就关掉了。
   *
   * 真撞上同秒的本跑回调（GA 秒回）代价只是**不升级**、退回现状折 `2`，不是判错方向。 */
  if (startSec > 0 && at <= startSec) {
    return { cls: "stale", build, at };
  }
  return { cls: "hit", build, at };
}

/**
 * 绑定注解通道：把「读 + 分类 + 话术 + 按 sn 缓存」收在一处，回读格只留一行调用。
 *
 * 为什么搬到这里而不是写在回读格里：回读格本体贴着 `max-lines` 的余量（口径见那条
 * 「留在 400 行口径以下」的用例），而绑定这一档要说清的话有四种形（命中 / 旧绑定 /
 * 别人的 build / 没问到），连同跨轮缓存全塞进去就会把主流程挤到线外 —— 判据一个字不变，
 * 只是落点换到同族模块。这也是本仓库既有家族（`-hints` / `-identity-reader` / `-owner`）的做法。
 *
 * 缓存按 `sn`：同一行 status 在整个轮询里只问一次绑定注解（命中后不必再问，
 * 读空后反复问也不会变出证据来 —— 那是「读过没有」而不是「再等等就有了」）。
 *
 * @param {{fetch: (url: string, init?: any) => Promise<any>, endpoint: string, repo: string, token: string, sha: string, log: (line: string) => void}} target 怎么问
 * @param {{now: () => number, start: number, json?: boolean}} run 本跑运行窗口（起点 = 开跑时刻，毫秒）
 *   与输出档：`json` 为真时**一行散文都不发**（`--json` 的契约是「只给一行机器读数」，
 *   归属这一档的降级/矛盾话术属于散文，机器档里由那一行的 `code` 承载结论）
 * @returns {{consult: (status: {sn: string, stale?: {at: string} | null}) => Promise<{cls: string, decided: boolean}>, resolve: (status: {sn: string, stale?: {at: string} | null}, verdict: number, noFact: number) => Promise<number>, seen: () => number, lastBinding: () => {decided: boolean, sn: string, build: string, pr: string}}}
 *   `consult` 给「这一档绑定定没定案」（`decided` 为真 ⇒ 调用方可以省掉自报身份链那一问）；
 *   `resolve` 返回这一档该用的退码：绑定命中 ⇒ 调用方给的 `verdict`；其余 ⇒ 原样传回的
 *   `noFact`（本模块不 import 退码表，保持零依赖）；`lastBinding` 给最近一次问过的绑定
 *   读数（凭证层话术消费：定案就念定案）。前两者共用同一份按 sn 的缓存，只发一问。
 */

export function bindChannel(target, run) {
  const reader = { ...target, fetchImpl: target.fetch };
  /** @type {Map<string, {cls: BindClass, build: string, at: number, decided: boolean, pr: string}>} */
  const bySn = new Map();
  /** 每个 sn 已经问过几次（只在传输失败时计数，用来给「不缓存」那一档设上限）。 */
  const attempts = new Map();
  /* 「这一轮为什么没问自报身份链」只念一次：降级动作要说得出，但不随轮询刷屏。 */
  const demoted = new Set();

  /** 问一次、按 sn 缓存，并念出这一档的归属读数。`decided` = 绑定定案（命中且不与旧行矛盾）。
   * @param {{sn: string, stale?: {at: string} | null}} status 这一行 status 的读数
   * @returns {Promise<{cls: string, decided: boolean}>} */
  async function ask(status) {
    const sn = status.sn;
    if (!sn) {
      // 这行 status 连构建号都没有 ⇒ 没有可比的东西，问也不会有答案（省一次网络）。
      return { cls: "absent", decided: false };
    }
    const cached = bySn.get(sn);
    if (cached) {
      return { cls: cached.cls, decided: cached.decided };
    }
    const read = await readBind(reader);
    const answered = read.status === 200;
    /* 平台**确实答了**才立刻落缓存（哪怕答的是空表 —— 「没有这条键」是稳定事实）。
     * 传输失败（超时 / 5xx）允许再试，但**有上限**：不缓存的初衷是一次抖动不该关掉整跑的
     * 出口，可真实预算是 70m / 20s 一轮，一条持续失败的端点会被问上两百多次 ——
     * 那是把兜底通道当轮询目标。取中间值：三次之后按「没有这条证据」缓存。 */
    const tries = (attempts.get(sn) ?? 0) + 1;
    attempts.set(sn, tries);
    /** 没答成时的读数（`cls` 显式收成词表，别让字面量把它推成 string）。
     * @type {{at: number, build: string, cls: BindClass}} */
    const unread = { at: 0, build: "", cls: "unknown" };
    const hit = answered ? classifyBind(read.map, { runStartMs: run.start, sn }) : unread;
    /* 注解自报的 PR 号（ga-pr）：绑定命中时它在手，凭证层话术直接消费它，不再去读
     * 回调日志正文（那是骨架档读不到的那条路）。 */
    const pr = answered ? String(read.map["ga-pr"] ?? "") : "";
    const startSec = Math.floor(run.start / 1000);
    /** @type {string} 这一档要念的那一行（四个分支各自给一份，没有「不念」那一支了）。 */
    let line;
    if (hit.cls === "hit") {
      line =
        `[ga-readout] 归属（主证据 = 绑定注解）认下：这行 status 的回调 build=${hit.build} 与本跑派发` +
        `同一笔，写在 ${hit.at}（晚于本跑开跑 ${startSec}）⇒ 不再折「绿红未知」；` +
        "时机证据与归属表那两条旁证在这一档降为兜底，本次没有参与判决";
    } else if (hit.cls === "stale") {
      line =
        `[ga-readout] 归属（主证据 = 绑定注解）未认下：注解在，但写于 ${hit.at} **不晚于**本跑开跑 ` +
        `${startSec} ⇒ 那是**上一跑**对同一枚预合并 sha 的绑定（网页重建不改分支 tip 会复用同一枚` +
        "合成提交），不拿它翻本跑的判决；旁证也已在更早一步判不出归属 ⇒ 按现状折没判过";
    } else if (hit.cls === "other-build") {
      line =
        `[ga-readout] 归属（主证据 = 绑定注解）未认下：注解记的是别的回调 build（注解 ` +
        `${hit.build || "(空)"} ≠ 这行的 ${sn}）⇒ 不入账，退回旁证兜底`;
    } else {
      /* 缺席 / 没问到：以前**不念**（怕把「没问到」混进归属读数）。升为主证据之后这一行
       * 必须念 —— 验收要的就是「降级动作看得见」：读者得知道这一档是主证据缺席才由旁证接的，
       * 而不是「主证据说不是本跑」。每 sn 只念一次（缓存那一档挡着），不随轮询刷屏。 */
      line =
        hit.cls === "unknown"
          ? "[ga-readout] 归属：主证据（绑定注解）这一问没答成 ⇒ 本次由旁证兜底（取数成因见上面那行）"
          : "[ga-readout] 归属：主证据（绑定注解）在这枚 commit 上没有键 ⇒ 本次由旁证兜底，按现状判";
    }
    if (!run.json) {
      target.log(line);
    }
    if (answered || tries >= BIND_READ_RETRIES) {
      let decided = hit.cls === "hit";
      if (decided && status.stale) {
        /* Q1（冲突听谁的）：**两票同向才认下**。这一行的旧行读数（写在本跑开窗之前）与绑定命中
         * 互斥 —— 写侧那两格的顺序保证 `ga-at <= updated_at`，所以「注解说在本跑开窗之后派发、
         * 行本身却说写于开窗之前」只能是仪器坏了（时钟偏移 / 注解被手工写过 / 写入格在判定之后
         * 被重跑），不是证据。宁可退回兜底，也不拿一个自相矛盾的读数翻掉本跑的判决。 */
        decided = false;
        if (!run.json) {
          target.log(
            `[ga-readout] ⚠️ 归属两处读数**互相矛盾**：绑定注解说这笔派发于 ${hit.at}（晚于本跑开跑），` +
              `而这一行自己写着 ${status.stale.at}（早于开跑）⇒ 按写侧那两格的顺序这是不可能形状，` +
              "疑为时钟偏移 / 注解被改写过 ⇒ **不认下**，退回旁证兜底（旁证已判不出归属，按现状折没判过）",
          );
        }
      }
      bySn.set(sn, { ...hit, decided, pr });
      last = { decided, sn, build: hit.build, pr };
      return { cls: hit.cls, decided };
    }
    /* 没答成且还没到重试上限：不落缓存，下一轮再问（不把一次抖动钉成一整跑的缺席）。 */
    last = { decided: false, sn, build: "", pr: "" };
    return { cls: hit.cls, decided: false };
  }

  /* 最近一次问过的绑定读数（`decided` / 回调 build 号 / 注解自报的 PR 号）。
   * 给凭证层话术用：绑定定案时「凭什么是绿的」该念定案，不该念「归属未认出」。 */
  /** @type {{decided: boolean, sn: string, build: string, pr: string}} */
  let last = { decided: false, sn: "", build: "", pr: "" };
  return {
    lastBinding: () => last,
    /** 先问一次绑定：`decided` 为真 ⇒ 调用方可以**不发**自报身份链那一问（候选一降级）。 */
    async consult(status) {
      const asked = await ask(status);
      if (asked.decided && !run.json && !demoted.has(status.sn)) {
        demoted.add(status.sn);
        target.log(
          "[ga-readout] 归属：本次由绑定定案 ⇒ 自报身份链这一问没发（若干次 hop + 读日志正文省掉；" +
            "绑定缺席 / 未认下时它照旧跑，行为与降级前逐字相同）",
        );
      }
      return asked;
    },
    async resolve(status, verdict, noFact) {
      return (await ask(status)).decided ? verdict : noFact;
    },
    seen: () => bySn.size,
  };
}

/**
 * 读一枚 commit 的绑定注解。
 *
 * @param {{fetchImpl: (url: string, init?: any) => Promise<any>, endpoint: string, repo: string, token: string, sha: string, log?: (line: string) => void, timeoutMs?: number}} ctx
 * @returns {Promise<{map: Record<string, string>, status: number | string}>} 键值表与 HTTP 状态
 *   （异常时状态为 `error:<名字>`，调用方据此分类为 `unknown`，**不许**当成「没有绑定」）
 */
export async function readBind(ctx) {
  const { fetchImpl, endpoint, repo, token, sha, log = () => {}, timeoutMs = 8000 } = ctx;
  if (!sha || !token) {
    return { map: {}, status: "skipped" };
  }
  const url = `${endpoint}/${repo}/-/git/commit-annotations/${sha}`;
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: "application/json", Authorization: `token ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const code = typeof res?.status === "number" ? res.status : String(res?.status ?? "?");
    if (code !== 200) {
      // 406 一类是「问法不对」，不是「读不到」；分开念，别让读者以为缺权限。
      log(`[ga-readout] 绑定注解这一问没答成（HTTP ${code}）⇒ 按「没问到」处理，不改判决`);
      return { map: {}, status: code };
    }
    const body = typeof res.json === "function" ? await res.json() : [];
    return { map: annotationsToMap(body), status: code };
  } catch (error) {
    const name = error instanceof Error ? error.name : "unknown";
    log(`[ga-readout] 绑定注解读失败（${name}）⇒ 按「没问到」处理，不改判决`);
    return { map: {}, status: `error:${name}` };
  }
}
