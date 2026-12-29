#!/usr/bin/env node
/**
 * `ci-ga-verdict-ids.mjs` —— 本族共用的**取值与认号**原语（ISSUE #6472）。
 *
 * 三件事，都是纯函数、都不碰平台：从任意值里安全取一个键、从 context 认流水线 id、
 * 从 `target_url` 认构建号。它们被「读数与归属」那条链与「这一笔是谁的」那几层判据
 * 共用 —— 拆成一份是为了让那两份各自都够得着（一份实现、多个出口，§12.18），
 * 也是为了不在两处各抄一遍同样的正则（§12.12 那条孪生对判据的前身）。
 *
 * @module scripts/ci/ci-ga-verdict-ids — 取值与认号原语
 */

/** 回调/占位共用的 context 前缀（与 `CALLBACK_EVENT` 同源）。 */
export const STATUS_PREFIX = "cnb/api_trigger_ga_verdict";

/**
 * 是能按键取值的对象吗（不做类型断言）。
 *
 * @param {unknown} value 任意值
 * @returns {value is Record<string, unknown>} true ⇒ 可按键取值
 */
export function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 从一个可能不是对象的值里按字符串键取值（不做类型断言）。
 *
 * @param {unknown} value 任意值
 * @param {string} key 键名
 * @returns {unknown} 值；取不到时 undefined
 */
export function field(value, key) {
  return isRecord(value) ? value[key] : undefined;
}

/**
 * 这条回调 context 的流水线 id（`cnb/api_trigger_ga_verdict/<pipelineId>`）。
 *
 * 回调 build 的 sn 形如 `<pipelineId>-<序号>`，所以 context 的第二段就是它。
 * 认不出时回空串 —— 一律按「认不出就跑赢不了」处置（见 `belongsToOtherRun`）。
 *
 * @param {unknown} context commit-status 的 context
 * @returns {string} 流水线 id；认不出时空串
 */
export function pipelineIdOf(context) {
  const rest = String(context ?? "")
    .slice(STATUS_PREFIX.length)
    .replace(/^\/+/, "");
  const id = rest.split("/")[0] ?? "";
  /* 平台把流水线名缀在后面（`<pipelineId>(<name>)`）：名字不参与「同一跑」的判定 ——
   * 它取决于流水线配置，而换了代的是 id。 */
  return id.replace(/\([^)]*\)\s*$/, "").trim();
}

/**
 * 从 `target_url` 里认那笔回调 build 的构建号（`…/build/logs/<sn>#001`）。
 *
 * 平台给回调 build 的 target_url 就是它自己的日志页 —— 那串 sn 是**归属链的第一环**：
 * 拿它去 `get-build-logs` 能读到那笔 build 绑的 sha，而那个 sha 才是「这条 status
 * 属于哪一跑」的证据。status 项本身**不带 sha 字段**（实测
 * `list-pull-commit-statuses` 只回 `state` / `context` / `description` / `target_url` /
 * 时间戳），所以这一步不是可选的。
 *
 * @param {unknown} url commit-status 的 `target_url`
 * @returns {string} 构建号；认不出时空串
 */
export function snOfTargetUrl(url) {
  const m = /\/build\/logs\/(?<sn>cnb-[\w.-]+)/.exec(String(url ?? ""));
  return m?.groups?.["sn"] ?? "";
}

/**
 * 本跑的预合并 sha 与「本分支头 sha」——**取值**，不含判据（ISSUE #6240 / #6442）。
 *
 * 两枚都要说清各来源的强弱，否则下一个读的人会以为「少给了一个 `--sha` 就是没绑」：
 *
 *   · 预合并 sha：`--sha` / `CNB_PULL_REQUEST_MERGE_SHA` 是第一来源，但这一格**取不到
 *     它**（#6372 现场：`--sha ""`，平台把 `CNB_PULL_REQUEST_*` 注入到集群侧、值不进
 *     容器环境 —— #6218 已记过同一件事）。第二来源是同一次轮询的应答信封顶层 `sha`
 *     （`GET /pulls/{n}/commit-statuses` 自己带的那个，实测正是本跑的预合并 sha）——
 *     不多一次网络、不要任何新读权（`repo-cnb-history:r` 那一枚 PR 档拿不到，#3491）。
 *   · 本分支头 sha（`--head-sha` / `CNB_PULL_REQUEST_HEAD_SHA`）：回调 build 绑的是
 *     **合并态**合成提交（标题形如 `Merged <head> into <base>`），它的 `commitTitle`
 *     里那个 head 就是本分支头 —— 归属判据第二层拿它比，比只比预合并 sha 多一条
 *     能对上的路（预合并 sha 与它天然不同源）。
 *
 * @param {{option: (name: string) => string, env: Record<string, string | undefined>}} io
 *   选项读取器（`--sha` / `--head-sha`）与环境
 * @returns {{mergeShaGiven: string, headSha: string}} 两枚原值（取不到时为空串）
 */
