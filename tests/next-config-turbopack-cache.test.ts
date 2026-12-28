// `next.config.js` 的 Turbopack dev 持久缓存契约（#3559 / #6309）。
//
// 背景：Next 16.4.3 默认 `experimental.turbopackFileSystemCacheForDev: true`
// （config-shared.js L293），与 turbopack-subscribe 的 hmrVersion 校验（上游
// #97966）组合出「整页 reload 死循环」——持久缓存恢复后 clientHmrVersion 被
// chunk list 的 restart 消息推高，页面 turbopack-subscribe 携带旧版本即被回
// `RELOAD_PAGE`，客户端静默整页刷新，新页面的路由请求又推高版本，无限循环
// （现场：每 ~2.3s 一次 `GET /workspace` + `✓ Compiled`，console 零报错；
// 上游复现与记录见 vercel/next.js #100267）。
//
// #6309 起改为**观察期默认开启**：16.5 的自动磁盘缓存清理只在该缓存开启时有意义，
// 上游 #100267 仍未关闭 ⇒ 保留一键回退 `COMFY_TURBOPACK_DEV_CACHE=0`，并配
// `pnpm dev:cache:report --post` 收集复现频率；报告过多再回退默认值。
//
// 判据用源码文本（与 src-tauri/lib.rs 的 fn_body 源码断言同一套风格），不 import
// 配置模块——后者会连带执行 env 推导与 CI 槽分支，超出本契约要守护的范围。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CONFIG_PATH = path.resolve(__dirname, "../next.config.js");

/** 配置里那一格赋值的右侧表达式（只取一行，配置是单行赋值）。 */
function cacheSwitchExpression(): string {
  const source = readFileSync(CONFIG_PATH, "utf8");
  const m = /turbopackFileSystemCacheForDev\s*:\s*(?<rhs>[^\n]+?)\s*,\s*(?:\n|$)/.exec(source);
  expect(
    m?.groups?.["rhs"],
    "next.config.js 里找不到 turbopackFileSystemCacheForDev 的赋值",
  ).toBeTruthy();
  return m?.groups?.["rhs"] ?? "";
}

describe("next.config.js Turbopack dev 持久缓存契约（#3559 / #6309）", () => {
  it("观察期默认开启：只有 COMFY_TURBOPACK_DEV_CACHE=0 才关闭", () => {
    const rhs = cacheSwitchExpression();
    expect(rhs).not.toBe("true");
    expect(rhs).toMatch(
      /process\.env(?:\.COMFY_TURBOPACK_DEV_CACHE|\["COMFY_TURBOPACK_DEV_CACHE"\])\s*!==\s*["']0["']/,
    );
  });

  it("回退只认字符串 0：`=1` / 任意其它值都保持开启，不出现「写错值就悄悄变档」", () => {
    const rhs = cacheSwitchExpression();
    expect(rhs).toContain(`!== "0"`);
    expect(rhs).not.toContain(`=== "1"`);
  });
});
