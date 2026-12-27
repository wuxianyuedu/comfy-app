// `next.config.js` 的 Cache Components 契约（ISSUE #6334）。
//
// 开启 `cacheComponents` 后，路由段配置 `dynamic` / `runtime` / `revalidate` /
// `fetchCache` / `dynamicParams` 一律报错；同步读文件 / 进程快照的 GET 不再自动
// 动态，必须 `await connection()` 才是「等真实请求」。两条都是**构建期才会红**的
// 形态，这里用源码契约提前钉住。
// 本用例运行期用 readdir 遍历下列仓库子树做全树断言（不是 import）——显式登记给
// 「受影响用例」增量面（规范 13 章 §13.5.8 声明机制；判据 scripts/gates/check-affected-readdir.cjs）：
// @affected-source src/
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const APP_DIR = path.join(ROOT, "src", "app");

/** 递归收集 `src/app` 下的 route.ts（测试自己数，不借 git / shell）。 */
function routeFiles(dir: string): Array<string> {
  const out: Array<string> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...routeFiles(abs));
    } else if (entry.name === "route.ts") {
      out.push(abs);
    }
  }
  return out;
}

describe("Cache Components 契约（ISSUE #6334）", () => {
  it("关闭 cacheComponents，避免 PPR 静态壳与逐请求 nonce CSP 冲突", () => {
    const source = readFileSync(path.join(ROOT, "next.config.js"), "utf8");
    expect(source).toMatch(/^\s{2}cacheComponents:\s*false,\s*$/mu);
    expect(source).not.toMatch(/^\s{2}partialPrefetching:\s*true,\s*$/mu);
  });

  it("route.ts 不再导出与 cacheComponents 不兼容的 route segment config", () => {
    const files = routeFiles(APP_DIR);
    expect(files.length, "route.ts 数量异常（递归收集失败？）").toBeGreaterThan(30);
    const offenders = files.filter((file) =>
      /export const (?<segment>runtime|dynamic|revalidate|fetchCache|dynamicParams)\b/u.test(
        readFileSync(file, "utf8"),
      ),
    );
    expect(offenders.map((file) => path.relative(ROOT, file))).toEqual([]);
  });

  it("同步读文件 / 进程快照的 GET 显式 connection()（否则会被预渲染成静态）", () => {
    const requestTimeGets = [
      "src/app/api/schema/route.ts",
      "src/app/api/dev/boot-branches/route.ts",
      "src/app/api/dev/build-id/route.ts",
      "src/app/api/dev/last-exit/route.ts",
      "src/app/api/dev/launch-timings/route.ts",
      "src/app/api/dev/loop-blocks/route.ts",
      "src/app/api/helper/install/route.ts",
      "src/app/api/helper/status/route.ts",
      "src/app/api/comfy/queue/route.ts",
      "src/app/api/comfy/state/route.ts",
      "src/app/api/comfy/stats/route.ts",
    ];
    const missing = requestTimeGets.filter(
      (rel) => !readFileSync(path.join(ROOT, rel), "utf8").includes("await connection()"),
    );
    expect(missing).toEqual([]);
  });
});
