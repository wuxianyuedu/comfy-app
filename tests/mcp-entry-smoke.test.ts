/**
 * 工坊 MCP 两个真实 transport 入口的冒烟：vitest.config.ts 把 `server-only`
 * 别名到测试替身，模块图里 import 永远不抛，所以「入口能不能起」只能靠**真子进程**回答。
 * 判据：stdio / http 两入口 loads 完以后都能完成 initialize（stdio）+ tools/list，
 * stderr 不含 `server-only`；任一环退非 0 或回不出工具清单即红。
 */
// @affected-source src/lib/core/logger.ts
// @affected-source src/server/mcp/workshop-mcp.ts
// @affected-source src/server/workshop/orchestrator.ts
// @affected-source src/server/workshop/orchestrator-activity.ts
// @affected-source src/server/workshop/production-bridge.ts
// @affected-source tools/workshop-mcp-stdio.ts
// @affected-source tools/workshop-mcp-http.ts

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { isRecord, isUnknownArray } from "../src/lib/is-record";
import { killProcessTree } from "../src/lib/process/kill-process-tree";
import { stripComments } from "./helpers/strip-comments";

const ROOT = process.cwd();
/* 用绝对路径加载 tsx，使「从非应用根 cwd 启动」的用例不会先被 loader 解析挡住。 */
const TSX_IMPORT = pathToFileURL(
  createRequire(path.join(ROOT, "package.json")).resolve("tsx"),
).href;
const TIMEOUT_MS = 30_000;
const INIT = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "entry-smoke", version: "1" },
  },
});
const INITIALIZED = JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" });
const TOOLS_LIST = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" });
/* 故意给一个不自洽的镜头：coverageFromShotId 指向不存在的镜头 → 写侧先 logger.warn，
 * 再由 orchestrator.setStoryboard 报会话不存在。两件事都在同一次 tools/call 里发生。 */
const TOOLS_CALL_WARN = JSON.stringify({
  jsonrpc: "2.0",
  id: 3,
  method: "tools/call",
  params: {
    name: "workshop_set_storyboard",
    arguments: {
      sessionId: "missing-session",
      shots: [{ id: "s1", index: 0, coverageFromShotId: "not-in-table" }],
    },
  },
});

/** 行流：已收到的行 + 订阅接口，供事件驱动的等待器用（不轮询、不在循环里 await）。 */
type LineSource = {
  lines: Array<string>;
  onLine: (handler: (line: string) => void) => () => void;
};

type Entry = {
  child: ReturnType<typeof spawn>;
  stderr: LineSource;
  stdout: LineSource;
};

const entries: Array<Entry> = [];
const tempDirs: Array<string> = [];

/** 有界等子进程真正退出：Windows 上 taskkill 是异步派发的，句柄一放才能删临时库。 */
async function waitExit(child: ReturnType<typeof spawn>): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  // sleep-ok: 等真实子进程退出是 OS 事件，不是赌条件收敛；句柄未放会锁住临时库目录
  await new Promise<void>((resolve) => {
    const done = () => {
      resolve();
    };
    const timer = setTimeout(done, 3000);
    child.once("close", () => {
      clearTimeout(timer);
      done();
    });
  });
}

