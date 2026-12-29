// Next 的「往 AGENTS.md 写托管块」契约（ISSUE #3669；升级提醒见 ISSUE #6247）。
//
// 背景：Next 16 起 `next dev` 会往仓库根的 AGENTS.md 维护三段托管内容，各自独立开关：
//   · `agentRules`（默认 true）——「This is NOT the Next.js you know」整段；
//   · `agentUpgrade`（16.5 起默认 `'security'`）—— 升级提醒工作流说明；
//   · `agentFeedback`（默认 false）—— 让代理向 Next 回传反馈。
// 本仓：`agentRules` / `agentFeedback` 关闭（规范文件不该被 Next 写规则或让它代发反馈），
// `agentUpgrade` 取 `'security'`（只在安全公告命中时打断 dev，CI 不查公告）。
//
// 判据用源码文本（与 `next-config-turbopack-cache.test.ts` 同一套风格）：import
// next.config.js 会连带执行 env 推导与 CI 槽分支，超出本契约要守护的范围。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");

/** 配置里 `agentUpgrade` 赋值的右侧（去掉引号与行尾逗号）。 */
function agentUpgradeValue(): string {
  const source = readFileSync(path.join(ROOT, "next.config.js"), "utf8");
  const m = /\bagentUpgrade\s*:\s*(?<rhs>[^\n]+)/u.exec(source);
  expect(m?.groups?.["rhs"], "next.config.js 里找不到 agentUpgrade 的赋值").toBeTruthy();
  return (m?.groups?.["rhs"] ?? "")
    .trim()
    .replace(/,$/u, "")
    .trim()
    .replaceAll(/^["']|["']$/gu, "");
}

describe("next.config.js 的 AGENTS.md 托管块契约（ISSUE #3669 / #6247）", () => {
  it("agentRules 关闭；agentUpgrade 取允许的提醒档（security / latest / experimental-future）", () => {
    const source = readFileSync(path.join(ROOT, "next.config.js"), "utf8");
    expect(source).toMatch(/\bagentRules\s*:\s*false\b/u);
    expect(["security", "latest", "experimental-future"]).toContain(agentUpgradeValue());
  });

  it("AGENTS.md 只允许 nextjs-agent-upgrade 一块托管内容（rules / feedback 不许出现）", () => {
    const agents = readFileSync(path.join(ROOT, "AGENTS.md"), "utf8");
    expect(agents, "agentRules: false 仍被写进了 AGENTS.md").not.toContain("nextjs-agent-rules");
    expect(agents, "agentFeedback 未开启却被写进了 AGENTS.md").not.toContain(
      "nextjs-agent-feedback",
    );
    /* upgrade 块由 `next dev` 写：允许存在，但必须成对（半块 = 被手工改坏）。 */
    const begins = agents.split("<!-- BEGIN:nextjs-agent-upgrade -->").length - 1;
    const ends = agents.split("<!-- END:nextjs-agent-upgrade -->").length - 1;
    expect(
      begins,
      `AGENTS.md 里 nextjs-agent-upgrade 块不成对（BEGIN ${begins} / END ${ends}）`,
    ).toBe(ends);
  });

  it("Request Insights 只在 dev 打开（ISSUE #6305）", () => {
    const source = readFileSync(path.join(ROOT, "next.config.js"), "utf8");
    expect(source).toMatch(/\brequestInsights\s*:\s*IS_DEV\b/u);
  });
});
