/**
 * 独立工具台 · 启动参数与 Windows 双击入口契约（ISSUE #6293）。
 *
 * 两件容易静默漂移的事各一条：
 * 1. `--open` / `--port` 的解析（服务端一被 import 就 listen，解析必须留在纯函数里）；
 * 2. `tools/start/toolbox.ps1` 的形态 —— BOM、头注释里的跨平台等价、以及
 *    「只做定位 → 转交 → 收尾」这条入口约定（服务不许在 .ps1 里再起一份）。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { parseToolboxArgs } from "../tools/toolbox/args";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ENTRY = join(ROOT, "tools", "start", "toolbox.ps1");
const LAUNCHER = join(ROOT, "tools", "toolbox", "entry.mjs");

/** `package.json` 的解析结果用（`JSON.parse` 返回 any，先窄化再读）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

describe("parseToolboxArgs：--port / --open", () => {
  it("默认：端口 0（系统分配）、不自动打开浏览器", () => {
    expect(parseToolboxArgs([])).toEqual({ open: false, port: 0 });
  });

  it("--port 4319 --open：两个都给时都生效", () => {
    expect(parseToolboxArgs(["--port", "4319", "--open"])).toEqual({ open: true, port: 4319 });
  });

  it("--open 在 --port 前后都认，顺序不影响结果", () => {
    expect(parseToolboxArgs(["--open", "--port", "4319"])).toEqual({ open: true, port: 4319 });
  });

  it("非法 / 缺值的端口回落到 0，不抛", () => {
    expect(parseToolboxArgs(["--port"])).toEqual({ open: false, port: 0 });
    expect(parseToolboxArgs(["--port", "abc"])).toEqual({ open: false, port: 0 });
    expect(parseToolboxArgs(["--port", "70000"])).toEqual({ open: false, port: 0 });
    expect(parseToolboxArgs(["--port", "0"])).toEqual({ open: false, port: 0 });
  });
});

describe("tools/start/toolbox.ps1：Windows 双击入口形态", () => {
  const bytes = readFileSync(ENTRY);

  it("UTF-8 with BOM（无 BOM 会被 PowerShell 5.1 按 GBK 解码）", () => {
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("registry 头元数据写清跨平台等价与自动打开浏览器参数", () => {
    const registry: unknown = JSON.parse(
      readFileSync(join(ROOT, "tools/tools.registry.json"), "utf8"),
    );
    const tools = isRecord(registry) && Array.isArray(registry["tools"]) ? registry["tools"] : [];
    const tb = tools.find(
      (item): item is Record<string, unknown> =>
        isRecord(item) && item["id"] === "ps1:tools/start/toolbox.ps1",
    );
    expect(tb?.["altCommand"]).toBe("pnpm toolbox");
    const description = typeof tb?.["description"] === "string" ? tb["description"] : "";
    expect(description).toContain("--open");
    expect(description).toContain("自动用系统默认浏览器");
    expect(tb?.["dispatch"]).toMatchObject({
      kind: "pnpm",
      script: "toolbox",
      fixedArgs: ["--open"],
    });
  });

  it("只做定位 → 转交 → 收尾：经 dispatcher 转交，不在 .ps1 里再起一份服务", () => {
    const text = bytes.toString("utf8");
    expect(text).toContain("scripts/devtools/tool-dispatch.mjs");
    expect(text).toContain('"ps1:tools/start/toolbox.ps1"');
    expect(text).toContain("exit $LASTEXITCODE");
    expect(text).not.toContain("http.createServer");
    expect(text).not.toContain("server.listen");
  });
});

describe("tools/toolbox/entry.mjs：跨平台入口", () => {
  const text = readFileSync(LAUNCHER, "utf8");

  it("装 tsx 的 ESM 钩子后加载 server.ts（跨平台侧是真实 .mjs 入口）", () => {
    expect(text).toContain('import("tsx/esm/api")');
    expect(text).toContain('import("./server.ts")');
  });

  it("package.json 的 toolbox 脚本指向它", () => {
    const pkg: unknown = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(isRecord(pkg) && isRecord(pkg["scripts"]) ? pkg["scripts"]["toolbox"] : undefined).toBe(
      "node tools/toolbox/entry.mjs",
    );
  });
});