export function readRunShas({ option, env }) {
  return {
    mergeShaGiven: (option("--sha") || env["CNB_PULL_REQUEST_MERGE_SHA"] || "").trim(),
    headSha: (option("--head-sha") || env["CNB_PULL_REQUEST_HEAD_SHA"] || "").trim(),
  };
}

/**
 * 从一笔回调 build 的记录里认它自报的 **PR 号**（ISSUE #6442）。
 *
 * 两处现成字段都带号，任一处认得出就算（都来自平台原值，不做推测）：
 *
 *   · `title`：PR 档的回调 build 标题带着合并前的 PR 标题与号，尾巴是 `(#<PR号>)`；
 *   · `eventUrl`：指向那笔提交的页面，PR 事件下形如 `…/-/pulls/<号>`。
 *
 * 认不出时回空串 —— 调用方据此**退回 sha 那一层**，不许把「没读到号」当成
 * 「它是别人的」。
 *
 * @param {{title?: unknown, eventUrl?: unknown} | null | undefined} owner 那笔回调 build 的
 *   归属读数（`null` / `undefined` 也认 —— 记录缺席时调用方原样递进来）
 * @returns {string} PR 号（纯数字串）；认不出时空串
 */
export function prOfBuild(owner) {
  const box = /** @type {{title?: unknown, eventUrl?: unknown} | null | undefined} */ (owner);
  const title = String(box?.title ?? "");
  /* 尾锚容忍一段 ` · sha=<40hex>` 尾缀（ISSUE #6550：派发侧把绑定的预合并 sha 写进标题，
   * 让「记录 sha 字段缺席」时身份仍有出处）—— 号仍然只从 `(#N)` 认，不另起第二份来源。 */
  const tail = /\(#(?<pr>\d+)\)(?:\s*·\s*sha=[0-9a-f]{40})?\s*$/i.exec(title);
  if (tail?.groups?.["pr"]) {
    return tail.groups["pr"];
  }
  const url = /\/pulls\/(?<pr>\d+)(?:[/?#]|$)/.exec(String(box?.eventUrl ?? ""));
  if (url?.groups?.["pr"]) {
    return url.groups["pr"];
  }
  const titled = /#(?<pr>\d{2,})\b/.exec(title);
  return titled?.groups?.["pr"] ?? "";
}

/**
 * 从回调 build 的标题里认派发侧写进去的**绑定 sha**（ISSUE #6550）。
 *
 * 为什么需要：归属证据此前只有两处——回调日志正文里那行 `echo`（CI 容器里时读时骨架，
 * PR #6521 现场：同令牌同版 CLI，本机 89 行 / 容器 no-content）与构建记录的 `sha` 字段
 * （平台现场出现过**记录带 title 而 sha 为 null**，见 #6466 现场）。标题是派发请求体里
 * 我们唯一写得出、且 `get-build-logs --sn` 与列表档都原样带回的字段 —— 把绑定的预合并
 * sha 写进标题，身份就有了一条**不依赖日志正文、也不依赖平台填 sha 字段**的出处。
 *
 * 只认 `sha=<40位十六进制>` 这一段（大小写不敏感），认不出回空串 —— 调用方按「没读到」
 * 处置，不许把读不到当判据。
 *
 * @param {unknown} title 标题原值
 * @returns {string} 40 位 sha；认不出时空串
 */
export function shaFromTitle(title) {
  const hit = /\bsha=(?<sha>[0-9a-f]{40})\b/i.exec(String(title ?? ""));
  return hit?.groups?.["sha"] ?? "";
}
