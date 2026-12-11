/**
 * 强制 Node 的 dns.lookup 走 IPv4(调用方未显式指定 family 时注入 family: 4)。
 *
 * 背景:本机(Windows)getaddrinfo 对部分域名只返回失效的 IPv6,导致
 * node/pnpm 等一切走网络的 Node 程序连接超时(UND_ERR_CONNECT_TIMEOUT),
 * 而 curl 和显式 IPv4 的 TLS 均正常。用法:
 *
 *   用法：NODE_OPTIONS 里 --require 本脚本后再跑 pnpm install
 *
 * 仅影响本次进程,不修改系统配置。调用方显式传了 family(如 family: 6)时不干预。
 */
const dns = require("node:dns");

/**
 * @param {(...args: any[]) => any} lookup
 * @returns {any} 两个入口（回调式 `dns.lookup` / promise 式 `dns.promises.lookup`）共用同一层包装，
 *   返回类型只能是 `any`；包装体本身仍是上面那个 `patched`（形状判据由它自己保证）。
 */
function patchLookup(lookup) {
  /** @type {any} */
  const patched = function (
    /** @type {string} */ hostname,
    /** @type {any} */ options,
    /** @type {any} */ callback,
  ) {
    /* 入参只读：归一化结果落局部常量（`no-param-reassign`），三种调用形态各归一段。 */
    let cb = callback;
    let opts = options;
    if (typeof opts === "function") {
      cb = opts;
      opts = {};
    } else if (opts === null || opts === undefined) {
      opts = {};
    } else if (typeof opts !== "object") {
      opts = { family: opts };
    }
    if (!opts.family) {
      opts = { ...opts, family: 4 };
    }
    lookup(hostname, opts, cb);
  };
  return patched;
}

dns.lookup = patchLookup(dns.lookup);
dns.promises.lookup = patchLookup(dns.promises.lookup);
