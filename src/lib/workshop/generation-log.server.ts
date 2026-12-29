/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// ── 工坊生成执行日志：服务端落盘 / 读取（规范 17 §17.2 服务端网络层）──
// 条目形状与归一化在 ./generation-log（纯函数）；本文件只做 fs 编排：
//   · append：按天追加 JSONL（log/workshop/generation-YYYY-MM-DD.log，
//     自然按天轮转，避免单一固定名文件被长持句柄锁死——AGENTS 硬规则 4）；
//   · read：按文件名倒序回溯，收集指定环节最近 limit 条（时间正序返回）。
// 写入失败绝不抛给调用方——执行日志是辅助通道，不能把生成流程带崩。

import { clampInt } from "~/lib/clamp";
import { tailWindow } from "~/lib/page-window";
import { errorText } from "~/lib/error-message";
import { isRecord } from "~/lib/is-record";

import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { createLogger } from "~/lib/core/logger";
import { WORKSHOP_LOG_DIR } from "~/lib/log/log-paths";
import {
  generationLogFileName,
  normalizeGenerationLogEntry,
  type GenerationLogEntry,
  type GenerationLogStage,
} from "./generation-log";

const log = createLogger("workshop:logs");

/** 当天的工坊提取日志文件路径（与 appendGenerationLogs 同一文件名规则）。 */
export function workshopGenerationLogPath(day: Date = new Date()): string {
  return path.join(WORKSHOP_LOG_DIR, generationLogFileName(day));
}

/** 给回包用的日志指针：相对工作目录时用正斜杠，否则给绝对路径。 */
export function workshopGenerationLogPointer(day: Date = new Date()): string {
  const file = workshopGenerationLogPath(day);
  const relative = path.relative(process.cwd(), file);
  return relative !== "" && !relative.startsWith("..") ? relative.replaceAll("\\", "/") : file;
}

/** 解析单行 JSONL；坏行 / 非对象 / 非本环节一律返回 null（坏行跳过，不影响其余日志）。 */
function parseGenerationLogLine(
  trimmed: string,
  stage: GenerationLogStage,
): GenerationLogEntry | null {
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isRecord(parsed)) {
      return null;
    }
    const raw = parsed;
    // 行内 stage 由 append 写入；不匹配的环节直接跳过
    if (raw["stage"] !== stage) {
      return null;
    }
    return normalizeGenerationLogEntry(raw);
  } catch {
    return null;
  }
}

/** 追加一批执行日志（调用方已按环节分组）；失败仅 warn，不抛出。 */
export async function appendGenerationLogs(
  stage: GenerationLogStage,
  entries: Array<unknown>,
): Promise<number> {
  const lines: Array<string> = [];
  for (const raw of entries) {
    const entry = normalizeGenerationLogEntry(raw);
    if (entry) {
      lines.push(JSON.stringify({ stage, ...entry }));
    }
  }
  if (lines.length === 0) {
    return 0;
  }
  try {
    const file = path.join(WORKSHOP_LOG_DIR, generationLogFileName(new Date()));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.appendFile(file, `${lines.join("\n")}\n`, "utf8");
    return lines.length;
  } catch (error) {
    // 走唯一日志通道（pino）：脱敏 + ERROR/WARN 镜像进面板可见的 app-runtime。
    log.warn("[workshop-logs] 执行日志落盘失败（不影响生成）", {
      /* 与 `errorText` 同一口径：`String(e)` 对非 Error 抛值产出
       * `[object Object]`，排查时看不出发生了什么。 */
      err: errorText(error, "写入失败"),
    });
    return 0;
  }
}

/** 读取指定环节最近的执行日志（跨天回溯，时间正序）。读取失败返回空数组。 */
export async function readGenerationLogs(
  stage: GenerationLogStage,
  limit: number,
): Promise<Array<GenerationLogEntry>> {
  const capped = clampInt(Math.floor(limit) || 100, 1, 500, { mode: "trunc" });
  try {
    const names = (await fs.readdir(WORKSHOP_LOG_DIR))
      .filter((n) => /^generation-\d{4}-\d{2}-\d{2}\.log$/.test(n))
      .sort()
      .reverse();
    const collected: Array<GenerationLogEntry> = [];
    for (const name of names) {
      let text: string;
      try {
        text = await fs.readFile(path.join(WORKSHOP_LOG_DIR, name), "utf8");
      } catch {
        continue; // 文件恰被轮转/锁住：跳过该天，继续回溯
      }
      for (const line of text.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) {
          continue;
        }
        const entry = parseGenerationLogLine(trimmed, stage);
        if (entry) {
          collected.push(entry);
        }
      }
      if (collected.length >= capped) {
        break;
      } // 已够最近 limit 条，不再回溯更早的天
    }
    // 文件按新→旧遍历，collected 前段是新条目：取末尾 capped 条即「最近 limit 条」，
    // 并保持时间正序返回
    return tailWindow(collected, capped);
  } catch {
    return [];
  }
}
