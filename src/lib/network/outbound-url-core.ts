/* sequential-await: 重定向必须逐跳校验后再决定是否跟随 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import type { Agent } from "undici";

import { classifyIpLiteral, type IpClass } from "./ip-classify";
import { createPinnedDispatcher, type PinnedResolution } from "./outbound-pin";
import { applyRedirectPolicy } from "./redirect-credential-policy";

/**
 * 服务端出网 URL 的统一约束入口（单一实现，#3904/#4052）。
 *
 * 背景：多处把调用方可控输入直接喂给 `fetch`（LLM 探测/用量测试的 Base URL、
 * 工坊远程媒体引用），既不统一限 scheme，也不拦内网/回环/链路本地/云元数据与
 * 重定向目标 —— 形成 SSRF / 内网与本机服务探测面。本模块把「这个地址允不允许
 * 出网、按什么场景约束」收到一处，后续新增「按 URL 拉取/探测」能力必须复用它，
 * 不再各写一遍。
 *
 * 场景按「调用方为什么要连」分，而不是按调用点分：
 * - `llm-upstream`：用户配置/填写的模型服务端点（本地 Ollama/LM Studio、局域网
 *   网关、或远程 SaaS）。允许回环与私网（合法本地/配置化服务），但仍拦截链路
 *   本地与云元数据等高风险目标。
 * - `remote-media`：用户提供的远程媒体引用（工坊参考图等）。只允许可路由的公
 *   网目标，拦截回环/私网/链路本地/云元数据，收紧对内网的探测面。
 *
 * 重定向：`fetch` 默认跟随，目标地址若不再过同一套约束即等于绕过。本模块提供
 * `safeFetch` 以 `redirect: "manual"` 逐跳校验；`assertSafeOutboundUrl` 只校验
 * 单个 URL（供「先拼地址再自己发请求」的调用点在每一跳前复用）。
 *
 * 重定向的凭据边界（与浏览器 / RFC 一致）：源（scheme + host + port）变了就不许把
 * 凭据带过去 —— `Authorization` / `Cookie` / `Proxy-Authorization` 等头一律摘掉；
 * `https → http` 的降级跳转直接拒绝；跨源跳转只允许无凭据的 GET / HEAD，带请求体
 * 的方法（307/308 的原样转发）直接拒绝，不把请求体与凭据发给别的主机。
 *
 * @module lib/outbound-url-core
 *
 * **为什么这份实现不带 `import "server-only"`**（#4452）：出网判据要同时服务
 * Next 服务端（经 `./outbound-url.server` 的薄再导出）与**纯 Node 宿主**
 * （MCP/stdio 通道的 `api-channel.ts`，由 executor-host 加载）——server-only
 * 入口在纯 Node 宿主里直接 throw，会把宿主侧的 SSRF 约束逼成裸 fetch。本模块
 * 只依赖 node:dns / node:net / 全局 fetch 与 `undici` 的连接层，两类宿主都能加载；
 * `.server.ts` 只剩 `import "server-only"` + 再导出，Next 侧既有 import 面不变。
 *
 * **校验与连接绑定同一份解析结果**：`safeFetch` 把校验过的那批地址钉进
 * undici Agent 的 `connect.lookup`（见 `./outbound-pin`），每跳单独一个 dispatcher。
 * 于是「先校验、后连接」之间不再有第二次 DNS 解析 —— 否则攻击者域名第一次解析到
 * 公网地址过校验、第二次解析到回环/元数据就绕过了整套约束（DNS 重绑定 TOCTOU）。
 * `assertSafeOutboundUrl` 只做校验、不建立连接，供调用点在每一跳前自查。
 */

/** 出网场景：决定「哪些目标算合法」。 */
export type OutboundUrlScenario = "llm-upstream" | "remote-media";

/** 约束失败（可观测错误）。message 面向调用方展示，不含内部实现细节。 */
export class UnsafeOutboundUrlError extends Error {
  override readonly name = "UnsafeOutboundUrlError";
}

const METADATA_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.google.internal.",
  "metadata",
  "metadata.",
  "instance-data",
  "instance-data.",
]);

