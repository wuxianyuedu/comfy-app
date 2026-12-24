// ── 跨镜尾帧接力（工坊 / MCP 链路，纯 Node）───────────────────────
// 把「上一镜的片段」抽出尾帧当本镜首帧：片段引用先落成本地文件
// （file:// / 绝对路径直接用，data:/https 经 resolveMediaDataUrl 内联后暂存），
// 再用与成片管线同源的抽帧核（`~/lib/media/tail-frame.server`）抽帧，回 JPEG data URL。
// 任何一步失败都返回 null —— 调用方回落定稿首帧，不静默也不阻断。

import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { toBase64, parseDataUrl, wrapBase64 } from "~/lib/media/data-url";
import { extractTailFrame } from "~/lib/media/tail-frame.server";
import { resolveMediaDataUrl } from "./api-channel";

/** 片段的本地直读路径：comfyui 通道落盘的 `file://`（comfyui.ts 的写出约定）
 *  与 Windows 盘符 / POSIX 绝对路径；其余（data:、https）返回 null 走内联暂存。 */
function localClipPath(ref: string): string | null {
  if (ref.startsWith("file://")) {
    return ref.slice("file://".length);
  }
  if (/^[a-zA-Z]:[\\/]/.test(ref) || ref.startsWith("/")) {
    return ref;
  }
  return null;
}

/** 把片段引用变成 ffmpeg 可读的本地文件；远端体积受 resolveMediaDataUrl 的
 *  内联上限约束（超限 ⇒ null，按「抽帧失败」回落）。 */
async function materializeClip(ref: string, dir: string): Promise<string | null> {
  const local = localClipPath(ref);
  if (local !== null) {
    return local;
  }
  try {
    const parsed = parseDataUrl(await resolveMediaDataUrl(ref));
    if (parsed === null) {
      return null;
    }
    const buf = Buffer.from(parsed.base64, "base64");
    if (buf.length === 0) {
      return null;
    }
    const out = path.join(dir, "clip.src");
    await fs.writeFile(out, buf);
    return out;
  } catch {
    return null;
  }
}

/** 抽上一镜片段的尾帧，返回可当本镜首帧的 JPEG data URL；
 *  无片段 / ffmpeg 不在 / 解码失败一律 null（调用方回落定稿首帧）。 */
export async function extractRelayFrameDataUrl(clipRef: string): Promise<string | null> {
  if (clipRef === "" || clipRef.startsWith("task:")) {
    return null;
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "workshop-tail-"));
  try {
    const clip = await materializeClip(clipRef, dir);
    if (clip === null) {
      return null;
    }
    const out = path.join(dir, "tail.jpg");
    if (!(await extractTailFrame(clip, out))) {
      return null;
    }
    return wrapBase64(toBase64(await fs.readFile(out)), "image/jpeg");
  } catch {
    return null;
  } finally {
    await fs.rm(dir, { force: true, recursive: true }).catch(() => undefined);
  }
}
