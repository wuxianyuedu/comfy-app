/**
 * `ci-ga-daily-failure-body.mjs` —— GA 每日失败立案的正文拼装层（纯函数）。
 *
 * 从 `ci-ga-daily-failure-issue.mjs` 拆出，职责只有一件事：把症状、当场读数、
 * 首屏简报、日志摘录、根因与出口拼成一张单的 Markdown 正文；取数 / 去重 / 写入
 * 仍留在立案入口里。入口文件因此回到 900 行/500 行建议线以下，且不触碰 R5 棘轮。
 */
import { commentHeader } from "../ship/ship-ticket.mjs";
import { formatBriefLines } from "./ci-ga-failure-log-shape.mjs";

/**
 * 拼正文：只有事实与出口。
 *
 * @param {{
 *   brief?: {step: string | null, keyLines: string[], unavailable?: boolean} | null,
 *   escalation?: string,
 *   ghRepo: string,
 *   handle: string,
 *   logReadout?: string,
 *   runId: string,
 *   sha: string,
 *   step: string,
 *   workflowName?: string,
 * }} input
 * @returns {string}
 */
export function composeBody({
  brief = null,
  escalation = "",
  ghRepo,
  handle,
  logReadout = "",
  runId,
  sha,
  step,
  workflowName = "Daily (mirror)",
}) {
  const runUrl = `https://github.com/${ghRepo}/actions/runs/${runId}`;
  const briefLines = brief
    ? formatBriefLines(brief)
    : [
        "- 先看下方「疑似关键行」，再看失败窗口尾部；`失败注解` 只有 `Process completed with exit code 1` 时也不代表没信息。",
      ];
  return [
    commentHeader(handle),
    "",
    "## 先看这里（30 秒定位）",
    "",
    `- 红档：\`${workflowName}\` · 镜像仓 \`${ghRepo}\` · 红格：**「${step}」**`,
    `- 构建：run ${runId || "(无)"} · sha \`${sha || "(无)"}\``,
    ...briefLines,
    "",
    "## 当场读数（出处）",
    "",
    `- GA run（完整日志/失败行出处）：${runUrl} · 复核：\`gh run view ${runId || "<runId>"} --repo ${ghRepo} --log-failed\``,
    ...(logReadout ? ["", logReadout] : []),
    ...(escalation ? ["", escalation] : []),
    "",
    "## 根因：**未判定**",
    "",
    "这一格只把「GA 每日档红了」变成一张单，不替任何人判「是谁的错、为什么红」。定性走既有出口：",
    "",
    `- \`gh run view ${runId || "<runId>"} --repo ${ghRepo} --log-failed\` —— 取失败格的日志正文`,
    "- `node scripts/gates/base-check.mjs <那条门禁>` —— 分清「红是我的还是主干的」（§13.6.2）",
    "- 拿不到的测量按**没有结论**处理：`2` 不算绿，也不算红",
    "",
    "> 本单由 `scripts/ci/ci-ga-daily-failure-issue.mjs` 建（GA 侧 `if: failure()`）。",
    "> 同一格再次红时**不新建**，在这张单下追加一条读数 —— 号一关，欠着的东西连可见性都没了。",
  ].join("\n");
}
