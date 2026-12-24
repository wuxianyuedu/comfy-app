// proxy / Sentry 的 runtime 契约（ISSUE #6332）。
//
// Next 16 起 `proxy.ts` 默认且只支持 Node.js runtime；本仓没有任何 Edge 路由，
// 所以 `sentry.edge.config.ts` 与 `instrumentation.ts` 的 edge 分支没有消费者。
// 这三条一起钉住「Edge 配置在场 ⇔ 真的有 Edge 路由」：
//   · 全仓不许出现 `export const runtime = "edge"`；
//   · instrumentation 不许保留 `NEXT_RUNTIME === "edge"` 分支；
//   · 旧的 sentry.edge.config.ts 不再存在。
// 本用例运行期用 readdir 遍历下列仓库子树做全树断言（不是 import）——显式登记给
// 「受影响用例」增量面（规范 13 章 §13.5.8 声明机制；判据 scripts/gates/check-affected-readdir.cjs）：
// @affected-source src/
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const SRC_DIR = path.join(ROOT, "src");

/** 递归收集 src 下的 .ts / .tsx（测试自己数，不借 git / shell）。 */
function sourceFiles(dir: string): Array<string> {
  const out: Array<string> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...sourceFiles(abs));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      out.push(abs);
    }
  }
  return out;
}

describe("proxy / Sentry runtime 契约（ISSUE #6332）", () => {
  it("全仓没有 Edge 路由", () => {
    const offenders = sourceFiles(SRC_DIR).filter((file) =>
      /export const runtime\s*=\s*["']edge["']/u.test(readFileSync(file, "utf8")),
    );
    expect(offenders.map((file) => path.relative(ROOT, file))).toEqual([]);
  });

  it("instrumentation 不再保留 edge 分支", () => {
    const source = readFileSync(path.join(SRC_DIR, "instrumentation.ts"), "utf8");
    expect(source).not.toContain('NEXT_RUNTIME === "edge"');
  });

  it("sentry.edge.config.ts 已删除（没有 Edge 消费者）", () => {
    expect(existsSync(path.join(SRC_DIR, "sentry.edge.config.ts"))).toBe(false);
  });
});
