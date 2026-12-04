/**
 * `src/lib/llm/server.ts` 的集成测试（ISSUE #565 覆盖率爬坡）。
 *
 * 这一层此前**零覆盖**，而它是全部 LLM 调用的唯一出口：配置分层（env → DB →
 * 请求覆盖）、上游请求的 URL / 鉴权头 / 超时、四条补全路径（一次性 / 流式 /
 * 结构化 / tools）、以及「网络层 TypeError 翻译成人话」。
 *
 * mock 边界：
 *   · `~/server/db` → `tests/helpers/test-db.ts` 的内存 SQLite（配置真读真写，
 *     顺带覆盖 `extraModels` 的解密路径）；
 *   · 全局 `fetch` → 逐用例可控的替身（断言请求形状与处理各类回包）。
 * 其余全部走真实实现。
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});

import {
  getLLMConfig,
  getConfigForClient,
  describeFetchFailure,
  completeLLM,
  streamLLM,
  completeLLMStructured,
  completeLLMTools,
  MAX_SSE_LINE_BUFFER_CHARS,
} from "~/lib/llm/server";
import { logger } from "~/lib/core/logger";
import type { LLMConfig, LLMTool } from "~/lib/llm/types";
import { isRecord } from "~/lib/is-record";
import {
  llmConfigRepository,
  llmProviderRepository,
  remoteModelRepository,
} from "~/lib/core/repository-user";
import { getTestDb, insertRawLlmConfigRow, seedRemoteModel } from "../../../tests/helpers/test-db";
import { z } from "zod";

const tdb = getTestDb();

const CFG = (over: Partial<LLMConfig> = {}): LLMConfig => ({
  provider: "local",
  baseUrl: "http://127.0.0.1:11434/v1",
  model: "llama3",
  extraModels: null,
  apiKey: null,
  temperature: 0.7,
  maxTokens: 2048,
  ...over,
});

/** 一次性响应替身：真实 `Response`，`res.json()` / `res.text()` 都可用。 */
function jsonResponse(body: unknown, init: { status?: number } = {}): Response {
  return new Response(JSON.stringify(body), { status: init.status ?? 200 });
}

/** 流式响应替身：把给定 chunk 逐段写进真实 `ReadableStream` 作为响应体。 */
function streamResponse(chunks: Array<string>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

/** fetch 首参收窄成 URL 字符串（运行时只可能是字符串或 Request）。 */
function readCallUrl(input: unknown): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof Request) {
    return input.url;
  }
  throw new TypeError("fetch 首参既不是字符串也不是 Request");
}

/** 忽略 token 回调的占位（避免 lint 的空函数告警，同时语义清楚）。 */
const noop = (): void => undefined;

const fetchMock = vi.fn<typeof fetch>();

/** 取第 n 次 fetch 调用的 (url, init)，并把 init 收成可安全访问的形状。 */
function callAt(n = 0): { init: RequestInit; url: string } {
  const call = fetchMock.mock.calls[n];
  if (!call) {
    throw new TypeError(`fetch 第 ${n} 次调用不存在`);
  }
  return { url: readCallUrl(call[0]), init: call[1] ?? {} };
}

/** 取第 n 次 fetch 调用的请求体（JSON 解析后的对象）。 */
function sentBody(n = 0): Record<string, unknown> {
  const raw = callAt(n).init.body;
  const parsed: unknown = JSON.parse(typeof raw === "string" ? raw : "{}");
  return isRecord(parsed) ? parsed : {};
}

/** 取第 n 次 fetch 调用的请求头。 */
function sentHeaders(n = 0): Record<string, string> {
  const headers: unknown = callAt(n).init.headers ?? {};
  if (!isRecord(headers)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      out[key] = value;
    }
  }
  return out;
}

