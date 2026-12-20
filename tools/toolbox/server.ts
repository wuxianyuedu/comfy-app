/**
 * 独立工具台 · HTTP 服务（ISSUE #6219）。
 *
 * 启动：`pnpm toolbox [--port <n>] [--open]`（默认端口 0 = 由系统分配，启动后打印 URL）。
 * `--open` 只给 Windows 双击入口用：监听成功后经 `openUrlInBrowser` 拉起系统默认浏览器
 * （参数解析在 `args.ts`，双击入口是 `tools/start/toolbox.ps1`）。
 *
 * ## 它是什么
 *
 * 一个**不进主应用**的本地小页面：左边按分组列项目工具（`tools/**\/*.ps1` 与精选
 * `package.json` 脚本），右边显示文件头注释、命令与运行输出。给不熟项目的人用：
 * 不需要知道脚本名、不需要先开会话，打开一个 URL 就能按目录选。
 *
 * ## 执行面复用
 *
 * 子进程不是这里起的：一律交给应用内控制台同一个执行器
 * `createConsoleRunner()`（单槽 + 看门狗 + 输出上限 + 整树回收）。本服务只做
 * 目录 / id 校验、把事件翻成 SSE、以及 stop。
 *
 * ## 安全边界
 *
 * · 只绑 `127.0.0.1`（`LOOPBACK_HOST`），没有鉴权 —— 谁能连上谁就能跑目录里的工具；
 * · 运行请求只收**工具 id**；执行「下一步命令」只收 `{ toolId, index }`。命令行由服务端
 *   从目录 / 上次输出里取，建议命令还要过「package.json 真实脚本 / `scripts/**.mjs`」白名单，
 *   客户端不能传任意命令；
 * · 目录只含开发工具，不含应用业务端点。
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

import { LOOPBACK_HOST } from "~/lib/endpoints";
import { parseConsoleLine, type ParsedConsoleLine } from "~/lib/console/console-catalog";
import { createConsoleRunner } from "~/lib/console/console-run";
import { MAX_RUN_MS } from "~/lib/console/console-limits";
import { openUrlInBrowser } from "~/lib/shell/open-in-browser";

import { parseToolboxArgs } from "./args";
import { buildToolCatalog, findTool, readPackageScripts } from "./catalog";
import {
  collectSuggestions,
  isAllowedSuggestedCommand,
  type CommandSuggestion,
} from "./suggestions";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PUBLIC_DIR = path.join(import.meta.dirname, "public");
const TAG = "[toolbox]";

/** `parseConsoleLine` 判定可执行之后的那一支。 */
type RunnableLine = Extract<ParsedConsoleLine, { ok: true }>;

const catalog = buildToolCatalog(ROOT);
const runner = createConsoleRunner();
/** 建议命令的白名单：`package.json` 里真实存在的脚本名。 */
const allowedScripts = new Set(Object.keys(readPackageScripts(ROOT)));
/** 每个工具最近一次运行识别出的「下一步命令」；执行建议时只认这里存的下标。 */
const suggestionsByTool = new Map<string, Array<CommandSuggestion>>();

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function json(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
  });
  res.end(text);
}