function normalizeHostname(hostname: string): string {
  const lower = hostname.trim().toLowerCase();
  return lower.endsWith(".") ? lower.slice(0, -1) : lower;
}

function unbracket(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

function rejectForClass(
  cls: IpClass,
  scenario: OutboundUrlScenario,
  targetLabel: string,
): string | null {
  if (cls === "public") {
    return null;
  }
  if (cls === "link-local") {
    return `不允许访问链路本地/元数据地址（${targetLabel}）`;
  }
  if (cls === "blocked") {
    return `不允许访问该目标地址（${targetLabel}）`;
  }
  if (scenario === "remote-media") {
    if (cls === "loopback") {
      return `不允许从回环地址拉取远程媒体（${targetLabel}）`;
    }
    // 此时 cls 只剩 private（public/link-local/blocked/loopback 已处理）
    return `不允许从内网/私有地址拉取远程媒体（${targetLabel}）`;
  }
  // llm-upstream: loopback/private 合法（本地与局域网服务），其余已拦
  return null;
}

function parseHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeOutboundUrlError("URL 格式无效");
  }
  const scheme = url.protocol.toLowerCase();
  if (scheme !== "http:" && scheme !== "https:") {
    throw new UnsafeOutboundUrlError(`仅允许 http/https 协议（当前为 ${url.protocol || "未知"}）`);
  }
  if (url.username !== "" || url.password !== "") {
    throw new UnsafeOutboundUrlError("URL 不允许包含内嵌凭据");
  }
  if (url.hostname === "") {
    throw new UnsafeOutboundUrlError("URL 缺少主机名");
  }
  return url;
}

/** 字面 IP / localhost 这类不需要（也不能）重解析的主机：直接钉住已知地址。 */
function pinnedFromLiteral(hostname: string, family: 4 | 6): PinnedResolution {
  return { addresses: [{ address: hostname, family }], failure: null };
}

/* `localhost` 的两个回环地址都给：它在有的机器上只解析到 ::1，只钉 127.0.0.1 会把
 * 「本机 Ollama 只监听 IPv6 回环」的配置挡掉。 */
const LOCALHOST_PINNED: PinnedResolution = {
  addresses: [
    { address: "127.0.0.1", family: 4 },
    { address: "::1", family: 6 },
  ],
  failure: null,
};

/** 字面 IP 分支（含 URL 主机名的 `[::1]` 形式）：校验通过就钉住它自己；不是 IP 返回 null。 */
function checkIpLiteralHost(
  hostname: string,
  scenario: OutboundUrlScenario,
): PinnedResolution | null {
  const literalKind = isIP(hostname);
  if (literalKind === 0) {
    return null;
  }
  const cls = classifyIpLiteral(hostname) ?? "blocked";
  const reason = rejectForClass(cls, scenario, hostname);
  if (reason !== null) {
    throw new UnsafeOutboundUrlError(reason);
  }
  return pinnedFromLiteral(hostname, literalKind === 4 ? 4 : 6);
}

/** 需要特殊对待的主机名（localhost 家族 / 元数据与内部域名）；两者都不是返回 null。 */
function checkSpecialHostname(
  normalized: string,
  scenario: OutboundUrlScenario,
): PinnedResolution | null {
  if (normalized === "localhost" || normalized.endsWith(".localhost")) {
    const reason = rejectForClass("loopback", scenario, normalized);
    if (reason !== null) {
      throw new UnsafeOutboundUrlError(reason);
    }
    return LOCALHOST_PINNED;
  }
  if (METADATA_HOSTS.has(normalized) || normalized.endsWith(".internal")) {
    throw new UnsafeOutboundUrlError(`不允许访问元数据/内部域名（${normalized}）`);
  }
  return null;
}

