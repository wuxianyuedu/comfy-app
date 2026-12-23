/**
 * SQLite 慢查询落盘（服务端拆件，ISSUE #5389）。
 *
 * 只做一件事：把 `DbSlowQueryRecord` 按行追加到 `PERF_LOG_DIR` 下按次命名的
 * jsonl 文件。纯函数在 `slow-query.ts`（可 client 侧 import），这里放 node:fs
 * IO，因此用 `.server.ts` 后缀（§18.4 第二类）。
 *
 * 采集是旁路：任何写盘失败都吞掉，不影响查询本身。按次命名避免固定名被残留
 * 句柄锁死（硬规则 4）；归档随 `log/current/` 整包进 `log/runs/`（规范 §4）。
 */
import fs from "node:fs";
import path from "node:path";

import { PERF_LOG_DIR } from "~/lib/log/log-paths";
import type { DbSlowQueryRecord } from "~/lib/perf/slow-query";

/** 单次写入允许的最大文件大小（超出后本进程不再追加，避免无界增长）。 */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** 本文件名（按次命名，模块加载时算一次）：同一进程内稳定，重启即新文件。 */
export function dbSlowLogFileName(now: Date = new Date()): string {
  const stamp = now.toISOString().slice(0, 19).replaceAll(/[:T]/g, "-");
  return `db-slow-${stamp}.jsonl`;
}

/** 写入目标（可注入以便测试，不测真实磁盘）。 */
export type SlowQuerySink = {
  appendLine(file: string, line: string): void;
};

/** 默认落盘实现：追加一行，创建目录；失败由调用方吞掉。 */
export const fileSink: SlowQuerySink = {
  appendLine(file, line) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      if (fs.existsSync(file) && fs.statSync(file).size >= MAX_FILE_BYTES) {
        return;
      }
    } catch {
      /* catch-ignore: stat 失败不阻断追加 */
    }
    fs.appendFileSync(file, `${line}\n`, "utf8");
  },
};

/**
 * 建一个慢查询 logger：超过阈值的记录才写盘；每次写入都独立 try/catch。
 * @param opts.thresholdMs 判定阈值，小于该值不记
 * @param opts.isEnabled 采集开关（dev 默认开、生产可显式开）
 * @param opts.sink 写目标，默认落 `PERF_LOG_DIR`
 * @param opts.now 时间源（注入以便测试）
 */
export function createDbSlowQueryLogger(opts: {
  isEnabled: boolean;
  now?: () => Date;
  sink?: SlowQuerySink;
  thresholdMs: number;
}) {
  const sink = opts.sink ?? fileSink;
  const now = opts.now ?? (() => new Date());
  const file = path.join(PERF_LOG_DIR, dbSlowLogFileName(now()));

  return (record: DbSlowQueryRecord): void => {
    if (!opts.isEnabled || record.durationMs < opts.thresholdMs) {
      return;
    }
    try {
      sink.appendLine(file, JSON.stringify(record));
    } catch {
      /* catch-ignore: 采集是旁路：写失败只少一条读数，绝不影响查询本身 */
    }
  };
}