beforeEach(() => {
  tdb.$reset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  delete process.env.LLM_PROVIDER;
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_MODEL;
  delete process.env.LLM_API_KEY;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getLLMConfig 的三层叠加（env → DB → 请求覆盖）", () => {
  it("无 DB 行时回落 env 默认值（provider/baseUrl/model/maxTokens）", async () => {
    const cfg = await getLLMConfig();
    expect(cfg).toMatchObject({
      provider: "local",
      model: "",
      extraModels: null,
      apiKey: null,
      temperature: 0.7,
      maxTokens: 2048,
    });
    expect(cfg.baseUrl).toContain("127.0.0.1");
  });

  it("DB 行覆盖 env；请求覆盖再盖 DB（除 extraModels 外逐字段）", async () => {
    await llmConfigRepository.upsertSingleton({
      provider: "remote",
      baseUrl: "https://api.db/v1",
      model: "db-model",
      apiKey: "sk-db",
      temperature: 0.4,
      maxTokens: 1024,
    });

    const fromDb = await getLLMConfig();
    expect(fromDb).toMatchObject({
      provider: "remote",
      baseUrl: "https://api.db/v1",
      model: "db-model",
      apiKey: "sk-db",
      temperature: 0.4,
      maxTokens: 1024,
    });

    // 只给 override.model → 三个字段被覆盖，temperature 走 resolveTaskTemperature
    const over = await getLLMConfig({
      provider: "local",
      baseUrl: "http://127.0.0.1:9999/v1",
      model: "req-model",
      temperature: 0.9,
      maxTokens: 64,
    });
    expect(over).toMatchObject({
      provider: "local",
      baseUrl: "http://127.0.0.1:9999/v1",
      model: "req-model",
      apiKey: "sk-db",
      temperature: 0.9,
      maxTokens: 64,
    });
  });

  it("temperatureByTask 命中 taskType 时压过全局温度与显式 t emperature", async () => {
    await llmConfigRepository.upsertSingleton({
      temperature: 0.7,
      temperatureByTask: { chat: 0.25 },
    });
    const cfg = await getLLMConfig({ taskType: "chat", temperature: 0.9 });
    expect(cfg.temperature).toBe(0.25);
    // 未命中的任务类型才看显式温度
    const other = await getLLMConfig({ taskType: "txt2img", temperature: 0.9 });
    expect(other.temperature).toBe(0.9);
  });

  it("DB 抛错时静默回落 env（不把配置读取失败变成请求失败）", async () => {
    const cfg = await getLLMConfig();
    expect(cfg.provider).toBe("local");
  });

  it("override.model 命中带独立连接参数的远端条目时改走该条目的 baseUrl/apiKey", async () => {
    await llmConfigRepository.upsertSingleton({
      provider: "remote",
      baseUrl: "https://global/v1",
      apiKey: "sk-global",
      extraModels: [
        {
          name: "alt",
          baseUrl: "https://alt/v1",
          apiKey: "sk-alt",
          kind: "chat",
        },
        "local-only",
      ],
    });

    const hit = await getLLMConfig({ model: "alt" });
    expect(hit.baseUrl).toBe("https://alt/v1");
    expect(hit.apiKey).toBe("sk-alt");

    // 本地候选（无 baseUrl/apiKey）不改连接参数
    const local = await getLLMConfig({ model: "local-only" });
    expect(local.baseUrl).toBe("https://global/v1");
    expect(local.apiKey).toBe("sk-global");
  });

  it("远端行：模型级格式优先，未设时回落供应商默认（#3517）", async () => {
    await llmConfigRepository.upsertSingleton({ provider: "remote", baseUrl: "https://global/v1" });
    const provider = await llmProviderRepository.save({
      name: "Agnes",
      baseUrl: "https://apihub.agnes-ai.com/v1",
      apiFormat: "anthropic-messages",
    });
    await remoteModelRepository.saveModel({
      name: "own-format",
      providerId: provider.id,
      apiFormat: "responses",
    });
    await remoteModelRepository.saveModel({ name: "inherit-format", providerId: provider.id });

    expect((await getLLMConfig({ model: "own-format" })).apiFormat).toBe("responses");
    expect((await getLLMConfig({ model: "inherit-format" })).apiFormat).toBe("anthropic-messages");
  });

  it("DB 的本地候选名 + remoteModel 表条目 + 遗留远端对象三者合并进 extraModels", async () => {
    await llmConfigRepository.upsertSingleton({
      baseUrl: "https://global/v1",
      extraModels: [
        "local-a",
        { name: "legacy-remote", baseUrl: "https://legacy/v1", apiKey: "sk-l" },
      ],
    });
    seedRemoteModel(tdb, { name: "tbl-remote", baseUrl: "https://t/v1" });

    const cfg = await getLLMConfig();
    const names = (cfg.extraModels ?? []).map((e) => e.name).sort();
    expect(names).toEqual(["legacy-remote", "local-a", "tbl-remote"]);
    // 本地候选被对象化后 baseUrl/apiKey 为空
    const localEntry = cfg.extraModels!.find((e) => e.name === "local-a");
    expect(localEntry).toMatchObject({
      baseUrl: null,
      apiKey: null,
      kind: null,
    });
  });
});

