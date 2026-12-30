/**
 * `api-format-tool-calls.ts` — 三种上游接口格式的响应工具调用解析。
 *
 * 从 `api-format.ts` 拆出，保持 `extractToolCalls` 的对外导出与解析语义不变。
 */
import { asRecord } from "~/lib/is-record";
import type { LlmApiFormat } from "./provider-types";

export type ParsedToolCall = {
  function: { arguments: string; name: string };
  id: string;
  type: "function";
};

function firstChoice(payload: unknown): Record<string, unknown> | null {
  const rec = asRecord(payload);
  const choices = rec === null ? undefined : rec["choices"];
  const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
  return asRecord(first);
}

function stringField(rec: Record<string, unknown> | null, key: string, fallback: string): string {
  const v = rec === null ? undefined : rec[key];
  return typeof v === "string" ? v : fallback;
}

function extractAnthropicToolCalls(payload: unknown): Array<ParsedToolCall> {
  const rec = asRecord(payload);
  const blocks = rec === null ? undefined : rec["content"];
  if (!Array.isArray(blocks)) {
    return [];
  }
  const out: Array<ParsedToolCall> = [];
  for (const block of blocks) {
    const b = asRecord(block);
    if (b === null || b["type"] !== "tool_use" || typeof b["id"] !== "string") {
      continue;
    }
    const name = stringField(b, "name", "");
    if (name === "") {
      continue;
    }
    out.push({
      id: b["id"],
      type: "function",
      function: { name, arguments: JSON.stringify(b["input"] ?? {}) },
    });
  }
  return out;
}

function extractResponsesToolCalls(payload: unknown): Array<ParsedToolCall> {
  const rec = asRecord(payload);
  const output = rec === null ? undefined : rec["output"];
  if (!Array.isArray(output)) {
    return [];
  }
  const out: Array<ParsedToolCall> = [];
  for (const item of output) {
    const it = asRecord(item);
    if (it === null || it["type"] !== "function_call") {
      continue;
    }
    const callId = typeof it["call_id"] === "string" ? it["call_id"] : "";
    const name = stringField(it, "name", "");
    if (callId === "" || name === "") {
      continue;
    }
    out.push({
      id: callId,
      type: "function",
      function: { name, arguments: stringField(it, "arguments", "{}") },
    });
  }
  return out;
}

function chatToolCallOf(call: unknown): ParsedToolCall | null {
  const callRecord = asRecord(call);
  const fn = callRecord === null ? null : asRecord(callRecord["function"]);
  if (callRecord === null || fn === null) {
    return null;
  }
  const id = callRecord["id"];
  const fnName = fn["name"];
  const fnArguments = fn["arguments"];
  if (
    typeof id !== "string" ||
    id === "" ||
    typeof fnName !== "string" ||
    fnName === "" ||
    typeof fnArguments !== "string"
  ) {
    return null;
  }
  return { id, type: "function", function: { name: fnName, arguments: fnArguments } };
}

function extractChatToolCalls(payload: unknown): Array<ParsedToolCall> {
  const choice = firstChoice(payload);
  const message = choice === null ? null : asRecord(choice["message"]);
  const rawCallsValue: unknown = message === null ? undefined : message["tool_calls"];
  const rawCalls: Array<unknown> = Array.isArray(rawCallsValue) ? rawCallsValue : [];
  const out: Array<ParsedToolCall> = [];
  for (const call of rawCalls) {
    const parsed = chatToolCallOf(call);
    if (parsed !== null) {
      out.push(parsed);
    }
  }
  return out;
}

/** 从响应体取工具调用（只有 chat-completions 保证支持；其余两条也顺手解析）。 */
export function extractToolCalls(format: LlmApiFormat, payload: unknown): Array<ParsedToolCall> {
  if (format === "anthropic-messages") {
    return extractAnthropicToolCalls(payload);
  }
  if (format === "responses") {
    return extractResponsesToolCalls(payload);
  }
  return extractChatToolCalls(payload);
}
