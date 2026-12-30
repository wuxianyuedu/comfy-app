/**
 * tests/harness/fakes.ts — 外部边界 fake 工厂（时钟 / 随机 ID / ComfyUI HTTP）。
 *
 * 测试只替外部边界：时间、标识生成与外部 HTTP 服务。业务模块之间不 mock，
 * 需要替身时通过参数注入或 adapter 传这些 fake。`createFakeComfy` 既可当
 * fetch handler 直接注入，也可 `listen()` 起一个临时 HTTP 端口。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { vi } from "vitest";

export type FakeClock = {
  /** 推进指定毫秒数并返回新的时间。 */
  advance: (ms: number) => Date;
  /** 冻结全局 Date 到当前值；返回恢复函数。 */
  install: () => () => void;
  /** 当前时间的 ISO 字符串。 */
  iso: () => string;
  /** 当前时间的 Date 副本。 */
  now: () => Date;
  /** 当前毫秒时间戳。 */
  nowMs: () => number;
  /** 设置到指定时间并返回 Date 副本。 */
  set: (value: string | number | Date) => Date;
};

function toEpochMs(value: string | number | Date): number {
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (!Number.isFinite(ms)) {
    throw new Error(`无效的 fake clock 时间值：${String(value)}`);
  }
  return ms;
}

/** 可注入的手动时钟；`install()` 会把全局 Date 冻到当前值，收尾恢复真实时钟。 */
export function createFakeClock(
  initial: string | number | Date = "2026-01-01T00:00:00.000Z",
): FakeClock {
  let current = toEpochMs(initial);
  let installed = false;
  const clock: FakeClock = {
    now: () => new Date(current),
    nowMs: () => current,
    iso: () => new Date(current).toISOString(),
    set: (value) => {
      current = toEpochMs(value);
      if (installed) {
        vi.setSystemTime(current);
      }
      return new Date(current);
    },
    advance: (ms) => clock.set(current + ms),
    install: () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      installed = true;
      vi.setSystemTime(current);
      return () => {
        installed = false;
        vi.useRealTimers();
      };
    },
  };
  return clock;
}

export type FakeIds = {
  /** 取下一个确定性 id（默认沿用工厂前缀）。 */
  next: (prefix?: string) => string;
  /** 读取当前序号（不推进）。 */
  peek: () => number;
  /** 重置序号。 */
  reset: (start?: number) => void;
};

/** 确定性 id 生成器：替换随机/时间序号的边界，让断言可重复。 */
export function createFakeIds(prefix = "id", start = 0): FakeIds {
  let seq = start;
  return {
    next: (overridePrefix = prefix) => {
      seq += 1;
      return `${overridePrefix}-${seq}`;
    },
    peek: () => seq,
    reset: (nextStart = start) => {
      seq = nextStart;
    },
  };
}

const FAKE_PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nXQAAAAASUVORK5CYII=",
  "base64",
);

export type FakeComfyPrompt = {
  body: unknown;
  id: string;
};

export type FakeComfyCompleteOptions = {
  /** 产物文件名；缺省 `fake-<promptId>.png`。 */
  filename?: string | undefined;
  /** 产物节点 id；缺省 `"9"`。 */
  nodeId?: string | undefined;
  /** 产物子目录；缺省空串。 */
  subfolder?: string | undefined;
};

export type FakeComfy = {
  /** 当前 HTTP 地址；`listen()` 之前是占位地址。 */
  baseUrl: string;
  /** 结束监听中的临时 HTTP 服务（未监听时为 no-op）。 */
  close: () => Promise<void>;
  /** 登记一条成功完成的历史（含一张输出图）。 */
  complete: (promptId: string, options?: FakeComfyCompleteOptions) => void;
  /** 登记一条失败的历史。 */
  fail: (promptId: string, message?: string) => void;
  /** 可直接注入为 fetch 替身的调用。 */
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /** 直接处理一个 Web Request（适配器 / 客户端测试注入用）。 */
  handle: (request: Request) => Promise<Response>;
  /** prompt_id → history 条目。 */
  history: Map<string, unknown>;
  /** 起一个监听在 127.0.0.1 随机端口的真实 HTTP 服务，返回 baseUrl。 */
  listen: () => Promise<string>;
  /** 已提交的 prompt 记录。 */
  prompts: Array<FakeComfyPrompt>;
};

export type FakeComfyOptions = {
  /** 提交 `/prompt` 后立刻登记成功历史（默认 false，由用例显式 complete / fail）。 */
  autoComplete?: boolean | undefined;
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function readJsonBody(request: Request): Promise<unknown> {
  try {
    const text = await request.text();
    return text.trim() === "" ? {} : JSON.parse(text);
  } catch {
    return {};
  }
}

async function readNodeBody(req: IncomingMessage): Promise<string> {
  const chunks: Array<Buffer> = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function toWebRequest(req: IncomingMessage): Promise<Request> {
  const method = req.method ?? "GET";
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      headers.set(key, value.join(", "));
    }
  }
  const init: RequestInit = { method, headers };
  if (method !== "GET" && method !== "HEAD") {
    init.body = await readNodeBody(req);
  }
  return new Request(`http://127.0.0.1${req.url ?? "/"}`, init);
}

