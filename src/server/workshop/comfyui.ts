/**
 * 工坊 ComfyUI 配置与口型通道辅助（兼容导出面）。
 *
 * 生成链路已收敛到应用任务系统与成片管线：这里不再提供「直投 ComfyUI 工作流
 * 并自轮询结果」的能力（原 `generateImageViaComfyUI` / `submitVideoViaComfyUI` /
 * `runComfyWorkflow` 已退役）。仍保留的是成片口型链路与配置面需要的设置、模板
 * 占位替换、素材上传与 base 探测。
 */
/* sequential-await: 候选 base 逐个探测，命中第一个可用地址即停 */
import { COMFYUI_DEFAULT_PORT, comfyUiBaseUrl, LOOPBACK_HOST } from "~/lib/endpoints";
import { probeBaseOnce } from "~/lib/comfyui/probe";
/* 本文件被 MCP/stdio 通道在纯 Node 宿主加载：出网判据走不带 server-only 的核心。 */
import { safeFetch } from "~/lib/network/outbound-url-core";
import { asRecord } from "~/lib/is-record";

export {
  createSettingsFileMemo,
  DEFAULT_ANIME_NEGATIVE_PROMPT,
  DEFAULT_ANIME_PRESET,
  lipSyncWorkflowTemplate,
  loadSettings,
} from "./comfyui-settings";
export type { ComfySettings, SettingsFileIo } from "./comfyui-settings";
export {
  fetchToBuffer,
  MAX_REMOTE_MEDIA_BYTES,
  outputArtifactUrlFor,
  outputDirForSession,
  readResponseBufferCapped,
  saveComfySettings,
} from "./comfyui-media";
export { lipSyncFallbackNotice, shouldUseLipSyncChannel } from "./comfyui-video-params";
export { substitutePlaceholders } from "./comfyui-template";

let resolvedBase: string | null = null;

/** 网络层失败时复位 base 缓存再把错误抛出去（重新探测交给下一次调用的 `resolveComfyBase`）。 */
function guardNetworkFailure(e: unknown): never {
  if (e instanceof TypeError) {
    resolvedBase = null;
  }
  throw e;
}

/** 解析 ComfyUI base（含端口探测；落 127.0.0.1 避免 localhost→IPv6 解析失败）。存活判据走
 * `~/lib/comfyui/probe` 的 `probeBaseOnce` 唯一口径（**连上即存活**，含 GPU OOM 的 500）。 */
export async function resolveComfyBase(): Promise<string> {
  if (resolvedBase !== null) {
    return resolvedBase;
  }
  const raw = process.env["COMFYUI_BASE"] ?? comfyUiBaseUrl(COMFYUI_DEFAULT_PORT);
  let host: string;
  let port: number;
  try {
    const u = new URL(raw);
    host = u.hostname === "localhost" ? LOOPBACK_HOST : u.hostname;
    port = Number.parseInt(u.port) || COMFYUI_DEFAULT_PORT;
  } catch {
    return raw; /* 探测没法做就不缓存：实例随时可能起来 */
  }
  for (let offset = 0; offset <= 5; offset++) {
    const base = `http://${host}:${port + offset}`;
    if ((await probeBaseOnce(base, 800)) !== null) {
      resolvedBase = base;
      return base;
    }
  }
  /* 探测全落空 ⇒ 不缓存：缓存会把口型上传钉死在一个连不上的地址上。 */
  return raw;
}

/** 复位 ComfyUI base 探测缓存（测试用）。 */
export function resetWorkshopComfyBase(): void {
  resolvedBase = null;
}

/** 上传素材到 ComfyUI 输入目录（成片口型链路喂音频用，不做工作流提交与轮询）。 */
export async function uploadComfyImage(buffer: Buffer, filename: string): Promise<string> {
  const base = await resolveComfyBase();
  const form = new FormData();
  form.append("image", new Blob([new Uint8Array(buffer)]), filename);
  form.append("type", "input");
  try {
    const res = await safeFetch(`${base}/api/upload/image`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(30_000),
      scenario: "llm-upstream",
    });
    if (!res.ok) {
      throw new Error(`ComfyUI 上传失败 (${res.status}): ${await res.text().catch(() => "")}`);
    }
    const raw: unknown = await res.json();
    const name = asRecord(raw)?.["name"];
    if (typeof name !== "string" || name === "") {
      throw new Error("ComfyUI 上传未返回文件名");
    }
    return name;
  } catch (error) {
    guardNetworkFailure(error);
  }
}