/** 读一个 JSON 请求体（上限 32KB —— 请求体只有一个工具 id）。 */
async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > 32 * 1024) {
      throw new Error("请求体过大");
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) {
    return null;
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function serveStatic(res: http.ServerResponse, urlPath: string): boolean {
  const file = urlPath === "/" ? "index.html" : urlPath.slice(1);
  if (!["index.html", "app.js", "app-ui.js", "style.css"].includes(file)) {
    return false;
  }
  const abs = path.join(PUBLIC_DIR, file);
  if (!fs.existsSync(abs)) {
    return false;
  }
  const text = fs.readFileSync(abs);
  res.writeHead(200, {
    "Cache-Control": "no-store",
    "Content-Type": CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream",
    "Content-Length": text.length,
  });
  res.end(text);
  return true;
}

/** SSE 帧的唯一出口（与 `/api/console/run` 同形：`data: <json>\n\n`）。 */
function sse(res: http.ServerResponse, payload: unknown): void {
  try {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  } catch {
    /* 客户端已断开：由 res 'close' 那一支回收命令。 */
  }
}

async function handleRun(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  let body: unknown;
  try {
    body = await readJson(req);
  } catch (error) {
    json(res, 400, { error: error instanceof Error ? error.message : "请求体不是合法 JSON" });
    return;
  }
  const id =
    typeof body === "object" && body !== null && "id" in body && typeof body.id === "string"
      ? body.id
      : "";
  const tool = findTool(catalog, id);
  if (!tool) {
    json(res, 404, { error: `没有这个工具：${id || "（空）"}` });
    return;
  }
  if (tool.platform === "win32" && process.platform !== "win32") {
    json(res, 400, { error: `「${tool.label}」是 Windows 入口；本机是 ${process.platform}` });
    return;
  }
  if (tool.command === "") {
    json(res, 400, { error: `「${tool.label}」在当前平台没有可执行入口` });
    return;
  }
  const parsed = parseConsoleLine(tool.command);
  if (!parsed.ok) {
    json(res, 500, { error: `目录里的命令无法解析：${parsed.reason}` });
    return;
  }
  if (rejectIfBusy(res)) {
    return;
  }
  await streamRun(res, tool, parsed, randomUUID());
}

/** 单槽忙碌时回 409（两个运行入口共用）。 */
function rejectIfBusy(res: http.ServerResponse): boolean {
  const running = runner.busy();
  if (!running) {
    return false;
  }
  const elapsed = Math.max(0, Math.round((Date.now() - running.startedAt) / 1000));
  json(res, 409, { error: `已有一条命令在运行：${running.command}（已跑 ${elapsed}s）` });
  return true;
}

/** `/api/run` 与 `/api/run-suggestion` 共用的执行 + SSE 出口。 */
async function streamRun(
  res: http.ServerResponse,
  tool: { id: string; label: string },
  parsed: RunnableLine,
  runId: string,
): Promise<void> {
  res.writeHead(200, {
    "Cache-Control": "no-store",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream; charset=utf-8",
    "X-Accel-Buffering": "no",
  });
  let finished = false;
  res.on("close", () => {
    if (!finished) {
      void runner.cancel();
      console.warn(`${TAG} 客户端断开，已回收在跑的命令（runId=${runId}）`);
    }
  });
  let output = "";
  try {
    const result = await runner.run(
      {
        args: parsed.args,
        command: parsed.display,
        cwd: ROOT,
        file: parsed.file,
        runId,
        timeoutMs: MAX_RUN_MS,
      },
      (event) => {
        if (event.type === "out" && typeof event.text === "string") {
          output += event.text;
        }
        sse(res, event);
      },
    );
    finished = true;
    const items = collectSuggestions(output, { root: ROOT, scripts: allowedScripts });
    suggestionsByTool.set(tool.id, items);
    sse(res, { id: tool.id, items, type: "suggestions" });
    console.log(
      `${TAG} ${tool.label} 完成 exit=${result.exitCode ?? "null"} killed=${result.killed} 用时=${result.durationMs}ms · 建议 ${String(items.length)} 条`,
    );
  } catch (error) {
    finished = true;
    const message = error instanceof Error ? error.message : String(error);
    sse(res, { message, type: "error" });
    console.error(`${TAG} ${tool.label} 运行异常：${message}`);
  } finally {
    try {
      res.end();
    } catch {
      /* 已经关了 */
    }
  }
}

/** 执行「下一步命令」：只收 `{ toolId, index }`，命令由服务端从上次输出里取并再校验。 */
async function handleRunSuggestion(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  let body: unknown;
  try {
    body = await readJson(req);
  } catch (error) {
    json(res, 400, { error: error instanceof Error ? error.message : "请求体不是合法 JSON" });
    return;
  }
  const toolId =
    typeof body === "object" && body !== null && "toolId" in body && typeof body.toolId === "string"
      ? body.toolId
      : "";
  const index =
    typeof body === "object" && body !== null && "index" in body && typeof body.index === "number"
      ? body.index
      : -1;
  const tool = findTool(catalog, toolId);
  if (!tool) {
    json(res, 404, { error: `没有这个工具：${toolId || "（空）"}` });
    return;
  }
  if (tool.platform === "win32" && process.platform !== "win32") {
    json(res, 400, { error: `「${tool.label}」是 Windows 入口；本机是 ${process.platform}` });
    return;
  }
  const items = suggestionsByTool.get(tool.id) ?? [];
  const item = Number.isInteger(index) && index >= 0 ? items[index] : undefined;
  if (!item) {
    json(res, 404, { error: "没有这条建议命令：先运行一次这个工具" });
    return;
  }
  /* 双保险：存的时候已过滤过一次，执行前再按同一份白名单核一遍。 */
  if (!isAllowedSuggestedCommand(item.command, { root: ROOT, scripts: allowedScripts })) {
    json(res, 400, { error: "这条建议命令不在允许的形态里" });
    return;
  }
  const parsed = parseConsoleLine(item.command);
  if (!parsed.ok) {
    json(res, 500, { error: `建议命令无法解析：${parsed.reason}` });
    return;
  }
  if (rejectIfBusy(res)) {
    return;
  }
  await streamRun(res, tool, parsed, randomUUID());
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", `http://${LOOPBACK_HOST}`);
  if (req.method === "GET") {
    if (url.pathname === "/api/tools") {
      json(res, 200, catalog);
      return;
    }
    if (url.pathname === "/api/health") {
      json(res, 200, { ok: true, running: runner.busy() });
      return;
    }
    if (serveStatic(res, url.pathname)) {
      return;
    }
    json(res, 404, { error: "Not found" });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/stop") {
    const stopped = await runner.cancel();
    json(res, 200, { stopped });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/run") {
    await handleRun(req, res);
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/run-suggestion") {
    await handleRunSuggestion(req, res);
    return;
  }
  json(res, 405, { error: "Method not allowed" });
}

const server = http.createServer((req, res) => {
  void handle(req, res).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`${TAG} 请求处理失败：${message}`);
    if (res.headersSent) {
      try {
        res.end();
      } catch {
        /* 已经关了 */
      }
    } else {
      json(res, 500, { error: message });
    }
  });
});

