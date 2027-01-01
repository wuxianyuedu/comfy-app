/**
 * 出网连接层的「钉住解析结果」（供 `./outbound-url-core` 的 `safeFetch` 用）。
 *
 * 为什么必须有：出网校验先 `dns.lookup` 再把 URL 交给 `fetch` —— 那份解析结果只是
 * 一次性事实，`fetch` 自己还会**再解析一次**。攻击者域名第一次解析到公网地址（过校验）、
 * 第二次解析到 `127.0.0.1` / `169.254.169.254`，就是 DNS 重绑定绕过（TOCTOU）。
 *
 * 修法是把校验过的那份地址**交给连接层当唯一输入**：undici Agent 的 `connect.lookup`
 * 被连接器（TCP 与 TLS 都一样）拿来决定连哪个 IP，而 URL 里的主机名保持不变 ——
 * 于是 `Host` 头、TLS SNI 与证书校验仍按原域名走，只有「连到哪」由这份被校验过的地址决定。
 * 解析失败时也钉住那个失败（而不是放行让 `fetch` 重解析）：失败面仍是可读的连接错误。
 *
 * @module lib/network/outbound-pin
 */
import type { LookupAddress } from "node:dns";
import type { LookupFunction } from "node:net";

import { Agent } from "undici";

/** 一次校验过的解析结果：要么有一批可连的地址，要么钉住那次解析失败。 */
export type PinnedResolution =
  | { addresses: Array<LookupAddress>; failure: null }
  | { addresses: Array<LookupAddress>; failure: Error };

function familyNumber(family: number | "IPv4" | "IPv6" | undefined): 0 | 4 | 6 {
  if (family === 4 || family === "IPv4") {
    return 4;
  }
  if (family === 6 || family === "IPv6") {
    return 6;
  }
  return 0;
}

function pinnedLookup(resolution: PinnedResolution): LookupFunction {
  return (hostname, options, callback) => {
    if (resolution.failure !== null) {
      callback(resolution.failure, "");
      return;
    }
    const wanted = familyNumber(options.family);
    const candidates =
      wanted === 0
        ? resolution.addresses
        : resolution.addresses.filter((entry) => entry.family === wanted);
    const first = candidates[0];
    if (first === undefined) {
      callback(new Error(`钉住的解析结果里没有可用地址（${hostname}）`), "");
      return;
    }
    if (options.all) {
      callback(null, candidates);
      return;
    }
    callback(null, first.address, first.family);
  };
}

/**
 * 造一个只连「这批已校验地址」的 dispatcher。每次出网（含重定向的每一跳）单独造一个，
 * 拿到响应后调用 `close()`：它等在飞请求收尾后再关连接，不打断响应体的流式读取。
 */
export function createPinnedDispatcher(resolution: PinnedResolution): Agent {
  return new Agent({ connect: { lookup: pinnedLookup(resolution) } });
}