async function sendWebResponse(res: ServerResponse, response: Response): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });
  res.end(Buffer.from(await response.arrayBuffer()));
}

/**
 * 假 ComfyUI HTTP 边界：实现测试需要的 `/system_stats`、`/prompt`、history、
 * `/api/view` 与队列/中断等端点；默认保持 prompt 在途，由用例调用
 * `complete()` / `fail()` 决定历史结果（`autoComplete: true` 可自动成功）。
 */
export function createFakeComfy(options: FakeComfyOptions = {}): FakeComfy {
  const history = new Map<string, unknown>();
  const prompts: Array<FakeComfyPrompt> = [];
  let seq = 0;
  let server: Server | undefined;
  let baseUrl = "http://127.0.0.1:0";

  const complete = (promptId: string, completeOptions: FakeComfyCompleteOptions = {}): void => {
    const filename = completeOptions.filename ?? `fake-${promptId}.png`;
    const nodeId = completeOptions.nodeId ?? "9";
    history.set(promptId, {
      status: { status_str: "success", completed: true, messages: [] },
      outputs: {
        [nodeId]: {
          images: [{ filename, subfolder: completeOptions.subfolder ?? "", type: "output" }],
        },
      },
    });
  };

  const fail = (promptId: string, message = "fake comfy execution error"): void => {
    history.set(promptId, {
      status: {
        status_str: "error",
        completed: false,
        messages: [["execution_error", { exception_message: message }]],
      },
      outputs: {},
    });
  };

  const handle = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const pathName = url.pathname;
    if (pathName === "/") {
      return new Response("<h1>FAKE COMFYUI</h1>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (pathName === "/system_stats") {
      return jsonResponse({ system: { os: "nt", ram_total: 1, ram_free: 1 }, devices: [] });
    }
    if (pathName === "/prompt" && request.method === "POST") {
      const body = await readJsonBody(request);
      seq += 1;
      const promptId = `fake-prompt-${seq}`;
      prompts.push({ id: promptId, body });
      if (options.autoComplete) {
        complete(promptId);
      }
      return jsonResponse({ prompt_id: promptId, number: seq, node_errors: {} });
    }
    if (pathName === "/history" || pathName === "/api/history") {
      return jsonResponse(Object.fromEntries(history));
    }
    const historyMatch = /^\/?(?:api\/)?history\/(?<id>[^/]+)$/.exec(pathName);
    if (historyMatch) {
      const id = decodeURIComponent(historyMatch.groups?.["id"] ?? "");
      const entry = history.get(id);
      return jsonResponse(entry === undefined ? {} : { [id]: entry });
    }
    if (pathName === "/api/view" || pathName === "/view") {
      return new Response(FAKE_PNG_BYTES, {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    }
    if (pathName === "/queue" || pathName === "/api/queue") {
      if (request.method === "POST") {
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ queue_running: [], queue_pending: [] });
    }
    if (pathName === "/object_info") {
      return jsonResponse({});
    }
    if (pathName === "/interrupt" || pathName === "/free" || pathName === "/upload/image") {
      return jsonResponse({ ok: true });
    }
    return jsonResponse({ error: `fake comfy 未实现：${request.method} ${pathName}` }, 404);
  };

  const api: FakeComfy = {
    get baseUrl() {
      return baseUrl;
    },
    close: async () => {
      if (!server) {
        return;
      }
      const closing = server;
      server = undefined;
      await new Promise<void>((resolve) => {
        closing.close(() => {
          resolve();
        });
      });
    },
    complete,
    fail,
    fetch: async (input, init) => handle(new Request(input, init)),
    handle,
    history,
    listen: async () => {
      if (server) {
        return baseUrl;
      }
      const started = createServer((req, res) => {
        void (async () => {
          try {
            const response = await handle(await toWebRequest(req));
            await sendWebResponse(res, response);
          } catch (error) {
            res.statusCode = 500;
            res.end(
              JSON.stringify({
                error: error instanceof Error ? error.message : String(error),
              }),
            );
          }
        })();
      });
      await new Promise<void>((resolve, reject) => {
        started.once("error", reject);
        started.listen(0, "127.0.0.1", () => {
          resolve();
        });
      });
      const address = started.address();
      if (address === null || typeof address === "string") {
        started.close();
        throw new Error("fake comfy 服务没有拿到监听端口");
      }
      server = started;
      baseUrl = `http://127.0.0.1:${address.port}`;
      return baseUrl;
    },
    prompts,
  };
  return api;
}
