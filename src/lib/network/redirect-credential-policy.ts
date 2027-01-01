/**
 * 重定向的凭据边界：`safeFetch` 逐跳跟随重定向时，**跨源**（scheme / host / port 任一不同）
 * 绝不许把调用方的凭据带过去。
 *
 * 之前这里只有「301/302/303 的非 GET 降为 GET 并删掉 content-length / content-type」一条，
 * 于是一次跨源跳转就能把 `Authorization: Bearer <API Key>` 原样送给重定向目标主机；
 * 307/308 还会把 POST 方法与请求体一起转发过去。本模块把这条策略收成**纯函数**：
 * 输入「这一跳的状态码 + 从哪个源到哪个源 + 下一跳的 init」，原地改 init 并回一个拒绝理由
 * （`null` = 允许继续）。抛出与错误类型由调用方（`outbound-url-core`）负责。
 *
 * 口径按浏览器 / RFC 的保守侧：
 * · 跨源时 `https → http` 降级一跳就拒（凭据要过明文链路，不该发生）；
 * · 跨源时带请求体的方法（307/308 转发 POST）一跳就拒 —— 请求体与凭据都不去别的主机；
 * · 跨源时摘掉凭据头（`Authorization` / `Proxy-Authorization` / `Cookie` 一族，以及
 *   `x-api-key` 这类命名族），非凭据头（`Accept` 等）保留；
 * · 同源时方法、请求体、请求头都原样复用 —— 路径级跳转不该丢凭据。
 *
 * @module lib/network/redirect-credential-policy
 */
import { upperTokenOr } from "~/lib/upper-token";

/** 跨源跳转时必须摘掉的凭据头（精确名，小写）。 */
const CREDENTIAL_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "cookie2",
]);

/** 凭据头的命名族：`x-api-key` / `x-auth-token` / `x-goog-api-key` 这类。 */
const CREDENTIAL_HEADER_PATTERN =
  /(?:^|[-_])(?:api-?key|token|secret|session|credential|auth)(?:$|[-_])/u;

/** 跨源跳转允许的方法：只允许不带请求体的读请求。 */
const CROSS_ORIGIN_METHODS = new Set(["GET", "HEAD"]);

/** 该请求头是否属于「凭据」一族（按名字判，不看值）。 */
export function isCredentialHeaderName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return CREDENTIAL_HEADER_NAMES.has(lower) || CREDENTIAL_HEADER_PATTERN.test(lower);
}

/** 摘掉凭据头，保留调用方给的 headers 形状（`Headers` / 元组数组 / 普通对象）。 */
export function stripCredentialHeaders(headers: HeadersInit): HeadersInit {
  if (headers instanceof Headers) {
    const copy = new Headers(headers);
    // 先收名单再删：一边遍历 Headers 迭代器一边 delete 的行为依赖实现
    for (const name of Array.from(copy.keys())) {
      if (isCredentialHeaderName(name)) {
        copy.delete(name);
      }
    }
    return copy;
  }
  if (Array.isArray(headers)) {
    return headers.filter((pair) => !isCredentialHeaderName(pair[0]));
  }
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!isCredentialHeaderName(name)) {
      kept[name] = value;
    }
  }
  return kept;
}

/** 跨源跳转时把凭据头从 init 上摘掉（原地改）。 */
function stripCredentialsInPlace(init: RequestInit): void {
  if (init.headers !== undefined) {
    init.headers = stripCredentialHeaders(init.headers);
  }
}

/**
 * 把一次重定向的策略落到下一跳的 `init` 上（原地改）。
 *
 * @returns 拒绝理由；`null` = 这一跳允许继续（init 已按策略改好）。
 */
export function applyRedirectPolicy(
  status: number,
  from: URL,
  to: URL,
  init: RequestInit,
): string | null {
  const method = upperTokenOr(init.method, "GET");
  if (
    (status === 303 || status === 301 || status === 302) &&
    method !== "GET" &&
    method !== "HEAD"
  ) {
    init.method = "GET";
    delete init.body;
    if (init.headers !== undefined) {
      const next = new Headers(init.headers);
      next.delete("content-length");
      next.delete("content-type");
      init.headers = next;
    }
  }
  if (from.origin === to.origin) {
    return null;
  }
  if (from.protocol === "https:" && to.protocol === "http:") {
    return `不允许重定向降级到 http（${from.origin} -> ${to.origin}）`;
  }
  const effectiveMethod = upperTokenOr(init.method, "GET");
  if (!CROSS_ORIGIN_METHODS.has(effectiveMethod)) {
    return `不允许跨源重定向携带请求体（${from.origin} -> ${to.origin}，${effectiveMethod}）`;
  }
  stripCredentialsInPlace(init);
  return null;
}
