import { isPlainRecord } from "~/lib/is-record";
import { createLogger } from "~/lib/core/logger";
import { rejectCrossOriginWrite } from "~/server/lib/same-origin";
import { rejectOverRateLimit } from "~/server/lib/rest-rate-limit";

/**
 * CSP 违规上报接收端点 —— `next.config.js` 里 `report-uri` 的落点（security 台账
 * C6 的硬化项之一）。
 *
 * 三个边界：
 * - **永不把错误丢回页面**：上报是旁路，浏览器不看响应体；坏 payload / 空 body
 *   一律 204，不制造额外错误日志噪音。
 * - **有界**：只读前 8 KB、只记白名单字段、每个字段截断 —— 防止被借道把超大
 *   payload 塞进日志。
 * - **与其它写端点同一套闸**：同源闸（`rejectCrossOriginWrite`）+ 限流
 *   （`rejectOverRateLimit`，与 perf 采集同一份实现）。
 *
 * 为什么违规写应用日志、而不新建 `log/current/security/` 分区：日志布局是 Node 与
 * Rust 两侧同形的常量（`src/lib/log/log-paths.ts` ⇄ `shell_launch.rs`，判据
 * `tests/log-run-layout.test.ts`），为一个旁路事件新开分区要把两侧与判据一起改；
 * 走应用日志通道已满足「失败路径有日志 + 面板可见」。
 */

const logger = createLogger("csp-report");

/** 单次上报最多读这么多字符（规范上 CSP 上报都很小，超出的部分是攻击面）。 */
const MAX_PAYLOAD_CHARS = 8192;
/** 单字段最长保留字符数（URI / 指令串足够，避免日志行被拉长）。 */
const FIELD_MAX_CHARS = 512;

/** 取一个白名单字符串字段（缺失或非字符串回 `null`，超长截断）。 */
function pickString(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  return typeof value === "string" && value !== "" ? value.slice(0, FIELD_MAX_CHARS) : null;
}

/**
 * 从两种上报形状里取第一条违规：
 * - `{"csp-report": {...}}` —— `report-uri` 的经典形状（本仓启用的是这一种）；
 * - `[{ "type": "csp-violation", "body": {...} }]` —— Reporting API 的批量形状
 *   （留着兼容：将来若换成 `report-to`，这个端点不用改）。
 */
export function extractViolation(payload: unknown): Record<string, unknown> | null {
  if (Array.isArray(payload)) {
    for (const item of payload) {
      if (!isPlainRecord(item)) {
        continue;
      }
      const body = item["body"];
      if (isPlainRecord(body)) {
        return body;
      }
    }
    return null;
  }
  if (isPlainRecord(payload)) {
    const nested = payload["csp-report"];
    return isPlainRecord(nested) ? nested : null;
  }
  return null;
}

export async function POST(req: Request): Promise<Response> {
  const crossOrigin = rejectCrossOriginWrite(req);
  if (crossOrigin !== null) {
    return crossOrigin;
  }
  /* 限流（写端点统一挂载）：CSP 违规按页面上限放出，60 次 / 10s 足够，
   * 超过就丢 —— 上报丢一条不影响任何产品行为。 */
  const limited = rejectOverRateLimit(req, "csp-report", 60);
  if (limited !== null) {
    return limited;
  }

  /* 读失败（连接中断 / 超长 body）按「没有上报」处理：CSP 上报是旁路，
   * 它自己的传输错误不该变成页面侧可见的问题，也不该写红日志。 */
  let text: string;
  try {
    text = (await req.text()).slice(0, MAX_PAYLOAD_CHARS);
  } catch {
    return new Response(null, { status: 204 });
  }

  let payload: unknown;
  try {
    payload = text === "" ? null : JSON.parse(text);
  } catch {
    /* 浏览器发来的不是合法 JSON：忽略这条上报。这里刻意不写日志 ——
     * 能触发它的只有坏客户端，写下来只是噪音。
     * catch-ignore: CSP 上报是旁路，坏 JSON 只来自坏客户端，写日志只会制造噪音 */
    payload = null;
  }

  const violation = payload === null ? null : extractViolation(payload);
  if (violation === null) {
    return new Response(null, { status: 204 });
  }

  logger.warn("CSP 违规上报", {
    documentUri: pickString(violation, "document-uri"),
    violatedDirective:
      pickString(violation, "violated-directive") ?? pickString(violation, "effective-directive"),
    blockedUri: pickString(violation, "blocked-uri"),
    sourceFile: pickString(violation, "source-file"),
    lineNumber: pickString(violation, "line-number"),
  });
  return new Response(null, { status: 204 });
}