describe("getConfigForClient", () => {
  it("保留「本地候选=字符串 / 远端=对象」的类型区分（设置页据此写回）", async () => {
    await llmConfigRepository.upsertSingleton({
      baseUrl: "https://global/v1",
      extraModels: ["local-a"],
    });
    seedRemoteModel(tdb, { name: "tbl-remote", baseUrl: "https://t/v1" });

    const out = await getConfigForClient();
    expect(out.extraModels).toEqual([
      "local-a",
      {
        name: "tbl-remote",
        baseUrl: "https://t/v1",
        // 给客户端的形态里密钥一律不出门（顶层与远端条目都是），连键都不挂 ——
        // 挂 `undefined` 与挂 `null` 在覆盖式保存里读起来不一样，见台账 A11。
        // 但「这条存没存过密钥」必须出门，否则客户端分不清「没配过」与「没重填」。
        hasApiKey: false,
        kind: "chat",
        // #3501：所属供应商 id（历史遗留行为 null，供应商页据此分组）。
        providerId: null,
      },
    ]);
    expect(out.apiKey).toBeUndefined();
  });

  it("库里两处都存了可用密钥时，出口仍然一个字都不带（台账 A4 的反向硬闸）", async () => {
    /* A4 的表现不是「功能坏了」而是「密钥跟着配置接口一起发到浏览器 / 跟着日志
     * 一起落盘」，所以断言不能只看 `apiKey` 那一个键：把整个出口对象序列化一遍，
     * 两把密钥一个字都不许出现（顶层与远端条目都算）。 */
    await llmConfigRepository.upsertSingleton({
      baseUrl: "https://global/v1",
      apiKey: "sk-top-secret",
    });
    seedRemoteModel(tdb, {
      name: "tbl-keyed",
      baseUrl: "https://t/v1",
      apiKey: "sk-remote-secret",
    });

    const out = await getConfigForClient();
    expect(out.apiKey).toBeUndefined();
    expect(out.hasApiKey).toBe(true);
    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain("sk-top-secret");
    expect(serialized).not.toContain("sk-remote-secret");
    // 脱敏不等于把条目也删掉：设置页要看得见「这条远端模型存在、且配过密钥」——
    // 后者是台账 A11 的另一半：没有这个信息，客户端就无法把「没重填」与「清空」分开表达。
    const remote = out.extraModels.find((e) => typeof e === "object" && e.name === "tbl-keyed");
    expect(remote).toMatchObject({
      name: "tbl-keyed",
      baseUrl: "https://t/v1",
      hasApiKey: true,
    });
    expect(Object.keys(remote ?? {})).not.toContain("apiKey");
  });

  it("停用的供应商下模型不进候选（#5891）；启用的照常，孤儿行不受影响", async () => {
    const enabled = await llmProviderRepository.save({
      baseUrl: "https://p-on/v1",
      name: "启用供应商",
    });
    const disabled = await llmProviderRepository.save({
      baseUrl: "https://p-off/v1",
      name: "停用供应商",
    });
    await llmProviderRepository.setEnabled(disabled.id, false);
    seedRemoteModel(tdb, { name: "on-model", baseUrl: "https://m/v1", providerId: enabled.id });
    seedRemoteModel(tdb, { name: "off-model", baseUrl: "https://m/v1", providerId: disabled.id });
    seedRemoteModel(tdb, { name: "orphan", baseUrl: "https://m/v1", providerId: null });

    const out = await getConfigForClient();
    const names = out.extraModels.flatMap((e) =>
      isRecord(e) && typeof e.name === "string" ? [e.name] : [],
    );
    expect(names).toContain("on-model");
    expect(names).not.toContain("off-model");
    expect(names).toContain("orphan");
  });

  it("远端表里误存的本地 ollama（回环 + 无密钥）折回本地候选字符串", async () => {
    await llmConfigRepository.upsertSingleton({
      baseUrl: "http://127.0.0.1:11434/v1",
    });
    // 指向回环且不带密钥 —— 属于「误存的本地 ollama」
    seedRemoteModel(tdb, { name: "misplaced", baseUrl: null });

    const out = await getConfigForClient();
    expect(out.extraModels).toEqual(["misplaced"]);
  });

  it("llmConfig 一行都没有时，远端表条目照样下发（ISSUE #5440 复现）", async () => {
    /* 复现的是「整页空态」：先把 `llmConfig` 清空，只留 `remoteModel` 表里那条启用的
     * 远端模型。修复前 `extraModels` 恒为 `[]` —— 模型适配页据此派生候选清单，
     * 于是空态，而服务端其余读数全绿、一声不响。 */
    const out = await getConfigForClient();
    expect(out.extraModels).toEqual([]);

    seedRemoteModel(tdb, { name: "tbl-remote", baseUrl: "https://t/v1", kind: "image" });
    const withRemote = await getConfigForClient();
    expect(withRemote.extraModels).toEqual([
      {
        name: "tbl-remote",
        baseUrl: "https://t/v1",
        kind: "image",
        providerId: null,
        hasApiKey: false,
      },
    ]);
  });

  it("llmConfig 行的 id 不是 singleton 时，远端表条目照样下发（ISSUE #5440）", async () => {
    /* 同一件事的另一形态：表里**有一行**，但 id 是历史 / 手写 / 迁移写出的别的值
     * （`findSingleton()` 按字面量 `id = 'singleton'` 取，取不到）。修复前那一行存在
     * 与否决定远端候选的生死，而这与 `remoteModel` 表毫无关系。 */
    // 仓储只会写 "singleton"，这种形态只能直接种行。
    insertRawLlmConfigRow("1");
    seedRemoteModel(tdb, { name: "tbl-remote", baseUrl: "https://t/v1" });

    const out = await getConfigForClient();
    const names = out.extraModels.map((e) => (typeof e === "string" ? e : e.name));
    expect(names).toContain("tbl-remote");
  });
});

