// Next 的「往 AGENTS.md 写托管块」契约（ISSUE #3669 的 16.5 续章）。
//
// 背景：Next 16 起 `next dev` 会往仓库根的 AGENTS.md 追加托管块；16.5 又把
// `experimental.agentUpgrade` 的默认改成 `'security'`（config-shared.js），于是
// dev / build 再追加一块 `nextjs-agent-upgrade`（升级提醒委托给代理）。本仓
// AGENTS.md 是协作规范本体且已入库 ⇒ 这两处都会被写成与工作无关的稳定脏改动，
// 且「要不要升级依赖」的决策权会被挪到 Next 的提示里。配置必须显式关闭两者。
//
// 判据用源码文本（与 `next-config-turbopack-cache.test.ts` 同一套风格）：import
// next.config.js 会连带执行 env 推导与 CI 槽分支，超出本契约要守护的范围。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");

describe("next.config.js 不许 Next 往 AGENTS.md 写块（ISSUE #3669 / Next 16.5）", () => {
  it("显式关闭 agentRules 与 agentUpgrade（16.5 的 agentUpgrade 默认是 'security'）", () => {
    const source = readFileSync(path.join(ROOT, "next.config.js"), "utf8");
    expect(source).toMatch(/\bagentRules\s*:\s*false\b/u);
    expect(source).toMatch(/\bagentUpgrade\s*:\s*false\b/u);
  });

  it("AGENTS.md 里没有任何 Next 托管块（dev / build 不许写规范文件）", () => {
    const agents = readFileSync(path.join(ROOT, "AGENTS.md"), "utf8");
    for (const marker of [
      "nextjs-agent-rules",
      "nextjs-agent-upgrade",
      "nextjs-agent-feedback",
    ] as const) {
      expect(agents, `AGENTS.md 里出现了 Next 托管块 ${marker}`).not.toContain(marker);
    }
  });
});
