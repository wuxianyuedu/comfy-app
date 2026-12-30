/**
 * `ci-dependency-update-blocked-issue.mjs` —— 依赖升级候选失败时的可见单落点：
 * 在**镜像仓**按 `dependencies` 标签 + 标题前缀查重，已有 open 单追加评论，没有才新建。
 * 独立成模块是为了让编排层保持在 R5 文件长度基线内。
 */
import {
  BLOCKED_ISSUE_LABEL,
  blockedIssueBody,
  blockedIssueTitle,
  findBlockedIssue,
} from "./ci-dependency-update-model.mjs";

/**
 * 退 1 时那条可见的单（内置 token 写镜像仓 issue），按标题/标签幂等：
 * 先找同族 open 单，有则追加评论，没有才新建。
 * @param {{reasons: string[], ghRepo: string, runUrl?: string | undefined, token: string, fetchImpl: (url: string, init?: RequestInit) => Promise<{ok: boolean, status: number, json: () => Promise<unknown>}>, log?: ((line: string) => void) | undefined}} input 入参
 * @returns {Promise<boolean>} 写成了没有
 */
export async function fileBlockedIssue(input) {
  const log = input.log ?? (() => {});
  if (input.token === "") {
    log("[deps] GH_TOKEN 缺席：这条「没能开 PR」的单也建不出来（读数只在 run 日志里）");
    return false;
  }
  const headers = {
    Authorization: `Bearer ${input.token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
  };
  const body = blockedIssueBody({ reasons: input.reasons, runUrl: input.runUrl });
  const listed = await input
    .fetchImpl(
      `https://api.github.com/repos/${input.ghRepo}/issues?state=open&labels=${BLOCKED_ISSUE_LABEL}&per_page=100`,
      { headers, signal: AbortSignal.timeout(20_000) },
    )
    .catch(() => null);
  if (!listed?.ok) {
    log(`[deps] 失败单查重没通（${String(listed?.status ?? "network")}）⇒ 不新建，避免重复单`);
    return false;
  }
  const listedJson = await listed.json().catch(() => null);
  if (!Array.isArray(listedJson)) {
    log("[deps] 失败单查重返回不是列表 ⇒ 不新建，避免重复单");
    return false;
  }
  const existing = findBlockedIssue(listedJson);
  if (existing) {
    const commented = await input
      .fetchImpl(
        `https://api.github.com/repos/${input.ghRepo}/issues/${String(existing.number)}/comments`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ body }),
          signal: AbortSignal.timeout(20_000),
        },
      )
      .catch(() => null);
    if (!commented?.ok) {
      log(
        `[deps] 已有失败单 #${String(existing.number)} 追加评论没通（${String(commented?.status ?? "network")}）`,
      );
      return false;
    }
    log(`[deps] 已在镜像仓 #${String(existing.number)} 追加本轮失败读数`);
    return true;
  }
  const res = await input
    .fetchImpl(`https://api.github.com/repos/${input.ghRepo}/issues`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        title: blockedIssueTitle(input.reasons),
        body,
        labels: [BLOCKED_ISSUE_LABEL],
      }),
      signal: AbortSignal.timeout(20_000),
    })
    .catch(() => null);
  if (!res?.ok) {
    log(`[deps] 那条单没建成（${String(res?.status ?? "network")}）`);
    return false;
  }
  log("[deps] 已在镜像仓建一条「没能开 PR」的单");
  return true;
}
