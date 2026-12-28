/**
 * Workshop MCP HTTP 入口的可达面判据（硬规则 20 / §12.14）：该入口暴露**会写库、会花本机
 * 额度**的工具且无鉴权，「谁连得上」即唯一信任边界。失败不报错：绑所有网卡时同网段主机可直接驱动写操作，通配 CORS 让任意站点也可驱动，均不让现有判据变红。
 * 判源码形状而非运行时，守「host 省掉 / 通配加回来」当场红；`listen()` 省略 host 时 Node 绑 `::`（所有网卡，Windows 双栈下同形暴露 IPv4），最易被写回，故单独钉一条。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildNextListenArgs,
  LOOPBACK_HOST,
  nextListenWarning,
  parseListenHostArg,
  resolveNextListenHost,
} from "../scripts/launcher-core/next-listen-host.mjs";

import { stripComments } from "./helpers/strip-comments";

const ROOT = path.resolve(import.meta.dirname, "..");
const ENTRY = "tools/workshop-mcp-http.ts";
const source = stripComments(readFileSync(path.join(ROOT, ENTRY), "utf8"));

describe("Workshop MCP HTTP 入口的可达面", () => {
  it("监听必须显式绑回环主机，不允许省略 host", () => {
    const bound = /\.listen\(\s*PORT\s*,\s*LOOPBACK_HOST\b/.test(source);
    expect(bound, `${ENTRY} 的 listen() 必须带 LOOPBACK_HOST 作为第二个实参`).toBe(true);

    const bareListen = /\.listen\(\s*PORT\s*,\s*\(\s*\)\s*=>/.test(source);
    expect(
      bareListen,
      `${ENTRY} 里 listen() 的第二个实参又是回调（= 省略 host，绑到所有网卡）`,
    ).toBe(false);
  });

  it("回环主机只有 endpoints 这一个出处（不许在入口里写字面量）", () => {
    expect(
      source.includes('from "~/lib/endpoints"'),
      `${ENTRY} 应 import ~/lib/endpoints 的 LOOPBACK_HOST（硬规则 20：回环地址只在此定义一次）`,
    ).toBe(true);
    expect(/"127\.0\.0\.1"|"localhost"/.test(source), `${ENTRY} 里出现了写死的回环主机字面量`).toBe(
      false,
    );
  });

  it("跨源默认关闭：不许出现通配 ACAO，放行值只能来自按 origin 登记的白名单", () => {
    expect(
      /Access-Control-Allow-Origin"\s*,\s*"\*"/.test(source),
      `${ENTRY} 发出了通配 CORS —— 等于把「任意网页可驱动这些写操作」这条路径打开`,
    ).toBe(false);

    const gated =
      /if\s*\([^)]*ALLOWED_ORIGINS\.includes\(origin\)/.test(source) &&
      /setHeader\(\s*"Access-Control-Allow-Origin"\s*,\s*origin\s*\)/.test(source);
    expect(
      gated,
      `${ENTRY} 的 CORS 头必须在 MCP_HTTP_ALLOWED_ORIGINS 命中时才发，且值为该 origin 本身`,
    ).toBe(true);
  });
});

describe("pnpm dev / start 的默认监听地址", () => {
  it("缺省解析为回环，只有显式 -H/--hostname 才覆盖", () => {
    expect(resolveNextListenHost([])).toEqual({
      hostname: "127.0.0.1",
      explicit: false,
      loopback: true,
    });
    expect(resolveNextListenHost(["-p", "3100"])).toEqual({
      hostname: "127.0.0.1",
      explicit: false,
      loopback: true,
    });
    expect(resolveNextListenHost(["-H", "0.0.0.0"])).toEqual({
      hostname: "0.0.0.0",
      explicit: true,
      loopback: false,
    });
    expect(resolveNextListenHost(["--hostname=0.0.0.0"]).hostname).toBe("0.0.0.0");
    expect(resolveNextListenHost(["--hostname", "::"]).loopback).toBe(false);
    expect(resolveNextListenHost(["-H", "localhost"]).loopback).toBe(true);
    expect(resolveNextListenHost(["-H", "::1"]).loopback).toBe(true);
    expect(resolveNextListenHost(["-H", "[::1]"]).loopback).toBe(true);
    expect(resolveNextListenHost(["-H", "127.0.0.2"]).loopback).toBe(true);
    expect(resolveNextListenHost(["-H", "192.168.1.10"]).loopback).toBe(false);
    /* 缺值 / 后面紧跟别的旗标时按未指定处理，不让 `-H -p 3100` 把 `-p` 当主机名。 */
    expect(parseListenHostArg(["-H"])).toBeNull();
    expect(parseListenHostArg(["-H", "-p", "3100"])).toBeNull();
  });

  it("Next 参数总是显式带 -H，两个模式缺省都落到 127.0.0.1", () => {
    expect(buildNextListenArgs({ mode: "dev", port: 3100, hostname: LOOPBACK_HOST })).toEqual([
      "dev",
      "--turbopack",
      "-p",
      "3100",
      "-H",
      "127.0.0.1",
    ]);
    expect(buildNextListenArgs({ mode: "start", port: 3100, hostname: LOOPBACK_HOST })).toEqual([
      "start",
      "-p",
      "3100",
      "-H",
      "127.0.0.1",
    ]);
    expect(buildNextListenArgs({ mode: "dev", port: 3100, hostname: "0.0.0.0" }).slice(-2)).toEqual(
      ["-H", "0.0.0.0"],
    );
  });

  it("非回环显式监听时给出无鉴权写端点风险提示，回环默认不刷屏", () => {
    expect(nextListenWarning("[dev.mjs]", "127.0.0.1")).toBeNull();
    expect(nextListenWarning("[start.mjs]", "localhost")).toBeNull();
    const warning = nextListenWarning("[dev.mjs]", "0.0.0.0");
    expect(warning).not.toBeNull();
    expect(warning).toContain("0.0.0.0");
    expect(warning).toContain("无鉴权");
    expect(warning).toContain("/api/mcp");
    expect(warning).toContain("127.0.0.1");
  });

  it("两个启动脚本都走共用件、无条件构造 -H 参数（不许退回「只有显式 host 才传」）", () => {
    for (const [rel, mode] of [
      ["scripts/dev.mjs", "dev"],
      ["scripts/start.mjs", "start"],
    ] as const) {
      const src = stripComments(readFileSync(path.join(ROOT, rel), "utf8"));
      expect(src, `${rel} 应使用共享监听地址解析`).toContain(
        'from "./launcher-core/next-listen-host.mjs"',
      );
      expect(src).toContain("resolveNextListenHost(");
      expect(src).toMatch(new RegExp(`buildNextListenArgs\\(\\{ mode: "${mode}"`));
      expect(src, `${rel} 应打印非回环风险提示`).toContain("nextListenWarning(");
      expect(
        /if\s*\(\s*hostname\s*\)\s*\{\s*nextArgs\.push\(\s*"-H"/.test(src),
        `${rel} 里仍保留「只有显式 hostname 才传 -H」的旧条件分支`,
      ).toBe(false);
    }
  });
});
