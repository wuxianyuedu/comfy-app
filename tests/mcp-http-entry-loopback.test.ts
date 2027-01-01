/**
 * Workshop MCP HTTP 入口的可达面判据（硬规则 20 / §12.14）：该入口暴露**会写库、会花本机
 * 额度**的工具且无鉴权，「谁连得上」即唯一信任边界。失败不报错：绑所有网卡时同网段主机可直接驱动写操作，通配 CORS 让任意站点也可驱动，均不让现有判据变红。
 * 判源码形状而非运行时，守「host 省掉 / 通配加回来」当场红；`listen()` 省略 host 时 Node 绑 `::`（所有网卡，Windows 双栈下同形暴露 IPv4），最易被写回，故单独钉一条。
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  allowedHostsEnvValue,
  buildNextListenArgs,
  LISTEN_HOST_ENV_KEY,
  LOOPBACK_HOST,
  nextListenWarning,
  parseListenHostArg,
  resolveNextListenHost,
} from "../scripts/launcher-core/next-listen-host.mjs";

import { stripComments } from "./helpers/strip-comments";

const ROOT = path.resolve(import.meta.dirname, "..");
const ENTRY = "tools/workshop-mcp-http.ts";
const source = stripComments(fs.readFileSync(path.join(ROOT, ENTRY), "utf8"));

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

  it("显式非回环监听把该 host 交给入口 Host 白名单；回环与通配地址都不写", () => {
    /* 回环本来就在名单里；通配地址（0.0.0.0 / ::）不是任何请求会带的 Host 值 —— 这两种
     * 都靠使用者自己在 .env 列真正会出现在 Host 里的地址。 */
    expect(allowedHostsEnvValue("127.0.0.1")).toBeNull();
    expect(allowedHostsEnvValue("localhost")).toBeNull();
    expect(allowedHostsEnvValue("[::1]")).toBeNull();
    expect(allowedHostsEnvValue("0.0.0.0")).toBeNull();
    expect(allowedHostsEnvValue("::")).toBeNull();
    expect(allowedHostsEnvValue("192.168.1.10")).toBe("192.168.1.10");
    expect(allowedHostsEnvValue("Dev.Local")).toBe("dev.local");
  });

  it("风险提示说清「非回环 Host 的写端点已被入口闸阻断」与白名单怎么配", () => {
    const wildcard = nextListenWarning("[dev.mjs]", "0.0.0.0");
    expect(wildcard).toContain("COMFYAPP_ALLOWED_HOSTS");
    expect(wildcard).toContain("403");
    const specific = nextListenWarning("[dev.mjs]", "192.168.1.10");
    expect(specific).toContain("COMFYAPP_ALLOWED_HOSTS=192.168.1.10");
  });

  it("两个启动脚本都把白名单变量透传给 Next 子进程", () => {
    for (const rel of ["scripts/dev.mjs", "scripts/start.mjs"]) {
      const src = stripComments(fs.readFileSync(path.join(ROOT, rel), "utf8"));
      expect(src, `${rel} 应把 host 写进入口白名单`).toContain("allowedHostsEnvValue(");
      expect(src, `${rel} 应把该变量交给 Next 子进程`).toContain("[ALLOWED_HOSTS_ENV]");
    }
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
      const src = stripComments(fs.readFileSync(path.join(ROOT, rel), "utf8"));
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

  it("裸 dev / start 缺省都回显回环；显式 -H 0.0.0.0 打印无鉴权风险提示", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "listen-host-"));
    try {
      const copyScript = (entryRel: string): string => {
        const entrySrc = path.join(ROOT, "scripts", entryRel);
        const pending = [entrySrc];
        const seen = new Set<string>();
        while (pending.length > 0) {
          const file = pending.shift();
          if (file === undefined || seen.has(file)) {
            continue;
          }
          seen.add(file);
          if (!fs.existsSync(file)) {
            continue;
          }
          const rel = path.relative(ROOT, file);
          if (rel.startsWith("..")) {
            continue;
          }
          const dest = path.join(tmp, rel);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.copyFileSync(file, dest);
          const src = fs.readFileSync(file, "utf8");
          for (const match of src.matchAll(
            /from\s+"(?<spec>\.{1,2}\/[^"]+\.(?:mjs|cjs|ts|tsx))"/g,
          )) {
            const spec = match.groups?.["spec"];
            if (spec !== undefined) {
              pending.push(path.resolve(path.dirname(file), spec));
            }
          }
        }
        return path.join(tmp, "scripts", entryRel);
      };

      const cases: Array<{
        args: Array<string>;
        expectedHost: string;
        prefix: string;
        script: string;
        stderrMustHave: Array<string>;
        stderrMustNotHave: Array<string>;
      }> = [
        {
          script: copyScript("dev.mjs"),
          prefix: "[dev.mjs]",
          args: [],
          expectedHost: "127.0.0.1",
          stderrMustHave: ["env-preflight"],
          stderrMustNotHave: ["非回环", "无鉴权"],
        },
        {
          script: copyScript("start.mjs"),
          prefix: "[start.mjs]",
          args: [],
          expectedHost: "127.0.0.1",
          stderrMustHave: ["env-preflight"],
          stderrMustNotHave: ["非回环", "无鉴权"],
        },
        {
          script: copyScript("dev.mjs"),
          prefix: "[dev.mjs]",
          args: ["-H", "0.0.0.0"],
          expectedHost: "0.0.0.0",
          stderrMustHave: ["非回环地址 0.0.0.0", "无鉴权", "/api/mcp"],
          stderrMustNotHave: [],
        },
        {
          script: copyScript("start.mjs"),
          prefix: "[start.mjs]",
          args: ["-H", "0.0.0.0"],
          expectedHost: "0.0.0.0",
          stderrMustHave: ["非回环地址 0.0.0.0", "无鉴权", "/api/mcp"],
          stderrMustNotHave: [],
        },
      ];
      for (const c of cases) {
        const r = spawnSync(process.execPath, [c.script, ...c.args], {
          encoding: "utf8",
          cwd: tmp,
          env: {
            ...process.env,
            SKIP_ENV_VALIDATION: "",
            BETTER_AUTH_SECRET: " ",
            BETTER_AUTH_GITHUB_CLIENT_ID: " ",
            BETTER_AUTH_GITHUB_CLIENT_SECRET: " ",
          },
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 60_000,
        });
        expect(r.status, `${c.prefix} ${c.args.join(" ")} 缺 .env 时应非零退出`).not.toBe(0);
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        const stdout = r.stdout ?? "";
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
        const stderr = r.stderr ?? "";
        expect(stdout).toContain(`${c.prefix} COMFYAPP_PORT=`);
        expect(stdout).toContain(`host=${c.expectedHost}`);
        for (const fragment of c.stderrMustHave) {
          expect(stderr).toContain(fragment);
        }
        for (const fragment of c.stderrMustNotHave) {
          expect(stderr).not.toContain(fragment);
        }
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }, 90_000);
});

