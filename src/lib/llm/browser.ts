"use client";
/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */

import type { LLMMessage, LLMRequestOptions } from "./types";
import type { LlmApiFormat } from "./provider-types";
import { readApiError, readJsonBody } from "~/lib/api-error";
import { errorMessage } from "~/lib/error-message";
import { isRecord } from "~/lib/is-record";

export type ChatArgs = {
  messages: Array<LLMMessage>;
  /** 每收到一个流式 token 就回调一次（仅流式模式）。 */
  onToken?: (token: string) => void;
  opts?: LLMRequestOptions | undefined;
  signal?: AbortSignal;
};

export type ChatCompletionMeta = {
  content: string;
  model?: string;
  provider?: "local" | "remote";
};

/* 经服务端代理（/api/llm）做流式对话。API 密钥由服务端藏住，
 * 浏览器永远看不到它。SSE 分片形如 `{ token }`，
 * 末尾以 `[DONE]` 标记结束整条流。
 */
export async function streamChat({ messages, opts, onToken, signal }: ChatArgs): Promise<string> {
  const res = await fetch("/api/llm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, stream: true, ...opts }),
    ...(signal === undefined ? {} : { signal }),
  });

  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => "");
    throw new Error(text || `LLM 请求失败 (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";

  /* 一帧的处置：`[DONE]` 之后不再产出 token；`error` 帧必须**抛出去**。
   *
   * 此前这里是 `try { … if (json.error) throw new Error(json.error) } catch (e)
   * { if (/LLM|请求|fetch/i.test(e.message)) throw e }` —— 抛出的 Error 被**同一个**
   * catch 重新接住，而该 catch 只在文案命中那三个词时才 rethrow，于是
   * `data: {"error":"上游鉴权失败"}` 被静默丢弃、前面收到的半截正文作为**正常回答**
   * 返回（用户看到「模型答到一半就没了」且界面上没有任何报错）。
   *
   * 现在把「解析」与「处置」分开：解析失败（坏帧）跳过并继续，语义错误（服务端
   * 明确报错）立刻中断整条流。 */
  const handleFrame = (data: string): void => {
    if (data === "[DONE]") {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      /* 纯语法坏帧：跳过它，不因为一行坏 JSON 丢掉整条回答。 */
      return;
    }
    if (!isRecord(parsed)) {
      return;
    }
    if (typeof parsed["error"] === "string" && parsed["error"] !== "") {
      throw new Error(parsed["error"]);
    }
    const token = typeof parsed["token"] === "string" ? parsed["token"] : "";
    if (token) {
      full += token;
      onToken?.(token);
    }
  };

  /** 按行分发缓冲里的完整帧；返回剩余的半行（留到下一片）。 */
  const drainLines = (text: string, flush: boolean): string => {
    const lines = text.split("\n");
    // flush=true（流已结束）时**不能**把最后一段当半行丢掉：末帧常常没有
    // 换行符，此前整条被 `break` 丢弃，用户可见表现是「回答最后一个字丢了」。
    const rest = flush ? "" : (lines.pop() ?? "");
    // 流已结束时最后可能留一个空尾段（`…\n` 切分后会多出一个 `""`），丢掉它。
    if (flush && lines.at(-1)?.trim() === "") {
      lines.pop();
    }
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) {
        continue;
      }
      handleFrame(trimmed.slice(5).trim());
    }
    return rest;
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    buffer = drainLines(buffer, false);
  }
  drainLines(buffer, true);

  return full;
}

/* 非流式的一次性对话。 */
export async function completeChat({ messages, opts, signal }: ChatArgs): Promise<string> {
  const result = await completeChatWithMeta({
    messages,
    opts,
    ...(signal === undefined ? {} : { signal }),
  });
  return result.content;
}

/** 非流式对话，并带回服务端实际使用的模型/提供方（用于说明页签展示）。 */
export async function completeChatWithMeta({
  messages,
  opts,
  signal,
}: ChatArgs): Promise<ChatCompletionMeta> {
  const res = await fetch("/api/llm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, stream: false, ...opts }),
    /* 调用方可取消（组件卸载 / 超时兜底）；服务端上游也有自己的预算。 */
    ...(signal === undefined ? {} : { signal }),
  });
  /* 错误信封的读法收在一处（规范 16 §16.2.4.35）。 */
  const body = await readJsonBody(res);
  if (!res.ok) {
    throw new Error(readApiError(body) ?? `LLM 请求失败 (${res.status})`);
  }
  const rec = isRecord(body) ? body : undefined;
  const content: unknown = rec?.["content"];
  const model = typeof rec?.["model"] === "string" ? rec["model"] : undefined;
  const provider =
    rec?.["provider"] === "local" || rec?.["provider"] === "remote" ? rec["provider"] : undefined;
  return {
    content: typeof content === "string" ? content : "",
    ...(model ? { model } : {}),
    ...(provider ? { provider } : {}),
  };
}

export type RemoteProbeResult = {
  detail: string;
  /** 服务端模型清单（/models 拉取成功时返回），供「添加模型」弹窗点选。 */
  models?: Array<string> | undefined;
  ok: boolean;
};

export type RemoteProbeInput = {
  /** 接口格式：决定鉴权头与 `/models` 探测路径（缺省 chat-completions）。 */
  apiFormat?: LlmApiFormat;
  apiKey?: string | undefined;
  baseUrl?: string | undefined;
  model?: string;
  /** 已保存的供应商 id：Base URL / 格式 / 密钥由服务端按 id 代查（浏览器没有明文密钥）。 */
  providerId?: string;
};

/**
 * 设置页「供应商 / 模型」的连通性探测：测试上游接口并顺带拉取模型清单。
 * 入参缺省时由服务端回落（给了 `providerId` 用该供应商已保存配置，否则用全局配置）。
 * 任何失败都返回 ok:false + 可读 detail，不抛异常——探测失败不是硬错误。
 */
export async function probeRemoteApi(input: RemoteProbeInput): Promise<RemoteProbeResult> {
  let res: Response;
  try {
    res = await fetch("/api/llm/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch (error) {
    return {
      ok: false,
      detail: errorMessage(error, "网络请求失败"),
    };
  }
  const body = await readJsonBody(res);
  const json: Record<string, unknown> = isRecord(body) ? body : {};
  /* `detail` 优先（它是这条路由的**业务字段**：探测结论的说明），
   * 错误信封交唯一读法（规范 16 §16.2.4.35）。 */
  const detail =
    typeof json["detail"] === "string"
      ? json["detail"]
      : (readApiError(body) ?? `请求失败 (${res.status})`);
  return {
    ok: json["ok"] === true,
    detail,
    models: Array.isArray(json["models"])
      ? json["models"].filter((m): m is string => typeof m === "string" && m !== "")
      : undefined,
  };
}
