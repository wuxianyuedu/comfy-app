import fs from "node:fs/promises";
import path from "node:path";

import { isPlainRecord } from "~/lib/is-record";
import { PERF_LOG_DIR } from "~/lib/log/log-paths";
import { rejectCrossOriginWrite } from "~/server/lib/same-origin";
import { rejectOverRateLimit } from "~/server/lib/rest-rate-limit";
import { isErrorResponse, readJsonRecord } from "~/server/lib/request-body";

/**
 * 运行时性能采集落点（#5195）：收浏览器端 `PerformanceObserver` 的批次记录，
 * 按行追加到 `log/current/perf/runtime.jsonl`，供 `pnpm perf:report` 汇总。
 *
 * 三个边界：
 * - **同源闸**：写端点统一入口（`rejectCrossOriginWrite`，与其它写路由同一判据）。
 * - **采集开关**：dev 默认开；生产默认关（`COMFYAPP_PERF_COLLECT=1` 显式打开，
 *   客户端侧对应 `NEXT_PUBLIC_PERF_COLLECT=1`）——不把遥测当生产默认行为。
 * - **有界**：单批 ≤ 200 条、每行 ≤ 4KB；形状不符的条目跳过而不是整批报错
 *   （采集是旁路，少一条读数不影响产品）。
 */

/** 允许的记录 kind（与客户端 `PerfRuntimeRecord` 同一套）。 */
const KINDS = new Set(["longtask", "loaf", "slow-event", "slow-resource", "heap", "interaction"]);
const MAX_BATCH = 200;
const MAX_LINE_CHARS = 4096;

/** 本进程的采集文件名（**按次命名**，硬规则 4：日志不得固定名——重启即新文件，
 *  避免残留句柄锁死；同一次运行内稳定，供逐批追加）。模块加载时算一次。 */
const RUN_FILE = `runtime-${new Date().toISOString().slice(0, 19).replaceAll(/[:T]/g, "-")}.jsonl`;

/** 采集是否启用（服务端判据；与客户端 `resolvePerfCollectMode` 同一口径）。 */
function collectEnabled(): boolean {
  if (process.env["COMFYAPP_PERF_COLLECT"] === "1") {
    return true;
  }
  if (process.env["COMFYAPP_PERF_COLLECT"] === "0") {
    return false;
  }
  return process.env.NODE_ENV !== "production";
}

/** 形状过滤：只留 kind 在白名单、带数字时间戳的对象，超长行丢弃。 */
export function sanitizeRecords(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: Array<Record<string, unknown>> = [];
  for (const item of raw.slice(0, MAX_BATCH)) {
    if (!isPlainRecord(item)) {
      continue;
    }
    const record = item;
    if (typeof record["kind"] !== "string" || !KINDS.has(record["kind"])) {
      continue;
    }
    if (typeof record["at"] !== "number" || !Number.isFinite(record["at"])) {
      continue;
    }
    const line = JSON.stringify(record);
    if (line.length > MAX_LINE_CHARS) {
      continue;
    }
    out.push(record);
  }
  return out;
}

export async function POST(req: Request): Promise<Response> {
  const crossOrigin = rejectCrossOriginWrite(req);
  if (crossOrigin !== null) {
    return crossOrigin;
  }

  /* 限流（写端点统一挂载）：性能采样上报，前端按帧段批量发（120 次 / 10s 滑动窗口）。 */
  const limited = rejectOverRateLimit(req, "perf-collect", 120);
  if (limited !== null) {
    return limited;
  }
  if (!collectEnabled()) {
    return Response.json(
      { ok: false, written: 0, reason: "perf-collect-disabled" },
      { status: 404 },
    );
  }
  const body = await readJsonRecord(req);
  if (isErrorResponse(body)) {
    return body;
  }
  const records = sanitizeRecords(body["records"]);
  if (records.length === 0) {
    return Response.json({ ok: true, written: 0 });
  }
  try {
    await fs.mkdir(PERF_LOG_DIR, { recursive: true });
    const file = path.join(PERF_LOG_DIR, RUN_FILE);
    const text = `${records.map((record) => JSON.stringify(record)).join("\n")}\n`;
    await fs.appendFile(file, text, "utf8");
    return Response.json({ ok: true, written: records.length });
  } catch (error) {
    /* 落盘失败也要给客户端一个可读的原因（采集器自己会静默，但排查时不靠猜）。 */
    return Response.json(
      { ok: false, written: 0, reason: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