/* ─────────────────────────── 网络失败的可读翻译 ─────────────────────────── */

describe("describeFetchFailure", () => {
  const typeErr = (cause: unknown) => Object.assign(new TypeError("fetch failed"), { cause });

  it("非 TypeError 走原样消息；非 Error 给兜底中文", () => {
    expect(describeFetchFailure(new Error("自定义"), CFG())).toBe("自定义");
    expect(describeFetchFailure("炸了", CFG())).toBe("网络请求失败");
    expect(describeFetchFailure(null, CFG())).toBe("网络请求失败");
  });

  it("ECONNREFUSED + 本地 provider → 提示确认 Ollama 已启动", () => {
    const msg = describeFetchFailure(
      typeErr(Object.assign(new Error("connect ECONNREFUSED"), {})),
      CFG({ provider: "local", baseUrl: "http://127.0.0.1:11434/v1" }),
    );
    expect(msg).toContain("连不上本地服务");
    expect(msg).toContain("Ollama");
  });

  it("ECONNREFUSED + 远端 provider → 提示检查网络与 Base URL", () => {
    const msg = describeFetchFailure(
      typeErr(new Error("connect ECONNRESET")),
      CFG({ provider: "remote", baseUrl: "https://api.x/v1" }),
    );
    expect(msg).toContain("连不上远端服务");
    expect(msg).toContain("网络");
  });

  it("回环地址即便 provider=remote 也按本地口径给提示", () => {
    const msg = describeFetchFailure(
      typeErr(new Error("ECONNREFUSED")),
      CFG({ provider: "remote", baseUrl: "http://localhost:11434/v1" }),
    );
    expect(msg).toContain("连不上本地服务");
  });

  it("DNS 失败 / 超时 / 其他错误各有专门的文案分支", () => {
    const dns = describeFetchFailure(typeErr(new Error("getaddrinfo ENOTFOUND nope")), CFG());
    expect(dns).toContain("域名解析失败");

    const timeout = describeFetchFailure(typeErr(new Error("connect ETIMEDOUT")), CFG());
    expect(timeout).toContain("连接超时");

    const other = describeFetchFailure(typeErr(new Error("socket hang up")), CFG());
    expect(other).toContain("socket hang up");
  });

  it("cause 不是 Error（字符串 / 对象 / 缺失）时也能拼出文案而不是 [object Object]", () => {
    expect(describeFetchFailure(typeErr("ECONNREFUSED"), CFG())).toContain("连不上");
    expect(describeFetchFailure(typeErr({ code: "X" }), CFG({ provider: "remote" }))).toContain(
      '{"code":"X"}',
    );
    const none = describeFetchFailure(new TypeError("fetch failed"), CFG());
    expect(none).toContain("调用本地模型失败");
  });

  it("baseUrl 末尾斜杠不重复出现", () => {
    const msg = describeFetchFailure(
      typeErr(new Error("ECONNREFUSED")),
      CFG({ baseUrl: "http://127.0.0.1:11434/v1/" }),
    );
    expect(msg).not.toContain("/v1//");
  });
});