afterEach(async () => {
  /* 并行回收：循环里 await 会触发 no-await-in-loop，且两条入口的进程树互不依赖。 */
  await Promise.all(
    entries.splice(0).map(async (entry) => {
      if (entry.child.pid !== undefined && entry.child.exitCode === null) {
        await killProcessTree({ pid: entry.child.pid, detached: true, force: true });
        await waitExit(entry.child);
      }
    }),
  );
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 把一条流切成行，并维护订阅者；`onLine` 返回一个退订函数。 */
function lineSource(stream: NodeJS.ReadableStream): LineSource {
  const lines: Array<string> = [];
  const handlers = new Set<(line: string) => void>();
  let pending = "";
  stream.on("data", (chunk: Buffer) => {
    pending += chunk.toString();
    let at = pending.indexOf("\n");
    while (at >= 0) {
      const line = pending.slice(0, at);
      pending = pending.slice(at + 1);
      lines.push(line);
      for (const handler of handlers) {
        handler(line);
      }
      at = pending.indexOf("\n");
    }
  });
  return {
    lines,
    onLine(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
}

/** 递归列某目录下的源码文件（用例不算 MCP 可达面）。 */
function sourceFiles(dir: string): Array<string> {
  const out: Array<string> = [];
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      out.push(...sourceFiles(full));
    } else if (/\.tsx?$/.test(item.name) && !/\.(?:test|spec)\./.test(item.name)) {
      out.push(full);
    }
  }
  return out;
}

/** 起一个真入口子进程：detached 建独立进程组，收尾统一走 killProcessTree（硬规则 3）。 */
function startEntry(
  script: string,
  extraEnv: Record<string, string>,
  withStdin: boolean,
  cwd: string = ROOT,
): Entry {
  const dir = mkdtempSync(path.join(tmpdir(), "mcp-entry-smoke-"));
  tempDirs.push(dir);
  const child = spawn(process.execPath, ["--import", TSX_IMPORT, path.join(ROOT, script)], {
    cwd,
    env: { ...process.env, ...extraEnv, DATABASE_URL: `file:${path.join(dir, "smoke.sqlite")}` },
    detached: true,
    stdio: [withStdin ? "pipe" : "ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const { stdout, stderr } = child;
  if (stdout === null || stderr === null) {
    throw new Error("入口进程缺少 stdout / stderr 管道");
  }
  const entry: Entry = {
    child,
    stdout: lineSource(stdout),
    stderr: lineSource(stderr),
  };
  entries.push(entry);
  return entry;
}

/** 等某条流上出现匹配行；超时把已收到的行带到错误里，跑 CI 时能直接看到现场。 */
async function waitLine<T>(
  source: LineSource,
  pick: (line: string) => T | null,
  label: string,
): Promise<T> {
  return await new Promise<T>((resolve, reject) => {
    let off: () => void = () => undefined;
    const timer = setTimeout(() => {
      off();
      reject(new Error(`${label} 超时（${TIMEOUT_MS}ms）；已收到：${source.lines.join(" | ")}`));
    }, TIMEOUT_MS);
    const handle = (line: string) => {
      const value = pick(line);
      if (value !== null) {
        clearTimeout(timer);
        off();
        resolve(value);
      }
    };
    off = source.onLine(handle);
    /* 监听挂上之前可能已经回包：先扫一遍缓存行，避免漏掉首帧。 */
    for (const line of source.lines) {
      handle(line);
    }
  });
}

/** stdout 一行 → JSON-RPC 帧；非协议行（SDK 告警）返回 null 交给调用方跳过。 */
function parseFrame(line: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(line);
    return isRecord(value) ? value : null;
  } catch {
    /* 留下原因：非协议行不是本用例要消费的值，返回 null 让调用方跳过（不是吞掉整个响应）。 */
    return null;
  }
}

/** 断言 tools/list 回了非空工具清单，并把 stderr 的 server-only 现场带进失败信息。 */
function expectTools(entry: Entry, payload: unknown): void {
  const body: unknown = isRecord(payload) ? payload["result"] : undefined;
  const tools: unknown = isRecord(body) ? body["tools"] : undefined;
  expect(isUnknownArray(tools)).toBe(true);
  expect(isUnknownArray(tools) ? tools.length : 0).toBeGreaterThan(0);
  expect(entry.stderr.lines.join("\n")).not.toContain("server-only");
}

describe("工坊 MCP 真实入口冒烟", () => {
  it("stdio：initialize + tools/list 都回得出，且 stderr 不含 server-only", async () => {
    const entry = startEntry("tools/workshop-mcp-stdio.ts", {}, true);
    const stdin = entry.child.stdin;
    if (stdin === null) {
      throw new Error("stdio 入口没有可写 stdin");
    }
    stdin.write(`${[INIT, INITIALIZED, TOOLS_LIST].join("\n")}\n`);

    const frame = await waitLine(
      entry.stdout,
      (line) => {
        const parsed = parseFrame(line);
        return parsed?.["id"] === 2 ? parsed : null;
      },
      "stdio tools/list 响应",
    );
    expectTools(entry, frame);
  }, 90_000);

  it("http：MCP_HTTP_PORT=0 时打印真实端口，POST tools/list 回 200", async () => {
    const entry = startEntry("tools/workshop-mcp-http.ts", { MCP_HTTP_PORT: "0" }, false);
    const port = await waitLine(
      entry.stderr,
      (line) => {
        const found = /http:\/\/127\.0\.0\.1:(?<port>\d+)\/mcp/.exec(line);
        if (found === null) {
          return null;
        }
        const value = Number(found.groups?.["port"]);
        return Number.isInteger(value) && value > 0 ? value : null;
      },
      "http 监听端口行",
    );

    const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": "2024-11-05",
      },
      body: TOOLS_LIST,
    });
    expect(response.status).toBe(200);
    expectTools(entry, await response.json());
  }, 90_000);

  it("从非应用根 cwd 启动：自动校准到应用根并念出数据根，工具面照常可用", async () => {
    const foreign = mkdtempSync(path.join(tmpdir(), "mcp-foreign-cwd-"));
    tempDirs.push(foreign);
    const entry = startEntry(
      "tools/workshop-mcp-http.ts",
      /* 与 pnpm mcp:http 一致：tsx 从入口所属检出读 tsconfig 路径别名，
       * 但子进程 cwd 故意留在外目录，以验入口自己的 cwd 校准。 */
      { MCP_HTTP_PORT: "0", TSX_TSCONFIG_PATH: path.join(ROOT, "tsconfig.json") },
      false,
      foreign,
    );
    const startup = await waitLine(
      entry.stderr,
      (line) => (line.includes("数据根=") ? line : null),
      "应用根 / 数据根读数",
    );
    expect(startup).toContain(`应用根=${ROOT}`);
    expect(startup).toContain("cwd 已校准=true");
    const expectedDataRoot = process.env["COMFY_APP_DATA_DIR"]
      ? path.resolve(process.env["COMFY_APP_DATA_DIR"])
      : path.join(ROOT, "data");
    expect(startup).toContain(`数据根=${expectedDataRoot}`);

    const port = await waitLine(
      entry.stderr,
      (line) => {
        const found = /http:\/\/127\.0\.0\.1:(?<port>\d+)\/mcp/.exec(line);
        return found === null ? null : Number(found.groups?.["port"]);
      },
      "http 监听端口行",
    );
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": "2024-11-05",
      },
      body: TOOLS_LIST,
    });
    expect(response.status).toBe(200);
    expectTools(entry, await response.json());
  }, 90_000);

  it("stdio 触发 warn 后，stdout 仍只有 JSON-RPC 帧，warn 落 stderr", async () => {
    const entry = startEntry("tools/workshop-mcp-stdio.ts", {}, true);
    const stdin = entry.child.stdin;
    if (stdin === null) {
      throw new Error("stdio 入口没有可写 stdin");
    }
    stdin.write(`${[INIT, INITIALIZED, TOOLS_LIST, TOOLS_CALL_WARN].join("\n")}\n`);

    await waitLine(
      entry.stdout,
      (line) => {
        const parsed = parseFrame(line);
        return parsed?.["id"] === 3 ? parsed : null;
      },
      "stdio tools/call 响应",
    );

    /* stdout 是协议帧通道：每一行都得是合法 JSON-RPC 对象，应用日志一行都不能混进来。 */
    expect(entry.stdout.lines.length).toBeGreaterThan(0);
    for (const line of entry.stdout.lines) {
      const frame = parseFrame(line);
      expect(frame).not.toBeNull();
      expect(isRecord(frame) && frame["jsonrpc"] === "2.0").toBe(true);
    }
    const stdoutText = entry.stdout.lines.join("\n");
    expect(stdoutText).not.toContain("字段联动提示");
    const warning = await waitLine(
      entry.stderr,
      (line) => (line.includes("字段联动提示") ? line : null),
      "stdio 字段联动提示",
    );
    expect(warning).toContain("字段联动提示");
  }, 90_000);

  it("MCP 可达面源码不得出现 console.log（stdout 是协议帧通道）", () => {
    const offenders: Array<string> = [];
    for (const dir of ["src/server/mcp", "src/server/workshop"]) {
      for (const file of sourceFiles(path.join(ROOT, dir))) {
        const src = stripComments(readFileSync(file, "utf8"));
        if (/console\.log\s*\(/.test(src)) {
          offenders.push(path.relative(ROOT, file).split(path.sep).join("/"));
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
