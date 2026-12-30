// ── 工坊桥的调用方身份（同机多 AI 协同的一层地基）──────────────
// HTTP 入口读 `x-comfy-agent` 请求头（纯 Node 宿主 / 脚本入口读 `COMFYAPP_AGENT_ID`
// 环境变量），归一化成短名后带进本次请求内桥写审计的 `actorId` / `meta.agent`；
// 没带身份时保持旧口径（`actorId = workshop-bridge`），既有审计数据不漂移。
import { AsyncLocalStorage } from "node:async_hooks";

/** 身份名上限：够区分 claude-code / codex / zcode / gemini-cli 一类的名字，又不至于把审计列撑爆。 */
export const AGENT_NAME_MAX_LENGTH = 40;

/** 声明调用方身份的请求头（HTTP 入口读）。 */
export const AGENT_HEADER = "x-comfy-agent";

/** 未声明身份时审计里的旧口径 actorId（既有数据不漂移）。 */
const DEFAULT_BRIDGE_ACTOR_ID = "workshop-bridge";

const actorScope = new AsyncLocalStorage<string>();

/** `parseAgentName` 的结果：`agent=null` 表示未声明；含控制字符单独给非法原因供入口拒收。 */
type AgentNameParse = { agent: string | null; ok: true } | { ok: false; reason: "control-chars" };

/** 含控制字符（C0 / DEL / C1 控制码位）的身份判非法：不猜、不静默清洗。 */
function hasControlChars(raw: string): boolean {
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 32 || code === 127 || (code >= 128 && code <= 159)) {
      return true;
    }
  }
  return false;
}

/** 解析调用方身份：去首尾空白、内部空白折成一个连字符、截断到上限。
 *  含控制字符返回非法；空 / 缺省返回 `agent: null`（= 未声明身份）。 */
export function parseAgentName(raw: string | null | undefined): AgentNameParse {
  if (raw === null || raw === undefined) {
    return { ok: true, agent: null };
  }
  if (hasControlChars(raw)) {
    return { ok: false, reason: "control-chars" };
  }
  const cleaned = raw
    .trim()
    .replaceAll(/\s+/g, "-")
    .replaceAll(/-+/g, "-")
    .slice(0, AGENT_NAME_MAX_LENGTH);
  return { ok: true, agent: cleaned === "" ? null : cleaned };
}

/** 归一化调用方身份（容错版）：非法 / 空 / 缺省返回 null。 */
export function normalizeAgentName(raw: string | null | undefined): string | null {
  const parsed = parseAgentName(raw);
  return parsed.ok ? parsed.agent : null;
}

/** 稳定 actorId：`agent:<名>`；未声明身份时保持旧口径 `workshop-bridge`。 */
export function bridgeActorId(agent: string | null): string {
  return agent === null ? DEFAULT_BRIDGE_ACTOR_ID : `agent:${agent}`;
}

/** 当前桥写审计要用的调用方身份：请求作用域优先，其次 `COMFYAPP_AGENT_ID` 环境变量；都没有返回 null。 */
export function currentBridgeActor(): string | null {
  const scoped = actorScope.getStore();
  if (scoped !== undefined) {
    return scoped;
  }
  return normalizeAgentName(process.env["COMFYAPP_AGENT_ID"]);
}

/** 在给定 AI 身份下执行（MCP 请求入口用）：作用域内的桥写审计记 `agent:<名>`。没给身份就原样执行。 */
export function runWithBridgeActor<T>(agent: string | null, fn: () => T): T {
  const name = normalizeAgentName(agent);
  if (name === null) {
    return fn();
  }
  return actorScope.run(name, fn);
}

/** 把已解析出的身份拼进消息前缀：`[agent:<名>] <消息>`；未声明身份保持原文。 */
export function formatBridgeActorMessage(agent: string | null, message: string): string {
  return agent === null ? message : `[${bridgeActorId(agent)}] ${message}`;
}

/** 失败回包 / 冲突提示里带上当前调用方身份（请求作用域或环境变量）。 */
export function withBridgeActorTag(message: string): string {
  return formatBridgeActorMessage(currentBridgeActor(), message);
}