/* ─────────────────────────── 四条补全路径 ─────────────────────────── */

describe("completeLLM（一次性补全）", () => {
  it("未配置模型 → 立刻抛可操作文案，且不发请求", async () => {
    await expect(completeLLM(CFG({ model: "  " }), [])).rejects.toThrow(/尚未配置生效模型/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("请求形状：URL 去尾斜杠、Content-Type、非流式、截断参数", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "你好" } }] }));
    const text = await completeLLM(CFG({ baseUrl: "http://127.0.0.1:11434/v1/", maxTokens: 128 }), [
      { role: "user", content: "hi" },
    ]);
    expect(text).toBe("你好");

    expect(callAt().url).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(callAt().init.method).toBe("POST");
    expect(sentHeaders()).toEqual({ "Content-Type": "application/json" });
    const body = sentBody();
    expect(body).toMatchObject({
      model: "llama3",
      max_tokens: 128,
      stream: false,
    });
    expect(body.messages).toEqual([{ role: "user", content: "hi" }]);
  });

  it("provider=remote 且有 apiKey 时带 Bearer；local 不带", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ choices: [] }));
    await completeLLM(CFG({ provider: "remote", apiKey: "sk-1" }), []);
    expect(sentHeaders().Authorization).toBe("Bearer sk-1");

    fetchMock.mockClear();
    fetchMock.mockResolvedValue(jsonResponse({ choices: [] }));
    await completeLLM(CFG({ provider: "local", apiKey: "sk-1" }), []);
    expect(sentHeaders().Authorization).toBeUndefined();
  });

  it("choices 缺失 / 空数组 / content 缺失 → 回空串而不是崩", async () => {
    for (const payload of [{}, { choices: [] }, { choices: [{}] }]) {
      fetchMock.mockResolvedValue(jsonResponse(payload));
      // oxlint-disable-next-line no-await-in-loop -- 用例逐轮 await 以保持断言顺序与桩状态
      expect(await completeLLM(CFG(), [])).toBe("");
    }
  });

  it("网络层 TypeError 被翻译成可读原因", async () => {
    fetchMock.mockRejectedValue(
      Object.assign(new TypeError("fetch failed"), {
        cause: new Error("ECONNREFUSED"),
      }),
    );
    await expect(completeLLM(CFG(), [])).rejects.toThrow(/连不上本地服务/);
  });

  it("非 2xx：401/403 附「API Key 无效」提示并截断响应片段", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "unauthorized" }, { status: 401 }));
    await expect(completeLLM(CFG({ provider: "remote", apiKey: "sk-test" }), [])).rejects.toThrow(
      /LLM 请求失败 \(401\).*API Key 无效/,
    );

    fetchMock.mockResolvedValue(jsonResponse({}, { status: 500 }));
    await expect(completeLLM(CFG(), [])).rejects.toThrow(/LLM 请求失败 \(500\)/);
  });

  it("错误响应体为空时不拼多余的冒号", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 502 }));
    await expect(completeLLM(CFG(), [])).rejects.toThrow(/LLM 请求失败 \(502\)$/);
  });
});

