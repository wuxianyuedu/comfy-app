// `next.config.js` 的安全响应头与「忽略构建期类型错误」的形态判据（安全台账 C7）。
//
// 两件事各钉一半：
//   · `poweredByHeader` 必须显式关掉 —— Next 默认在每个响应里回
//     `X-Powered-By: Next.js`，本应用（本地桌面壳 + 自用 dev server）没有任何地方
//     需要它，漏掉时只是静默地多一个框架与版本指纹。
//   · `typescript.ignoreBuildErrors` 是**有理由的取舍**（双 TS 别名让 Next 内置检测
//     认不出 alias 包），不是可以随手改的参数：它开着时，上方必须写明「类型正确性由
//     独立 `tsc --noEmit` 门禁保证」这条出路 —— 否则等于把类型检查整个关掉，而这种
//     形态在构建期不会红、只有在运行时才暴露。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CONFIG_SOURCE = readFileSync(path.resolve(__dirname, "..", "next.config.js"), "utf8");
const CONFIG_LINES = CONFIG_SOURCE.split("\n");

/** `ignoreBuildErrors` 那一行往上找的窗口：注释紧贴在键上方，取 12 行足够覆盖。 */
const REASON_WINDOW_LINES = 12;

describe("next.config.js 安全响应头形态", () => {
  it("显式关闭 poweredByHeader（不回 X-Powered-By 指纹）", () => {
    expect(CONFIG_SOURCE).toMatch(/^\s{2}poweredByHeader:\s*false,\s*$/mu);
    expect(CONFIG_SOURCE).not.toMatch(/^\s{2}poweredByHeader:\s*true,\s*$/mu);
  });

  it("ignoreBuildErrors 开着时，紧邻上方必须写明独立 tsc 门禁兜底", () => {
    const at = CONFIG_LINES.findIndex((line) => /ignoreBuildErrors:\s*true/u.test(line));
    expect(
      at,
      "没找到 typescript.ignoreBuildErrors: true —— 若已解决，本用例与台账同批改",
    ).toBeGreaterThan(0);
    const reason = CONFIG_LINES.slice(Math.max(0, at - REASON_WINDOW_LINES), at).join("\n");
    expect(reason).toMatch(/tsc --noEmit/u);
  });
});
