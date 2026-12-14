/**
 * `compose-ffmpeg.ts` —— 成片链路的 ffmpeg 这一侧：可用性探测（带 TTL 的负缓存）、
 * stderr 尾部收集器、以及带超时 / 杀进程的唯一执行入口。
 *
 * 从 `compose-film.ts` 拆出（那份已顶到 600 行量级，`composeFilm` 本体与它用的 ffmpeg
 * 原语本就是两件事）。探测缓存是**模块级状态**：`resetFFmpegProbeForTest` 让用例之间
 * 不互相泄漏。
 */
import { spawn } from "node:child_process";

import { withTimeoutResult } from "~/lib/with-timeout";

// ── ffmpeg helpers ─────────────────────────────────────────
let _ffmpegOk: boolean | null = null;
/* ffmpeg 可用性缓存的口径（#4226）：**正结果长期有效**（装了不会自己消失），
 * **负结果带 TTL**——环境是可变的（装 ffmpeg / 修 PATH / 改 FFMPEG_BIN），
 * 「首次没装就永远不可用直到重启」是旧形态的坑。TTL 30s：合成是分钟级动作，
 * 探测 8s 超时 + 30s 窗口内不会造成探测风暴。 */
const FFMPEG_PROBE_TTL_MS = 30_000;
let _ffmpegProbedAt = 0;

/** 只给用例：复位探测缓存（模块级状态不跨用例泄漏）。 */
export function resetFFmpegProbeForTest(): void {
  _ffmpegOk = null;
  _ffmpegProbedAt = 0;
}

export async function isFFmpegAvailable(): Promise<boolean> {
  if (_ffmpegOk !== null && (_ffmpegOk || Date.now() - _ffmpegProbedAt < FFMPEG_PROBE_TTL_MS)) {
    return _ffmpegOk;
  }
  try {
    await runFFmpeg(["-version"], undefined, 8000);
    _ffmpegOk = true;
  } catch {
    _ffmpegOk = false;
  }
  _ffmpegProbedAt = Date.now();
  return _ffmpegOk;
}

/** stderr 的**尾部**收集器（#4228）：异常 ffmpeg（坏片循环告警）可以输出 GB 级
 *  stderr，字符串无界增长会顶到 OOM。**保留尾部**——ffmpeg 的结论在最后几行，
 *  progress 刷屏在前。分片淘汰（shift 最旧）而不是每次 slice(-N)，摊销后近似
 *  O(n)。独立成纯助手：上限语义可单测（runFFmpeg 本体要 spawn 真进程）。
 *  上限 256K 与 cnb-cli.ts 同档。 */
export function createStderrTailSink(maxChars = 256 * 1024): {
  sink: (chunk: Buffer) => void;
  text: () => string;
} {
  const parts: Array<string> = [];
  let total = 0;
  return {
    sink: (chunk: Buffer) => {
      const text = chunk.toString();
      parts.push(text);
      total += text.length;
      while (total > maxChars) {
        const dropped = parts.shift();
        if (dropped === undefined) {
          break;
        }
        total -= dropped.length;
      }
    },
    text: () => parts.join(""),
  };
}

export async function runFFmpeg(
  args: Array<string>,
  cwd?: string,
  timeout = 120_000,
): Promise<{ code: number; stderr: string }> {
  const bin = process.env.FFMPEG_BIN ?? "ffmpeg";
  const cp = spawn(/*turbopackIgnore: true*/ bin, args, { cwd });
  const stderrSink = createStderrTailSink();
  cp.stderr.on("data", stderrSink.sink);
  return withTimeoutResult(
    new Promise<{ code: number; stderr: string }>((resolve) => {
      cp.on("close", (code) => {
        resolve({ code: code ?? -1, stderr: stderrSink.text() });
      });
      cp.on("error", () => {
        resolve({ code: -2, stderr: "spawn error" });
      });
    }),
    timeout,
    /* 超时不是「一种结果」而是「放弃等待」：`code: -1` + `"timeout"` 是调用处
     * 一直在判的哨兵值，故走 `withTimeoutResult`（不给异常）；
     * `onTimeout` 里杀掉子进程 —— 放弃等待之后进程还占着 GPU 才是真问题。 */
    { code: -1, stderr: "timeout" },
    { onTimeout: () => cp.kill("SIGKILL") },
  );
}