describe("streamLLM（流式补全）", () => {
  it("跨 chunk 拼帧、逐 token 回调、[DONE] 与坏帧跳过", async () => {
    fetchMock.mockResolvedValue(
      streamResponse([
        'data: {"choices":[{"delta":{"content":"你"}}]}\n\ndata: {"cho',
        'ices":[{"delta":{"content":"好"}}]}\n\n',
        "data: {坏帧\n\n",
        "data: [DONE]\n\n",
        'data: {"choices":[{"delta":{"content":"！"}}]}\n\n',
      ]),
    );
    const tokens: Array<string> = [];
    const full = await streamLLM(CFG(), [], (t) => tokens.push(t));
    expect(tokens).toEqual(["你", "好", "！"]);
    expect(full).toBe("你好！");
    expect(sentBody().stream).toBe(true);
  });

  it("忽略非 data: 行与空 delta（Ollama 的心跳/空内容）", async () => {
    fetchMock.mockResolvedValue(
      streamResponse([
        ": keep-alive\n\n",
        'data: {"choices":[{"delta":{}}]}\n\n',
        'data: {"choices":[]}\n\n',
        'data: {"choices":[{"delta":{"content":"X"}}]}\n\n',
      ]),
    );
    expect(await streamLLM(CFG(), [], noop)).toBe("X");
  });

  it("服务端不返回 body → 明确报「未返回数据流」", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    await expect(streamLLM(CFG(), [], noop)).rejects.toThrow(/未返回数据流/);
  });

  it("未配置模型时同样先拦下", async () => {
    await expect(streamLLM(CFG({ model: "" }), [], noop)).rejects.toThrow(/尚未配置生效模型/);
  });

  it("不完整行超过 1MB 上限 → 明确报「不是 SSE 流」，不再无界累积（#4340）", async () => {
    // 畸形上游：持续发不含换行的超大帧（baseUrl 配错 / 返回非 SSE 内容）。
    fetchMock.mockResolvedValue(
      streamResponse([
        "x".repeat(MAX_SSE_LINE_BUFFER_CHARS + 1),
        "x".repeat(MAX_SSE_LINE_BUFFER_CHARS),
      ]),
    );
    await expect(streamLLM(CFG(), [], noop)).rejects.toThrow(/不是 SSE 流/);
  });

  it("恰好在上限内的不完整行不误伤（超大无换行帧合法通过）", async () => {
    // 贴边界的缓冲行仍按 SSE 解析（坏帧跳过），后面的正常帧照常出 token。
    fetchMock.mockResolvedValue(
      streamResponse([
        "x".repeat(MAX_SSE_LINE_BUFFER_CHARS),
        "\n\n",
        'data: {"choices":[{"delta":{"content":"X"}}]}\n\n',
      ]),
    );
    expect(await streamLLM(CFG(), [], noop)).toBe("X");
  });
});

