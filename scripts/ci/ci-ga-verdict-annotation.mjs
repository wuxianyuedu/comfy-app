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
 * ## 三条边界
 *
 * - **只在认不出归属时才读**：正常路径一次网络都不多花，这条通道是**兜底的升级**，不是新承重锚。
 * - **读不到就退回现状**：网络异常 / 无该键 / 令牌缺席 ⇒ 分类为 `unknown` / `absent`，
 *   判决与改动前逐字相同（取不到 ≠ 够得着，规范 §13.6.4）。
 * - **鉴权前缀是 `token`，不是 `Bearer`**：状态那一行用 `Bearer`，元数据这一路用 `token`
 *   （实测：缺 `accept: application/json` 会拿 406，而 406 不是权限结论 —— 别把它读成「读不到」）。
 */

/** 绑定注解里那四枚键名（写侧在 `.cnb.yml` 的「归属绑定写入」格）。 */
export const BIND_KEYS = ["ga-build", "ga-at", "ga-raw", "ga-pr"];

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
  // 早于本读回格开跑 ⇒ 上一跑留下的同键注解，正是「重建复用同一枚 sha」那一形。
  if (startSec > 0 && at < startSec) {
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
 * @param {{now: () => number, start: number}} run 本跑运行窗口（起点 = 开跑时刻，毫秒）
 * @returns {{resolve: (status: {sn: string}, verdict: number, noFact: number) => Promise<number>, seen: () => number}}
 *   `resolve` 返回这一档该用的退码：绑定命中 ⇒ 调用方给的 `verdict`；其余 ⇒ 原样传回的
 *   `noFact`（本模块不 import 退码表，保持零依赖）
 */
export function bindChannel(target, run) {
  const reader = { ...target, fetchImpl: target.fetch };
  /** @type {Map<string, {cls: BindClass, build: string, at: number}>} */
  const bySn = new Map();
  return {
    async resolve(status, verdict, noFact) {
      const sn = status.sn;
      if (!sn) {
        // 这行 status 连构建号都没有 ⇒ 没有可比的东西，问也不会有答案（省一次网络）。
        return noFact;
      }
      let hit = bySn.get(sn);
      if (!hit) {
        const read = await readBind(reader);
        const answered = read.status === 200;
        // 只有「平台确实答了」才落缓存：一次超时 / 5xx 不该被记成「这跑没有绑定证据」，
        // 否则一次抖动就把整跑的升级出口关掉。答了但没有键 ⇒ `absent`，那是稳定事实。
        hit = answered
          ? classifyBind(read.map, { sn, runStartMs: run.start, nowMs: run.now() })
          : { at: 0, build: "", cls: "unknown" };
        if (answered) {
          bySn.set(sn, hit);
        }
        const startSec = Math.floor(run.start / 1000);
        let line = null;
        if (hit.cls === "hit") {
          line =
            `[ga-readout] 归属由绑定注解认下：这行 status 的回调 build=${hit.build} 与本跑派发同一笔，` +
            `写在 ${hit.at}（不早于本跑开跑 ${startSec}）⇒ 不再折「绿红未知」`;
        } else if (hit.cls === "stale") {
          line =
            `[ga-readout] 绑定注解在，但写于 ${hit.at} 早于本跑开跑 ⇒ 那是**上一跑**对同一枚预合并 sha 的` +
            "绑定（网页重建不改分支 tip 会复用同一枚合成提交），不拿它翻本跑的判决";
        } else if (hit.cls === "other-build") {
          line = `[ga-readout] 绑定注解是别的回调 build（注解 ${hit.build || "(空)"} ≠ 这行的 ${sn}）⇒ 不入账`;
        }
        // `absent` / `unknown` 不念话术：那两形是「没有这条证据」，念出来只会把「没问到」
        // 混进读者的归属读数里（取数失败本身已由 readBind 念过一行成因）。
        if (line) {
          target.log(line);
        }
      }
      return hit.cls === "hit" ? verdict : noFact;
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
