/**
 * 出网目标 IP 的分类（单一实现，供 `./outbound-url-core` 的 SSRF 判据消费）。
 *
 * 两把尺的取向不同：
 * - IPv4 按「危险段黑名单」判（未指定 / 回环 / 私网 / 链路本地 / CGNAT / 基准测试 / 保留）。
 * - IPv6 **默认拒绝 + 白名单**：只放行可路由的全局单播 `2000::/3`，再剔掉其中的
 *   协议分配段（`2001::/23`，含 Teredo）与文档段（`2001:db8::/32`）；其余
 *   （ULA / 链路本地 / 站点本地 / 组播 / 未指定等）一律不可出网。**枚举危险前缀的写法
 *   必然漏**（过渡前缀层出不穷），白名单才是闭合的。
 * - 内嵌 IPv4 的过渡/兼容前缀（`::/96` 兼容、`::ffff:0:0/96` 映射、
 *   `::ffff:0:0:0/96` 翻译、`64:ff9b::/96` NAT64、`2002::/16` 6to4）不各自判定：
 *   先把内嵌的那 32 位 IPv4 拆出来交给 IPv4 分类器，与直接写 IPv4 时同一把尺。
 *
 * 纯模块：不 import 任何 Node 内建（IP 文本解析在这里自己实现），Next 服务端与
 * 纯 Node 宿主两侧都能加载。
 *
 * @module lib/network/ip-classify
 */

/** 目标地址类别：出网判据按它 + 场景决定放行还是拒绝。 */
export type IpClass = "blocked" | "link-local" | "loopback" | "private" | "public";

function parseIpv4(text: string): number | null {
  const parts = text.split(".");
  if (parts.length !== 4) {
    return null;
  }
  let value = 0;
  for (const part of parts) {
    // 前导零在 IPv4 里有八进制歧义，按「不是 IPv4 字面量」处理
    if (!/^(?:0|[1-9]\d{0,2})$/u.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet > 255) {
      return null;
    }
    value = ((value << 8) | octet) >>> 0;
  }
  return value;
}

function isIpv4InCidr(value: number, baseA: number, baseB: number, maskBits: number): boolean {
  const base = (((baseA << 24) >>> 0) + (baseB << 16)) >>> 0;
  const mask = maskBits === 0 ? 0 : (0xff_ff_ff_ff << (32 - maskBits)) >>> 0;
  return (value & mask) === (base & mask);
}

function classifyIpv4Value(value: number): IpClass {
  if (value === 0) {
    return "blocked"; // 0.0.0.0
  }
  if (isIpv4InCidr(value, 127, 0, 8)) {
    return "loopback";
  }
  // 链路本地 169.254.0.0/16（含云实例元数据 169.254.169.254）
  if (isIpv4InCidr(value, 169, 254, 16)) {
    return "link-local";
  }
  if (
    isIpv4InCidr(value, 10, 0, 8) ||
    isIpv4InCidr(value, 172, 16, 12) ||
    isIpv4InCidr(value, 192, 168, 16) ||
    // 100.64.0.0/10 运营商级 NAT（RFC 6598）
    isIpv4InCidr(value, 100, 64, 10) ||
    // 198.18.0.0/15 基准测试网段
    isIpv4InCidr(value, 198, 18, 15)
  ) {
    return "private";
  }
  // 224.0.0.0/4 组播，240.0.0.0/4 保留（含 255.255.255.255 广播）
  if (((value >>> 24) & 0xff) >= 224) {
    return "blocked";
  }
  return "public";
}

