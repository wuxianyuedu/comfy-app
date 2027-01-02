import { isIP } from "node:net";

const MAX_IP_LENGTH = 128;

function normalizeIpCandidate(value: string): string | null {
  let candidate = value.trim();
  if (candidate === "" || candidate.length > MAX_IP_LENGTH) {
    return null;
  }
  if (candidate.startsWith("[") && candidate.includes("]")) {
    candidate = candidate.slice(1, candidate.indexOf("]"));
  } else {
    const ipv4WithPort = /^(?<ip>\d{1,3}(?:\.\d{1,3}){3}):\d+$/u.exec(candidate);
    if (ipv4WithPort?.groups?.["ip"]) {
      candidate = ipv4WithPort.groups["ip"];
    }
  }
  return isIP(candidate) === 0 ? null : candidate;
}

function parseTrustedProxies(raw: string | undefined): Set<string> {
  if (!raw) {
    return new Set();
  }
  const out = new Set<string>();
  for (const part of raw.split(/[,\s]+/u)) {
    const normalized = normalizeIpCandidate(part);
    if (normalized) {
      out.add(normalized);
    }
  }
  return out;
}

export function resolveAuditIp(
  headers: Headers,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const trusted = parseTrustedProxies(env["COMFY_TRUSTED_PROXIES"]);
  if (trusted.size === 0) {
    return "unknown";
  }
  const raw = headers.get("x-forwarded-for");
  if (!raw) {
    return "unknown";
  }
  const entries = raw
    .split(",")
    .map((part) => normalizeIpCandidate(part))
    .filter((part): part is string => part !== null);
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const ip = entries[i];
    if (!ip) {
      continue;
    }
    if (trusted.has(ip)) {
      continue;
    }
    return ip;
  }
  return "unknown";
}