/** 逐个校验解析结果：任一地址不过约束就抛（域名指向内网地址的绕过面就在这里）。 */
function assertRecordsAllowed(
  hostname: string,
  records: Array<{ address: string; family: number }>,
  scenario: OutboundUrlScenario,
): void {
  for (const record of records) {
    const cls = classifyIpLiteral(record.address) ?? "blocked";
    const reason = rejectForClass(cls, scenario, `${hostname} -> ${record.address}`);
    if (reason !== null) {
      throw new UnsafeOutboundUrlError(reason);
    }
  }
}

/**
 * 解析主机名并钉住结果（这批地址同时就是连接层要用的那一份，不再二次解析）。
 * 解析失败也钉住：放行让 fetch 自己再解析一次，等于把重绑定的窗口重新打开。
 */
async function resolvePinnedRecords(
  hostname: string,
  scenario: OutboundUrlScenario,
): Promise<PinnedResolution> {
  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(hostname, { all: true, order: "verbatim" });
  } catch (error) {
    /* 不在这里判为 SSRF：钉住这次失败，让连接层给出可读的连接错误。 */
    return {
      addresses: [],
      failure: error instanceof Error ? error : new Error(String(error)),
    };
  }
  if (records.length === 0) {
    return { addresses: [], failure: new Error(`主机名解析不到地址（${hostname}）`) };
  }
  assertRecordsAllowed(hostname, records, scenario);
  return {
    addresses: records.map((record) => ({
      address: record.address,
      family: record.family === 6 ? 6 : 4,
    })),
    failure: null,
  };
}

async function checkHost(
  rawHostname: string,
  scenario: OutboundUrlScenario,
): Promise<PinnedResolution> {
  const hostname = unbracket(rawHostname);
  const literal = checkIpLiteralHost(hostname, scenario);
  if (literal !== null) {
    return literal;
  }
  const special = checkSpecialHostname(normalizeHostname(hostname), scenario);
  if (special !== null) {
    return special;
  }
  return resolvePinnedRecords(hostname, scenario);
}

/** 校验通过的目标：规范化 URL + 连接层要钉住的解析结果。 */
type CheckedTarget = { url: string; resolution: PinnedResolution };

async function checkOutboundUrl(
  rawUrl: string,
  scenario: OutboundUrlScenario,
): Promise<CheckedTarget> {
  const url = parseHttpUrl(rawUrl);
  const resolution = await checkHost(url.hostname, scenario);
  return { url: url.toString(), resolution };
}

/**
 * 校验单个出网 URL 是否符合场景约束。合法则返回规范化后的 URL 字符串，
 * 非法抛出 `UnsafeOutboundUrlError`（可观测、可直接展示的原因）。
 */
export async function assertSafeOutboundUrl(
  rawUrl: string,
  scenario: OutboundUrlScenario,
): Promise<string> {
  const checked = await checkOutboundUrl(rawUrl, scenario);
  return checked.url;
}

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function redirectLocation(res: Response, current: URL): string | null {
  const location = res.headers.get("location");
  if (location === null || location.trim() === "") {
    return null;
  }
  try {
    return new URL(location, current).toString();
  } catch {
    return null;
  }
}

export type SafeFetchInit = RequestInit & {
  /** 最大重定向次数（默认 5）；设为 0 表示不跟随。 */
  maxRedirects?: number;
  /** 约束场景（必填）—— 不指定场景就不能出网。 */
  scenario: OutboundUrlScenario;
  /** 兜底超时（毫秒）：调用方**没传 `signal`** 时注入 `AbortSignal.timeout`。
   *  默认 60s（现有调用方的远程媒体/轮询预算在 30s 档）。传了 `signal` 的
   *  调用方维持原样——自己的预算自己定（ISSUE #4205：新调用方漏传时，
   *  这条 fetch 连同逐跳重定向会无限挂起）。 */
  timeoutMs?: number;
};

/** 调用方未传 `signal` 时的兜底超时。 */
const SAFE_FETCH_DEFAULT_TIMEOUT_MS = 60_000;