function parseIpv6Groups(raw: string): Array<number> | null {
  // zone id（fe80::1%eth0）不参与地址语义
  const lower = (raw.split("%", 1)[0] ?? "").toLowerCase();
  let text = lower;
  const dotted = /:(?<v4>\d+\.\d+\.\d+\.\d+)$/u.exec(lower);
  if (dotted !== null) {
    const tail = parseIpv4(dotted.groups?.["v4"] ?? "");
    if (tail === null) {
      return null;
    }
    const hi = ((tail >>> 16) & 0xff_ff).toString(16).padStart(4, "0");
    const lo = (tail & 0xff_ff).toString(16).padStart(4, "0");
    text = `${lower.slice(0, dotted.index)}:${hi}:${lo}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) {
    return null;
  }
  const parseSegments = (segmentText: string): Array<number> | null => {
    if (segmentText === "") {
      return [];
    }
    const groups: Array<number> = [];
    for (const segment of segmentText.split(":")) {
      if (!/^[0-9a-f]{1,4}$/u.test(segment)) {
        return null;
      }
      groups.push(Number.parseInt(segment, 16));
    }
    return groups;
  };
  const head = parseSegments(halves[0] ?? "");
  const tail = halves.length === 2 ? parseSegments(halves[1] ?? "") : [];
  if (head === null || tail === null) {
    return null;
  }
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 0 : fill !== 0) {
    return null;
  }
  const groups = [...head, ...Array.from({ length: fill }, () => 0), ...tail];
  return groups.length === 8 ? groups : null;
}

/** 内嵌 IPv4 的过渡/兼容前缀 → 拆出那 32 位 IPv4 的数值；不是这几族前缀返回 null。 */
function embeddedIpv4Value(groups: Array<number>): number | null {
  const at = (i: number): number => groups[i] ?? 0;
  const zeroRange = (from: number, to: number): boolean =>
    groups.slice(from, to).every((g) => g === 0);
  const valueOf = (hi: number, lo: number): number => (((hi << 16) >>> 0) + lo) >>> 0;
  // ::/96 IPv4-compatible（`::` 与 `::1` 在调用方已先判过）
  if (zeroRange(0, 6)) {
    return valueOf(at(6), at(7));
  }
  // ::ffff:0:0/96 IPv4-mapped
  if (zeroRange(0, 5) && at(5) === 0xff_ff) {
    return valueOf(at(6), at(7));
  }
  // ::ffff:0:0:0/96 IPv4-translated
  if (zeroRange(0, 4) && at(4) === 0xff_ff && at(5) === 0) {
    return valueOf(at(6), at(7));
  }
  // 64:ff9b::/96 NAT64
  if (at(0) === 0x00_64 && at(1) === 0xff_9b && zeroRange(2, 6)) {
    return valueOf(at(6), at(7));
  }
  // 2002::/16 6to4：bit 16..47 是内嵌 IPv4
  if (at(0) === 0x20_02) {
    return valueOf(at(1), at(2));
  }
  return null;
}

/** `2000::/3` 里仍不可出网的保留段：IETF 协议分配（2001::/23，含 Teredo）与文档段。 */
function isReservedGlobalUnicast(groups: Array<number>): boolean {
  if ((groups[0] ?? 0) !== 0x20_01) {
    return false;
  }
  const second = groups[1] ?? 0;
  if ((second & 0xfe_00) === 0) {
    return true;
  }
  return second === 0x0d_b8; // 2001:db8::/32
}

function classifyIpv6Groups(groups: Array<number>): IpClass {
  const at = (i: number): number => groups[i] ?? 0;
  if (groups.every((group) => group === 0)) {
    return "blocked"; // :: 未指定
  }
  if (groups.slice(0, 7).every((group) => group === 0) && at(7) === 1) {
    return "loopback"; // ::1
  }
  const embedded = embeddedIpv4Value(groups);
  if (embedded !== null) {
    return classifyIpv4Value(embedded);
  }
  const first = at(0);
  if ((first & 0xfe_00) === 0xfc_00) {
    return "private"; // fc00::/7 unique local
  }
  if ((first & 0xff_c0) === 0xfe_80) {
    return "link-local"; // fe80::/10
  }
  if ((first & 0xff_c0) === 0xfe_c0) {
    return "private"; // fec0::/10 站点本地（已废弃）
  }
  if ((first & 0xff_00) === 0xff_00) {
    return "blocked"; // ff00::/8 组播
  }
  if ((first & 0xe0_00) !== 0x20_00) {
    return "blocked"; // 默认拒绝：2000::/3 之外一律不可出网
  }
  if (isReservedGlobalUnicast(groups)) {
    return "blocked";
  }
  return "public";
}

/**
 * 分类一个 IP 字面量（IPv4 点分文本 / IPv6 文本，不含方括号）。不是 IP 字面量返回 null
 * —— 调用方据此区分「字面 IP」与「需要解析的域名」。
 */
export function classifyIpLiteral(text: string): IpClass | null {
  const ipv4 = parseIpv4(text);
  if (ipv4 !== null) {
    return classifyIpv4Value(ipv4);
  }
  const groups = parseIpv6Groups(text);
  return groups === null ? null : classifyIpv6Groups(groups);
}
