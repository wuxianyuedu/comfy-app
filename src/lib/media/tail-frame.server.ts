/**
 * 尾帧抽帧的共享核（纯 Node，stdio 宿主可加载）。
 *
 * 应用内成片管线在 `src/server/film/tail-frame.ts` 消费这里：它带
 * `server-only` 守卫（产物地址映射），工坊 / MCP 通道加载不了，但抽帧的
 * 参数与执行只能有一份 —— 判据（`-sseof -0.15` 单帧高质量）与 ffmpeg
 * 调用口径都收在本文件，两侧各自只保留地址解析。
 */
import { spawn } from "node:child_process";

/** ffmpeg 抽最后一帧的参数（纯函数，便于用例钉住形状）。 */
export function tailFrameArgs(clip: string, out: string): Array<string> {
  return ["-y", "-sseof", "-0.15", "-i", clip, "-frames:v", "1", "-q:v", "2", out];
}

/** ffmpeg 抽指定时间点一帧的参数（表演参考取中段代表帧等；纯函数同判据一份）。 */
export function midFrameArgs(clip: string, out: string, seconds: number): Array<string> {
  const offset = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  return ["-y", "-ss", String(offset), "-i", clip, "-frames:v", "1", "-q:v", "2", out];
}

/** 跑一次抽帧 ffmpeg，返回退出码；起不来（ffmpeg 不在）按失败码 -1 计。 */
export async function runFrameFfmpeg(args: Array<string>): Promise<number> {
  const bin = process.env.FFMPEG_BIN ?? "ffmpeg";
  return new Promise((resolve) => {
    const cp = spawn(/*turbopackIgnore: true*/ bin, args, { stdio: "ignore" });
    cp.on("error", () => {
      resolve(-1);
    });
    cp.on("close", (code) => {
      resolve(code ?? -1);
    });
  });
}

/** 从本地片段文件抽尾帧到 outPath；ffmpeg 失败 ⇒ false。 */
export async function extractTailFrame(clipPath: string, outPath: string): Promise<boolean> {
  return (await runFrameFfmpeg(tailFrameArgs(clipPath, outPath))) === 0;
}
