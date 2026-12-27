/**
 * `ci-code-scanning-triage-platform.mjs` —— 平台调用层：读 GitHub code scanning、写 CNB issue。
 *
 * ## 为什么走 HTTP 而不是 `cnb` CLI
 *
 * 这一格跑在 GitHub 托管 runner 上，宿主 PATH 上没有 `cnb`（`ci-token-scopes.mjs` 的四跑
 * 读数已经量过这件事）。平台**无条件注入**的是 `CNB_TOKEN` 与 `CNB_API_ENDPOINT` ——
 * 这里用的是前者同一形状：`Authorization: Bearer <token>`。
 *
 * ## 重试的边界
 *
 * **读**才重试（5xx / 网络错误最多两次）；**写**一律一次 —— 一次建单重发就可能多一张单。
 * 401 / 403 / 429 不重试：重试只会把同一句错话再说两遍。
 *
 * @typedef {import("./ci-code-scanning-triage-model.mjs").FetchLike} FetchLike
 * @typedef {import("./ci-code-scanning-triage-model.mjs").Analysis} Analysis
 * @typedef {import("./ci-code-scanning-triage-model.mjs").Alert} Alert
 * @typedef {import("./ci-code-scanning-triage-model.mjs").IssueRow} IssueRow
 * @typedef {import("./ci-code-scanning-triage-model.mjs").Action} Action
 */

/**
 * CNB 那一侧的分类：平台在 403 的原话里点名缺哪一枚 scope。
 * @param {number} status HTTP 状态
 * @param {string} body 响应原文
 * @returns {{kind: string, detail: string}}
 */
export function classifyCnbFailure(status, body) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const text = String(body ?? "");
  const scope = /Missing required scopes?:?\s*(?<scope>[^\s",}]*)/i.exec(text);
  if (status === 401) {
    return { kind: "auth", detail: "401：CNB_ISSUE_TOKEN 无效或已过期" };
  }
  if (status === 403) {
    return {
      kind: "forbidden",
      detail: scope?.groups?.["scope"]
        ? `403：令牌缺 \`${scope.groups["scope"]}\`（GitHub secret \`CNB_ISSUE_TOKEN\` 的权限面）`
        : "403：令牌权限不足（本档要 `repo-issue:rw`（建单/改单/贴标签）+ `repo-notes:rw`（评论/仓库标签））",
    };
  }
  if (status === 429) {
    return { kind: "rate-limit", detail: "429：CNB API 限流" };
  }
  if (status >= 500) {
    return { kind: "server", detail: `${status}：CNB 服务端错误` };
  }
  return { kind: "http", detail: `${status}：${text.slice(0, 160)}` };
}
