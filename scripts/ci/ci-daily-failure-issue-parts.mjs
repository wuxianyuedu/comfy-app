import { classifyBuildOutcome } from "./ci-build-readout.mjs";
import { isDailyDispatch } from "../gates/check-daily-attendance.mjs";
import { commentHeader } from "../ship/ship-ticket.mjs";

/**
 * 从「每日类派发」里挑**上一跑**：最近一条已有终态的。
 *
 * 为什么不能直接用 `latestDailyDispatch()`：这一格跑在每日链的**开头**，此刻列表里最新那条
 * 就是**正在跑的这一跑** —— 拿它立案等于给一条还没出结果的链写红字。判据取「分类结果不是
 * `running` / `unknown`」，而不是「不是这一跑的 sn」：`CNB_BUILD_ID` 与列表里 `sn` 是否逐字相等
 * **未核**，靠状态判既不需要那个前提，也顺带把「被取消」留在集合里（由调用方按 `cancelled` 不写）。
 *
 * ⚠️ **事件名不足以认「这是哪一档」**（相关记录）：02:00 那条流水线（桌面成品包）
 * 的事件名同样是 `crontab:` 前缀，只按事件名挑，就会把桌包那一跑的红记到每日档头上 ——
 * 现场是 `cnb-7g8-1k60e2jk5` 红在 `打包·壳工具链自证`，标题却写成
 * `ci(daily): … 红在「打包·壳工具链自证」`。所以给了 `lanes` 之后，还要再问一次
 * 「这一跑的流水线名在不在这一档的名单里」—— 流水线名是平台自己写进
 * `get-build-status -v` 的归属，不必猜事件与档的对应关系。
 *
 * @param {{list:any[], details:Array<{sn:string,json:any}>, lanes?:string[]}} input
 *   两份原样读数；`lanes` 是这一档的流水线名（空 ⇒ 退回「只按事件认」，只为旧调用点保留）
 * @returns {{build:any, sn:string, outcome:ReturnType<typeof classifyBuildOutcome>} | {none:string}} 挑不着时给一句原因
 */
export function pickPreviousDaily({ list, details, lanes = [] }) {
  const daily = (Array.isArray(list) ? list : []).filter(isDailyDispatch);
  if (daily.length === 0) {
    return { none: "列表里没有每日类派发（定时 / 手点 / API 三种事件都没有）" };
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const bySn = new Map((details ?? []).map((d) => [String(d.sn), d.json]));
  /** 与 `ci-pr-failure-issue` 的 `--lane` 同一口径：名单为空 = 不按档过滤。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const wanted = new Set((Array.isArray(lanes) ? lanes : []).map((l) => String(l ?? "").trim()));
  let stray = 0;
  for (const build of daily) {
    const sn = String(build.sn ?? "");
    const json = bySn.get(sn);
    if (!json) {
      continue;
    }
    const outcome = classifyBuildOutcome(json);
    if (outcome.state === "running" || outcome.state === "unknown") {
      continue;
    }
    if (wanted.size > 0 && !outcome.pipelines.some((p) => wanted.has(p.name))) {
      stray += 1;
      continue;
    }
    return { build, sn, outcome };
  }
  if (stray > 0) {
    return {
      none:
        `每日类派发有 ${daily.length} 条，最近那条有终态的属于别的档` +
        `（流水线不在 ${[...wanted].join(" / ")} 里 —— 桌包那一档的定时口事件名同样是 ` +
        "`crontab:` 前缀，按事件名认就会把它的红记到这一档头上）",
    };
  }
  return {
    none:
      `每日类派发有 ${daily.length} 条，但没有一条拿得到**终态**的逐格读数` +
      "（在跑的那一跑排除在外；取不到 ≠ 没红，也 ≠ 绿）",
  };
}

/**
 * 拼正文：只有事实与出口。
 *
 * @param {{slug:string, build:any, sn:string, stage:string, skipped:string[],
 *   readout:string[], handle:string, escalation?:string}} input
 * @returns {string}
 */
export function composeBody({ slug, build, sn, stage, skipped, readout, handle, escalation = "" }) {
  return [
    commentHeader(handle),
    "",
    "## 症状（由每日那一跑自动立案，正文只含读数）",
    "",
    `- 构建：\`${sn}\` · 事件 \`${String(build.event ?? "(无)")}\` · 时刻 ${String(
      build.createTime ?? "(无)",
    )}`,
    `- 红在：**「${stage}」**`,
    skipped.length > 0
      ? `- 被它带下去、**根本没跑**的格：${skipped.join("、")}` +
        "（其中 `每日单元测试` / `每日全量E2E` 的唯一执行者就在这条链上，§13.5.21）"
      : "- 这一跑没有「被带下去没跑」的格。",
    "",
    "## 当场读数（平台原样摘录）",
    "",
    "```",
    readout.join("\n").trim() ||
      "(这一格的日志正文没取到 —— 那句不是「日志里没有失败行」，是**取不到**)",
    "```",
    ...(escalation ? ["", escalation] : []),
    "",
    "## 根因：**未判定**",
    "",
    "这一格只把「红了」变成一张单，不替任何人判「是谁的错、为什么红」。定性走既有出口：",
    "",
    `- \`pnpm ship --diagnose ${sn}\` —— 只读取回失败格与失败行（本正文的读数就来自同一条链）`,
    "- `node scripts/gates/base-check.mjs <那条门禁>` —— 分清「红是我的还是主干的」（§13.6.2）",
    "- 拿不到的测量按**没有结论**处理：`2` 不算绿，也不算红（既有口径）",
    "",
    `日志出处：https://cnb.cool/${slug}/-/build/logs/${sn}`,
    "",
    "> 本单由 `scripts/ci/ci-daily-failure-issue.mjs` 建。判据链复用既有那几份" +
      "（`check-daily-attendance` 取派发、`ci-build-readout` 定性与取逐格），没有第二套判决。",
    "> 同一格再次红时**不新建**，在这张单下追加一条读数 —— 号一关，欠着的东西连可见性都没了。",
  ].join("\n");
}