describe("监听地址注入（控制台准入的判据来源）", () => {
  it("dev / start 起 Next 时把实际 -H 值放进进程环境（控制台据此判有没有暴露到回环之外）", () => {
    for (const rel of ["scripts/dev.mjs", "scripts/start.mjs"]) {
      const src = stripComments(fs.readFileSync(path.join(ROOT, rel), "utf8"));
      expect(src, `${rel} 应 import 共享的 env 键名`).toContain("LISTEN_HOST_ENV_KEY");
      expect(
        src,
        `${rel} 起 Next 时没把监听地址交给子进程 —— 控制台会因读不到而一律 403（fail-closed）`,
      ).toMatch(new RegExp(`\\[LISTEN_HOST_ENV_KEY\\]\\s*:\\s*hostname`));
    }
  });

  it("桌包（standalone）恒绑回环：装配出的 env 里真的带着这个键，值为回环地址", async () => {
    const { buildStandaloneRuntimeEnv } =
      await import("../scripts/launcher-core/standalone-runtime-env.mjs");
    const appRoot = fs.mkdtempSync(path.join(os.tmpdir(), "listen-host-env-"));
    try {
      const env = buildStandaloneRuntimeEnv({ appRoot, port: 4123 });
      expect(env[LISTEN_HOST_ENV_KEY]).toBe(LOOPBACK_HOST);
    } finally {
      fs.rmSync(appRoot, { recursive: true, force: true });
    }
  });

  it("读侧（console-guard）的 env 键名与启动链路那一侧逐字相同", () => {
    const guard = fs.readFileSync(path.join(ROOT, "src/lib/console/console-guard.ts"), "utf8");
    const matched = /LISTEN_HOST_ENV_KEY\s*=\s*"(?<key>[A-Z0-9_]+)"/.exec(guard);
    expect(matched?.groups?.["key"], "console-guard 里没找到 LISTEN_HOST_ENV_KEY 的字面量值").toBe(
      LISTEN_HOST_ENV_KEY,
    );
  });

  it("绑定地址的字面量只有 next-listen-host 一份（不许在别处再写一个 127.0.0.1 当监听配置）", () => {
    expect(LISTEN_HOST_ENV_KEY).toBe("COMFYAPP_LISTEN_HOST");
    expect(LOOPBACK_HOST).toBe("127.0.0.1");
  });
});
