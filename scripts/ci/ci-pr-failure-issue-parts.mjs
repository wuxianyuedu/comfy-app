import { commentHeader } from "../ship/ship-ticket.mjs";
import { cnbJson } from "../ship/ship-exec.mjs";

/**
 * 拼正文：只有事实与出口。
 *
 * @param {{slug:string, target:{sn:string,event:string,eventUrl:string,
 *   prIid:number|null, lane?:string|null},
 *   stage:string, skipped:string[], readout:string[], handle:string}} input
 * @returns {string}
 */
export function composeBody({ slug, target, stage, skipped, readout, handle }) {
  const lane = target.lane ?? null;
  const where =
    target.prIid === null
      ? lane
        ? `事件 \`${target.event || "(取不到)"}\`（没有 PR 可挂 ⇒ 落到「${lane}」这一族）`
        : "（没有 PR 可挂）"
      : `PR #${target.prIid}`;
  return [
    commentHeader(handle),
    "",
    lane && target.prIid === null
      ? "## 症状（这一跑红了，本段只含读数）"
      : "## 症状（PR 那一跑红了，本段只含读数）",
    "",
    `- 构建：\`${target.sn}\` · 事件 \`${target.event || "(取不到)"}\` · ${where}`,
    `- 红在：**「${stage}」**`,
    skipped.length > 0
      ? `- 被它带下去、**根本没跑**的格：${skipped.join("、")}`
      : "- 这一跑没有「被带下去没跑」的格。",
    "",
    "## 当场读数（平台原样摘录）",
    "",
    "```",
    readout.join("\n").trim() ||
      "(这一格的日志正文没取到 —— 那句不是「日志里没有失败行」，是**取不到**)",
    "```",
    "",
    "## 根因：**未判定**",
    "",
    "这一段只把「红了」变成看得见的东西，不替任何人判「是谁的错、为什么红」。定性走既有出口：",
    "",
    `- \`pnpm ship --diagnose ${target.sn}\` —— 只读取回失败格与失败行（本正文的读数就来自同一条链）`,
    "- `node scripts/gates/base-check.mjs <那条门禁>` —— 分清「红是我的还是主干的」（§13.6.2）",
    "- 拿不到的测量按**没有结论**处理：`2` 不算绿，也不算红",
    "",
    `日志出处：https://cnb.cool/${slug}/-/build/logs/${target.sn}`,
    "",
    "> 本段由 `scripts/ci/ci-pr-failure-issue.mjs` 写。判据链复用既有那几份" +
      "（`ci-build-readout` 定性取逐格、`check-daily-attendance` 取详情），没有第二套判决。",
    target.prIid === null
      ? "> 同一格再次红时**不新建**，在这张单下追加一条读数 —— 号一关，欠着的东西连可见性都没了。"
      : "> 落点是这张 PR（一条诉求一张单）：同一笔改动再红就在同一处追加，不另开单。",
  ].join("\n");
}

/**
 * 当前开着的单（只在「没有 PR 可挂」那一支用得到）。
 *
 * @param {(cmd:string,args:string[])=>any} run 执行者
 * @param {string} slug 仓库路径
 * @returns {Array<{number:number,title:string}> | null} 取不到 ⇒ null（调用方据此**不新建**）
 */
export function openIssues(run, slug) {
  const res = cnbJson(run, [
    "issues",
    "list-issues",
    "--repo",
    slug,
    "--state",
    "open",
    "--page-size",
    "100",
    "-v",
  ]);
  if (!res) {
    return null;
  }
  const d = res.json?.data;
  const arr = Array.isArray(res.json)
    ? res.json
    : Array.isArray(d?.data)
      ? d.data
      : Array.isArray(d)
        ? d
        : null;
  if (!arr) {
    return null;
  }
  return arr.map((/** @type {any} */ i) => ({
    number: Number(i?.number ?? 0),
    title: String(i?.title ?? ""),
  }));
}