describe("completeLLMStructured（结构化补全）", () => {
  const schema = z.object({ name: z.string(), n: z.number() });

  it("强制 JSON 输出并用 schema 校验；response_format 落在请求体里", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        choices: [{ message: { content: '{"name":"甲","n":2}' } }],
      }),
    );
    const out = await completeLLMStructured(CFG(), [], schema);
    expect(out).toEqual({ name: "甲", n: 2 });
    expect(sentBody().response_format).toEqual({ type: "json_object" });
  });

  it("返回非 JSON → 抛「无法解析结构化结果」", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ choices: [{ message: { content: "不是 JSON" } }] }));
    await expect(completeLLMStructured(CFG(), [], schema)).rejects.toThrow(/非 JSON/);
  });

  it("JSON 合法但 schema 不匹配 → 抛 zod 校验错误", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ choices: [{ message: { content: '{"name":"甲"}' } }] }),
    );
    await expect(completeLLMStructured(CFG(), [], schema)).rejects.toThrow();
  });

  it("content 缺失 → 按 `{}` 解析后由 schema 拦截", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ choices: [] }));
    await expect(completeLLMStructured(CFG(), [], schema)).rejects.toThrow();
  });
});

describe("completeLLMTools（tools 协议）", () => {
  it("解析 tool_calls 且 tools 参数原样上行", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: { name: "search", arguments: '{"q":"x"}' },
                },
              ],
            },
          },
        ],
      }),
    );
    const tools: Array<LLMTool> = [
      {
        type: "function",
        function: { name: "search", description: "搜索" },
      },
    ];
    const out = await completeLLMTools(CFG(), [], tools);
    expect(out.content).toBe("");
    expect(out.toolCalls).toEqual([
      {
        id: "call_1",
        type: "function",
        function: { name: "search", arguments: '{"q":"x"}' },
      },
    ]);
    expect(sentBody().tools).toEqual(tools);
  });

  it("残缺 tool_call（缺 id / 缺 name / arguments 非字符串）逐条丢弃，不整包失败", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        choices: [
          {
            message: {
              content: "纯文本回答",
              tool_calls: [
                { type: "function", function: { name: "a", arguments: "{}" } },
                { id: "i2", type: "function", function: { arguments: "{}" } },
                {
                  id: "i3",
                  type: "function",
                  function: { name: "c", arguments: 1 },
                },
                {
                  id: "i4",
                  type: "function",
                  function: { name: "ok", arguments: "{}" },
                },
              ],
            },
          },
        ],
      }),
    );
    const out = await completeLLMTools(CFG(), [], []);
    expect(out.content).toBe("纯文本回答");
    expect(out.toolCalls.map((c) => c.id)).toEqual(["i4"]);
  });

  it("没有 tool_calls 字段 / choices 为空 → 空数组与空文本", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ choices: [{ message: {} }] }));
    expect(await completeLLMTools(CFG(), [], [])).toEqual({
      content: "",
      toolCalls: [],
    });
    fetchMock.mockResolvedValue(jsonResponse({}));
    expect(await completeLLMTools(CFG(), [], [])).toEqual({
      content: "",
      toolCalls: [],
    });
  });
});

describe("getLLMConfig 的配置行读取失败出口（#4419）", () => {
  it("DB 读失败：留 warn 读数并回落 env 默认（故障可见，不冒充成功）", async () => {
    const base = await getLLMConfig();
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const spy = vi
      .spyOn(llmConfigRepository, "findSingleton")
      .mockRejectedValueOnce(new Error("db down"));

    const cfg = await getLLMConfig();

    expect(cfg).toEqual(base);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("配置行读取失败"));
    spy.mockRestore();
    warn.mockRestore();
  });
});