/**
 * 带统一 SSRF 约束的 `fetch`：校验初始 URL，并以 `redirect: "manual"` 逐跳
 * 校验重定向目标后再跟随。最终响应（非重定向）原样返回给调用方。
 *
 * 适用于需要跟随重定向且要拦截「跳转到内网/元数据」的场景（如远程媒体拉取）。
 * 对于需要流式读取响应体的调用方同样可用：返回的是最终 Response。
 *
 * 跨源跳转不会把凭据带过去（策略在 `./redirect-credential-policy`）；要跟随带凭据的
 * 跨源跳转，调用方得自己显式向目标地址发请求。
 */
export async function safeFetch(input: string | URL, init: SafeFetchInit): Promise<Response> {
  const {
    scenario,
    maxRedirects = MAX_REDIRECTS,
    timeoutMs = SAFE_FETCH_DEFAULT_TIMEOUT_MS,
    ...requestInit
  } = init;
  /* 兜底超时只注入一次、随整条重定向链共用同一份预算；调用方显式给了
   * `signal`（含 `null`）就以它为准。 */
  const signal = requestInit.signal ?? AbortSignal.timeout(timeoutMs);
  let current = await checkOutboundUrl(String(input), scenario);
  let remaining = maxRedirects;

  for (;;) {
    const res = await fetchPinned(current, requestInit, signal);
    if (!REDIRECT_STATUSES.has(res.status)) {
      return res;
    }

    const location = redirectLocation(res, new URL(current.url));
    // 丢弃重定向响应体，释放连接（不阻塞后续跳转）
    if (res.body !== null) {
      void res.body.cancel().catch(() => undefined);
    }

    if (location === null) {
      return res;
    }
    if (remaining <= 0) {
      throw new UnsafeOutboundUrlError("重定向次数超过限制");
    }
    remaining -= 1;

    const next = await checkOutboundUrl(location, scenario);
    const rejection = applyRedirectPolicy(
      res.status,
      new URL(current.url),
      new URL(next.url),
      requestInit,
    );
    if (rejection !== null) {
      throw new UnsafeOutboundUrlError(rejection);
    }
    current = next;
  }
}

/** 带 `dispatcher` 的 fetch init：这个字段不在 DOM 的 `RequestInit` 里，走交叉类型传。 */
type PinnedFetchInit = RequestInit & { dispatcher: Agent };

/**
 * 发一跳请求：连接层只认 `checked.resolution` 里那把已校验的地址。
 *
 * 每跳单独一个 dispatcher（重定向跨主机名，钉住的结果不能串用），并且不复用连接池
 * —— 复用会把「这一次校验过的地址」贴现给下一次请求。代价是每跳一次 TCP/TLS 握手。
 */
async function fetchPinned(
  checked: CheckedTarget,
  requestInit: Omit<SafeFetchInit, "scenario" | "maxRedirects" | "timeoutMs">,
  signal: AbortSignal,
): Promise<Response> {
  const dispatcher = createPinnedDispatcher(checked.resolution);
  const hopInit: PinnedFetchInit = {
    ...requestInit,
    signal,
    redirect: "manual",
    dispatcher,
  };
  try {
    const res = await fetch(checked.url, hopInit);
    /* 不 await：`close()` 等的是这次请求结束（含响应体读完），等它会把流式读取
     * 堵死；调用方拿到的 Response 体读完后连接自然回收。
     * 兜底另挂在 `signal` 上：调用方拿到 Response 却不读体（例如 `if (!res.ok)` 直接
     * 返回）时，请求一直不算结束，`close()` 也就一直等 —— 中止信号一到当场销毁。 */
    void dispatcher.close().catch(() => undefined);
    const destroyOnAbort = (): void => {
      void dispatcher.destroy().catch(() => undefined);
    };
    if (signal.aborted) {
      destroyOnAbort();
    } else {
      signal.addEventListener("abort", destroyOnAbort, { once: true });
    }
    return res;
  } catch (error) {
    await dispatcher.destroy().catch(() => undefined);
    throw error;
  }
}

/** 是否为「出网地址被约束拦截」的错误（供调用点区分 SSRF 拦截与普通网络失败）。 */
export function isUnsafeOutboundUrlError(error: unknown): error is UnsafeOutboundUrlError {
  return error instanceof UnsafeOutboundUrlError;
}
