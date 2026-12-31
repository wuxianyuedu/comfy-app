import { describe, expect, it, vi } from "vitest";

const { safeFetchMock } = vi.hoisted(() => ({
  safeFetchMock:
    vi.fn<(url: string, init: { body?: string; signal?: AbortSignal }) => Promise<Response>>(),
}));

vi.mock("~/lib/network/outbound-url-core", () => ({ safeFetch: safeFetchMock }));
vi.mock("~/server/workshop/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory74(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory04(),
);

import { isRecord } from "~/lib/is-record";
import { completeWorkshopLLM, completeWorkshopLLMWithUsage } from "./llm";

const cfg = {
  apiKey: null,
  baseUrl: "http://127.0.0.1:11434/v1",
  maxTokens: 128,
  model: "qwen3-8b",
  temperature: 0.7,
};

describe("completeWorkshopLLM 取消传播", () => {
  it("外部取消会中止真实上游 fetch", async () => {
    const controller = new AbortController();
    safeFetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => {
              reject(new Error("upstream aborted"));
            },
            { once: true },
          );
        }),
    );

    const pending = completeWorkshopLLM(
      cfg,
      [{ role: "user", content: "ping" }],
      controller.signal,
    );
    const upstreamSignal = safeFetchMock.mock.calls[0]?.[1].signal;
    expect(upstreamSignal?.aborted).toBe(false);
    controller.abort();
    expect(upstreamSignal?.aborted).toBe(true);
    await expect(pending).rejects.toThrow("LLM 请求失败");
  });

  it("配置不可用给出三类可行动文案（ISSUE #5145）", async () => {
    await expect(
      completeWorkshopLLM({ ...cfg, model: "" }, [{ role: "user", content: "ping" }]),
    ).rejects.toThrow("尚未配置生效模型");
    expect(safeFetchMock).not.toHaveBeenCalled();

    safeFetchMock.mockResolvedValue(new Response("unauthorized", { status: 403 }));
    await expect(
      completeWorkshopLLM({ ...cfg, apiKey: "sk-test" }, [{ role: "user", content: "ping" }]),
    ).rejects.toThrow(/API Key 无效或未授权.*设置 → 远程模型/);

    /* 密钥为空时 401 指向迁移出口，而不是泛化的「密钥无效」（#5469）。 */
    safeFetchMock.mockResolvedValue(new Response("Token not provided", { status: 401 }));
    await expect(completeWorkshopLLM(cfg, [{ role: "user", content: "ping" }])).rejects.toThrow(
      /未读到生效密钥.*llm-secret\.key/,
    );

    safeFetchMock.mockRejectedValue(
      new TypeError("fetch failed", { cause: new Error("ECONNREFUSED 127.0.0.1:11434") }),
    );
    await expect(completeWorkshopLLM(cfg, [{ role: "user", content: "ping" }])).rejects.toThrow(
      /本地模型服务未启动.*Ollama/,
    );
  });

  it("不支持采样能力时省略 temperature / top_p / max_tokens", async () => {
    safeFetchMock.mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "pong" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await completeWorkshopLLM(
      {
        ...cfg,
        supportsMaxTokens: false,
        supportsTemperature: false,
        supportsTopP: false,
        topP: 0.5,
      },
      [{ role: "user", content: "ping" }],
    );
    const rawBody: unknown = JSON.parse(safeFetchMock.mock.calls[0]?.[1].body ?? "{}");
    const body = isRecord(rawBody) ? rawBody : {};
    expect(body["temperature"]).toBeUndefined();
    expect(body["top_p"]).toBeUndefined();
    expect(body["max_tokens"]).toBeUndefined();
  });

  it("成功响应仍按原形状返回回复文本", async () => {
    safeFetchMock.mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "pong" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await expect(completeWorkshopLLM(cfg, [{ role: "user", content: "ping" }])).resolves.toBe(
      "pong",
    );
  });
});

describe("completeWorkshopLLMWithUsage 用量透传", () => {
  it("读取上游 usage（含缓存命中），非流式首 Token 如实为 null", async () => {
    safeFetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "pong" } }],
          usage: {
            completion_tokens: 7,
            prompt_tokens: 11,
            prompt_tokens_details: { cached_tokens: 3 },
            total_tokens: 18,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const res = await completeWorkshopLLMWithUsage(cfg, [{ role: "user", content: "ping" }]);
    expect(res.reply).toBe("pong");
    expect(res.usage).toEqual({
      cachedTokens: 3,
      completionTokens: 7,
      promptTokens: 11,
      totalTokens: 18,
    });
    expect(res.firstTokenMs).toBeNull();
    expect(res.totalMs).toBeGreaterThanOrEqual(0);
  });

  it("上游没有 usage 时给 null，不补零", async () => {
    safeFetchMock.mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "pong" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const res = await completeWorkshopLLMWithUsage(cfg, [{ role: "user", content: "ping" }]);
    expect(res.usage).toBeNull();
  });
});

describe("completeWorkshopLLMWithUsage JSON 模式", () => {
  it("结构化输出开启时本地 Ollama 同时带 response_format 与 format: json", async () => {
    safeFetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: "[]" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const res = await completeWorkshopLLMWithUsage(
      cfg,
      [{ role: "user", content: "ping" }],
      undefined,
      { responseFormatJson: true },
    );
    expect(res.finishReason).toBe("stop");
    const rawBody: unknown = JSON.parse(safeFetchMock.mock.calls.at(-1)?.[1].body ?? "{}");
    const body = isRecord(rawBody) ? rawBody : {};
    expect(body["response_format"]).toEqual({ type: "json_object" });
    expect(body["format"]).toBe("json");
  });

  it("远端模型只带 response_format，不发送 Ollama 专属的 format", async () => {
    safeFetchMock.mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "[]" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await completeWorkshopLLMWithUsage(
      { ...cfg, baseUrl: "https://api.example.com/v1" },
      [{ role: "user", content: "ping" }],
      undefined,
      { responseFormatJson: true },
    );
    const rawBody: unknown = JSON.parse(safeFetchMock.mock.calls.at(-1)?.[1].body ?? "{}");
    const body = isRecord(rawBody) ? rawBody : {};
    expect(body["response_format"]).toEqual({ type: "json_object" });
    expect(body["format"]).toBeUndefined();
  });
});