const options = parseToolboxArgs(process.argv.slice(2));
server.listen(options.port, LOOPBACK_HOST, () => {
  const address = server.address();
  const actual = typeof address === "object" && address !== null ? address.port : options.port;
  const url = `http://${LOOPBACK_HOST}:${String(actual)}/`;
  console.log(`${TAG} 工具台已启动：${url}`);
  console.log(`${TAG} 目录：${String(catalog.groups.length)} 组 · 平台 ${process.platform}`);
  console.log(`${TAG} 只绑回环；Ctrl+C 结束（会先回收在跑的命令）`);
  if (options.open) {
    void openUrlInBrowser(url).then(({ detail, ok }) => {
      console.log(`${TAG} ${ok ? "已请求系统默认浏览器打开" : `自动打开浏览器失败：${detail}`}`);
    });
  }
});

/** 退出时回收整棵树（与 console 路由的断开语义一致）。 */
async function shutdown(): Promise<void> {
  console.log(`${TAG} 正在退出（回收在跑的命令）…`);
  await runner.cancel();
  server.close(() => {
    /* 台账禁用（`no-process-exit`，ISSUE #6444）：工具台是**常驻服务**，`close` 回调
     * 之后仍可能挂着 keep-alive 连接 / 在跑的子命令；`process.exitCode = 0` 只是等事件
     * 循环排空，而这里等的正是「排不空」的那一天（那才是下面那个 3s 兜底的理由）。 */
    // oxlint-disable-next-line unicorn/no-process-exit -- 常驻服务关闭后必须当场退（见上）
    process.exit(0);
  });
  setTimeout(() => {
    /* 同上：`close` 卡住（挂着请求）时靠这一跳强制退出。 */
    // oxlint-disable-next-line unicorn/no-process-exit -- close 卡住时的兜底（见上）
    process.exit(0);
  }, 3000).unref();
}

process.on("SIGINT", () => {
  void shutdown();
});
process.on("SIGTERM", () => {
  void shutdown();
});
