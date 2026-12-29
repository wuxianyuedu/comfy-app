/**
 * CSP 构建（唯一出处）：给 Next 代理层（生产 nonce）与配置层测试共用。
 *
 * 为什么不再放在 `next.config.js` 里「模块级算一次」：`script-src` 的 nonce 必须
 * 逐请求生成（每次响应不同），静态常量给不出 nonce —— 所以 CSP 的**拼装**留在这里
 * （纯函数，按输入决定），「什么时候拼、拼进去的 nonce 从哪来」交给 `src/proxy.ts`。
 *
 * 回退开关：`COMFY_CSP_NONCE=0` 时退回旧的 `'unsafe-inline'`（不带 nonce /
 * strict-dynamic）。默认开启。只认显式的 `"0"` 关，其余值保持开启（与
 * `COMFY_TURBOPACK_DEV_CACHE` 同口径，避免空串/乱值把安全档静默降级）。
 */

export type CspOptions = {
  /** 是否开发模式（决定 unsafe-eval / upgrade-insecure-requests）。 */
  isDev: boolean;
  /** 本次请求的脚本 nonce；缺省表示不使用 nonce（回退档）。 */
  nonce?: string | undefined;
};

/** 回退开关：显式设为 "0" 才关闭 nonce。 */
export function cspNonceEnabled(
  envValue: string | undefined = process.env["COMFY_CSP_NONCE"],
): boolean {
  return envValue !== "0";
}

function scriptSrc({ isDev, nonce }: CspOptions): string {
  if (nonce) {
    // nonce 存在时不再需要也不应该保留 'unsafe-inline'：CSP3 下 nonce 会让
    // 'unsafe-inline' 被忽略，但把两者混在一起会误导读者；strict-dynamic 让
    // 被信任脚本动态加载的子脚本免逐个列白名单。'unsafe-eval' 仅 dev 需要
    //（Turbopack 调试堆栈重构）。
    const evalPart = isDev ? " 'unsafe-eval'" : "";
    return `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${evalPart}`;
  }
  // 回退档（无 nonce）：保持历史行为。
  return isDev
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'";
}

/** 生成一条 CSP 头值。纯函数，不读环境（除非调用方没传 isDev 时的默认由调用方决定）。 */
export function buildContentSecurityPolicy(options: CspOptions): string {
  const directives = [
    "default-src 'self'",
    scriptSrc(options),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    // ComfyUI 本地服务 / SSE 流 / WebSocket（ws://127.0.0.1:8188）
    //
    // `ipc:` / `http://ipc.localhost` 是 Tauri 事件系统（listen / emit）的
    // IPC 通道，不是业务网络请求：缺了它，`@tauri-apps/api/event` 的每一次
    // `listen` 都会被这条 CSP 挡掉（控制台报 "violates ... connect-src"）。
    "connect-src 'self' ipc: http://ipc.localhost http://127.0.0.1:* ws://127.0.0.1:* https:",
    // 应用级「ComfyUI 页签」以 iframe 内嵌本地 ComfyUI（跨端口即跨源）。
    "frame-src 'self' http://127.0.0.1:* http://localhost:*",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(options.isDev ? [] : ["upgrade-insecure-requests"]),
    "report-uri /api/csp-report",
  ];
  return directives.join("; ");
}

/** 生成本次请求用的 nonce（base64）。用 Web Crypto，兼容 edge/node 运行时。 */
export function createCspNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
}
