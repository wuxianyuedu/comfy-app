// ── Workshop MCP 本地 ComfyUI 通道 ──────────────────────────────
// 不依赖 Next/rpc 的 SSE 链路（那套依赖浏览器与 server-only），直接调本地 ComfyUI HTTP API：
// /api/prompt → /api/history → /api/view。工作流为「API 格式」图（节点平铺），默认内置一个
// 模型无关的 SDXL txt2img；视频(i2v)与自定义图走 data/workshop-comfy-settings.json 模板，
// 支持 {{prompt}}/{{negative}}/{{image}} 占位替换，从而与任意已安装模型解耦。
import { randomUUID } from "node:crypto";

import { COMFYUI_DEFAULT_PORT, comfyUiBaseUrl, LOOPBACK_HOST } from "~/lib/endpoints";
import { probeBaseOnce } from "~/lib/comfyui/probe";
import { safeFileNameSegment } from "~/lib/safe-name";
import { sleep } from "~/lib/with-timeout";
/* 本文件被 MCP/stdio 通道在纯 Node 宿主加载：出网判据走不带 server-only 的核心。 */
import { safeFetch } from "~/lib/network/outbound-url-core";
import { promises as fs } from "node:fs";
import path from "node:path";

import { asRecord } from "~/lib/is-record";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import {
  DEFAULT_SIZE_SPEC,
  sizeSpecDims,
  type SizePresetTable,
  type SizeSpec,
} from "~/lib/media/size-presets";

/* #6444 拆件：设置层住 `-settings`、媒体层住 `-media`；本文件留网络层与工作流/运行层，
 * 并按原路径转出设置层与媒体层的公开符号（`~/server/workshop/comfyui` 导入面零改动）。 */
import { isComfyNodeOutput, isComfyPromptResult, loadSettings } from "./comfyui-settings";
import type { ComfyPromptResult } from "./comfyui-settings";
import { fetchToBuffer, outputDirForSession } from "./comfyui-media";

export { isComfyNodeOutput, isComfyPromptResult, loadSettings };
export { createSettingsFileMemo, lipSyncWorkflowTemplate } from "./comfyui-settings";
export type { ComfyPromptResult };
export type { ComfySettings, SettingsFileIo } from "./comfyui-settings";
export { fetchToBuffer, outputDirForSession };
export {
  MAX_REMOTE_MEDIA_BYTES,
  readResponseBufferCapped,
  saveComfySettings,
} from "./comfyui-media";

let resolvedBase: string | null = null;

function isNetworkFailure(e: unknown): boolean {
  return e instanceof TypeError;
}

/** 网络层失败时复位 base 缓存再把错误抛出去（重新探测交给下一次调用的
 * `resolveComfyBase` —— 本模块的调用链里它是每个提交 / 上传动作的第一跳）。 */
function guardNetworkFailure(e: unknown): never {
  if (isNetworkFailure(e)) {
    resetWorkshopComfyBase();
  }
  throw e;
}

/** 解析 ComfyUI base（含端口探测；落 127.0.0.1 避免 localhost→IPv6 解析失败）。存活判据走
 * `~/lib/comfyui/probe` 的 `probeBaseOnce` 唯一口径（**连上即存活**，含 GPU OOM 的 500，#685）——
 * 此前这里自己判 `r.ok`，与设置页单点探测分叉：同一实例一边判活、这边判死。`probe.ts` 是零依赖
 * 叶子（只有 fetch + 地址拼接），本模块是纯 Node 宿主（MCP），import 安全。 */
export async function resolveComfyBase(): Promise<string> {
  if (resolvedBase !== null) {
    return resolvedBase;
  }
  const raw = process.env.COMFYUI_BASE ?? comfyUiBaseUrl(COMFYUI_DEFAULT_PORT);
  let host;
  let port;
  try {
    const u = new URL(raw);
    host = u.hostname === "localhost" ? LOOPBACK_HOST : u.hostname;
    port = Number.parseInt(u.port) || COMFYUI_DEFAULT_PORT;
  } catch {
    return raw; /* 探测没法做就不缓存：实例随时可能起来（与 client.ts 同一句语义） */
  }
  for (let offset = 0; offset <= 5; offset++) {
    const base = `http://${host}:${port + offset}`;
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    if ((await probeBaseOnce(base, 800)) !== null) {
      resolvedBase = base;
      return base;
    }
  }
  /* 探测全落空 ⇒ **不缓存**：缓存会把通道在进程生命周期里钉死在一个连不上的
   * 地址上（client.ts 那侧的注释原文：「谁都没应答」不缓存 —— 实例随时可能起来）。
   * 此前这里 `resolvedBase = raw`，探空结果同样首读即定终身（ISSUE #2194）。 */
  return raw;
}

function comfyBase(): string {
  return resolvedBase ?? process.env.COMFYUI_BASE ?? comfyUiBaseUrl(COMFYUI_DEFAULT_PORT);
}

export async function postComfyPrompt(prompt: unknown): Promise<ComfyPromptResult> {
  const base = await resolveComfyBase();
  try {
    const res = await safeFetch(`${base}/api/prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, client_id: randomUUID() }),
      signal: AbortSignal.timeout(30_000),
      scenario: "llm-upstream",
    });
    if (!res.ok) {
      throw new Error(
        `ComfyUI /api/prompt 失败 (${res.status}): ${await res.text().catch(() => "")}`,
      );
    }
    const raw: unknown = await res.json();
    return isComfyPromptResult(raw) ? raw : {};
  } catch (error) {
    guardNetworkFailure(error);
  }
}

export async function getComfyHistory(promptId: string): Promise<Record<string, unknown>> {
  const base = comfyBase();
  try {
    const res = await safeFetch(`${base}/api/history/${promptId}`, {
      signal: AbortSignal.timeout(30_000),
      scenario: "llm-upstream",
    });
    if (!res.ok) {
      throw new Error(`ComfyUI /api/history 失败 (${res.status})`);
    }
    const raw: unknown = await res.json();
    return asRecord(raw) ?? {};
  } catch (error) {
    guardNetworkFailure(error);
  }
}

export async function getComfyView(
  filename: string,
  subfolder: string,
  type: string,
): Promise<Buffer> {
  const base = comfyBase();
  const url = new URL(`${base}/api/view`);
  url.searchParams.set("filename", filename);
  url.searchParams.set("subfolder", subfolder);
  url.searchParams.set("type", type);
  try {
    const res = await safeFetch(url.toString(), {
      signal: AbortSignal.timeout(60_000),
      scenario: "llm-upstream",
    });
    if (!res.ok) {
      throw new Error(`ComfyUI /api/view 失败 (${res.status})`);
    }
    return Buffer.from(await res.arrayBuffer());
  } catch (error) {
    guardNetworkFailure(error);
  }
}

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
    const name = asRecord(raw)?.name;
    if (typeof name !== "string" || name === "") {
      throw new Error("ComfyUI 上传未返回文件名");
    }
    return name;
  } catch (error) {
    guardNetworkFailure(error);
  }
}

/** 解析某工坊会话（项目）的产出目录：data/workshop-outputs/{safeSessionId}。
 *  sessionId 为空时退回公共根目录（兼容无项目历史调用）。 */
export function resetWorkshopComfyBase(): void {
  resolvedBase = null;
}
/** 尺寸表达 → 内置 SDXL 图的宽高。
 *
 *  服务端也吃同一套尺寸表达（比例 + 分辨率 / 比例 + 百万像素 + 倍数，见
 *  `lib/size-presets`）：缺省按图片场景的默认档（3:4 1k），不写像素字面量。
 *  查表用**生效的那份**（ISSUE #3972）：`table` 缺省才是编译进包的默认快照，
 *  调用方（`generateImageViaComfyUI`）先 `loadSizePresetTable()` 现读 ——
 *  设置里改过的表在 comfyui 通道真的生效。 */
export function sizeDimsForImage(
  spec?: SizeSpec,
  table?: SizePresetTable,
): {
  height: number;
  width: number;
} {
  return sizeSpecDims(spec ?? DEFAULT_SIZE_SPEC, "image", table);
}

/** 模型无关的默认 SDXL txt2img 图（SaveImage 输出，供 /api/view 取回）。 */
export function buildTxt2ImgWorkflow(input: {
  checkpoint?: string;
  negative?: string;
  prompt: string;
  seed?: number;
  size?: SizeSpec;
  /** 生效的尺寸表（ISSUE #3972）：宽高按它查，不再用编译进包的默认快照。 */
  table?: SizePresetTable;
}): unknown {
  const ckpt =
    input.checkpoint ??
    loadSettings().checkpoint ??
    process.env.WORKSHOP_COMFYUI_CHECKPOINT ??
    "sd_xl_base_1.0.safetensors";
  const { width, height } = sizeDimsForImage(input.size, input.table);
  return {
    "3": {
      class_type: "KSampler",
      inputs: {
        seed: input.seed ?? 0,
        steps: 25,
        cfg: 7,
        sampler_name: "euler",
        scheduler: "normal",
        denoise: 1,
        model: ["4", 0],
        positive: ["6", 0],
        negative: ["7", 0],
      },
    },
    "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: ckpt } },
    "5": {
      class_type: "EmptyLatentImage",
      inputs: { width, height, batch_size: 1 },
    },
    "6": {
      class_type: "CLIPTextEncode",
      inputs: { text: input.prompt, clip: ["4", 1] },
    },
    "7": {
      class_type: "CLIPTextEncode",
      inputs: { text: input.negative ?? "", clip: ["4", 1] },
    },
    "8": {
      class_type: "VAEDecode",
      inputs: { samples: ["3", 0], vae: ["4", 2] },
    },
    "9": {
      class_type: "SaveImage",
      inputs: { images: ["8", 0], filename_prefix: "workshop" },
    },
  };
}

/** 把模板里的占位符替换为实际值。
 *
 *  先解析成结构、再对**字符串值**做替换：此前在 JSON.stringify 的文本上做裸字符串手术，
 *  prompt / negative 里带引号、反斜杠或换行时会产出非法 JSON。占位符位于 ComfyUI API
 *  图节点的字符串字段内，按值遍历替换与原口径同范围（整树）。 */
export function substitutePlaceholders(
  template: unknown,
  vars: {
    audio?: string;
    height?: number;
    image?: string;
    images?: Array<string>;
    negative?: string;
    prompt: string;
    width?: number;
  },
): unknown {
  let parsed: unknown = template;
  if (typeof template === "string") {
    try {
      parsed = JSON.parse(template);
    } catch {
      throw new Error("工作流模板不是合法 JSON：请重新导入该模板");
    }
  }
  return substituteInValue(parsed, vars);
}

/** 深度遍历：字符串值做占位替换，数组 / 对象递归，其余原样返回。 */
function substituteInValue(
  value: unknown,
  vars: {
    audio?: string;
    height?: number;
    image?: string;
    images?: Array<string>;
    negative?: string;
    prompt: string;
    width?: number;
  },
): unknown {
  if (typeof value === "string") {
    let out = value.split("{{prompt}}").join(vars.prompt);
    out = out.split("{{negative}}").join(vars.negative ?? "");
    out = out.split("{{image}}").join(vars.image ?? vars.images?.[0] ?? "");
    out = out.split("{{audio}}").join(vars.audio ?? "");
    out = out.split("{{width}}").join(vars.width === undefined ? "" : String(vars.width));
    out = out.split("{{height}}").join(vars.height === undefined ? "" : String(vars.height));
    if (vars.images) {
      for (let i = 0; i < vars.images.length; i++) {
        out = out.split(`{{image${i + 1}}}`).join(vars.images[i] ?? "");
      }
    }
    return out;
  }
  if (Array.isArray(value)) {
    return value.map((item) => substituteInValue(item, vars));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, substituteInValue(item, vars)]),
    );
  }
  return value;
}

export type ComfyRunResult = {
  files: Array<string>;
};

/**
 * 提交工作流、轮询历史、取回输出并落盘到 data/workshop-outputs[/{sessionId}]。
 * 返回 file:// 绝对路径数组（图片来自 images，视频来自 gifs）。
 */
export async function runComfyWorkflow(
  workflow: unknown,
  opts?: { sessionId?: string },
): Promise<ComfyRunResult> {
  const posted = await postComfyPrompt(workflow);
  const promptId = posted.prompt_id;
  if (promptId === undefined || promptId === "") {
    throw new Error(`ComfyUI 未返回 prompt_id：${JSON.stringify(posted)}`);
  }

  const deadline = Date.now() + 10 * 60_000;
  let history: Record<string, unknown> = {};
  let timedOut = true;
  while (Date.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    history = await getComfyHistory(promptId).catch(() => ({}));
    const entry = asRecord(history[promptId]);
    const status = asRecord(entry?.status);
    const done = status?.completed === true || status?.status_str === "success";
    const failed = status?.status_str === "error";
    if (done || failed) {
      timedOut = false;
      break;
    }
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    await sleep(1500);
  }

  if (timedOut) {
    /* 超时 ≠ 完成：原先把「10 分钟没等到」落进「完成但没有输出文件」的失败分支，
     * 排障方向全错。这里单独报错；不调 /api/interrupt —— 该接口不区分 prompt，
     * 会误伤应用正在跑的任务（本 MCP 通道与应用不共享同一执行栈）。 */
    throw new Error(
      `ComfyUI 任务 10 分钟仍未等到结果（prompt ${promptId}）——请确认工作流规模 / 模型加载或 ComfyUI 负载后重试`,
    );
  }

  const entry = asRecord(history[promptId]);
  const outputs: Record<string, unknown> = asRecord(entry?.outputs) ?? {};
  const files: Array<string> = [];
  const outDir = outputDirForSession(opts?.sessionId);
  await fs.mkdir(outDir, { recursive: true });
  for (const nodeOut of Object.values(outputs)) {
    const items = isComfyNodeOutput(nodeOut)
      ? [...(nodeOut.images ?? []), ...(nodeOut.gifs ?? [])]
      : [];
    for (const item of items) {
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      const buf = await getComfyView(item.filename, item.subfolder, item.type);
      const outName = `comfy-${promptId}-${files.length}-${item.filename}`;
      const outPath = path.join(outDir, safeFileNameSegment(outName));
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      await fs.writeFile(outPath, buf);
      files.push(`file://${outPath}`);
    }
  }
  if (files.length === 0) {
    throw new Error("ComfyUI 任务完成但没有输出文件");
  }
  return { files };
}

/**
 * 生成图（comfyui 通道）：有自定义 imageWorkflow 模板则用模板，否则用默认 SDXL 图。
 */
export async function generateImageViaComfyUI(input: {
  negative?: string;
  prompt: string;
  referenceImages?: Array<string>;
  sessionId?: string;
  /** 尺寸表达（比例 + 分辨率 / 比例 + 百万像素 + 倍数）；缺省走图片场景默认档。 */
  size?: SizeSpec;
}): Promise<string> {
  const settings = loadSettings();
  /* 生效的尺寸表现读磁盘：设置里改过的表、随代码更新过的项目
   * 默认，都在这份里 —— 宽高换算与界面同源。 */
  const sizeTable = await loadSizePresetTable();
  const dims = sizeDimsForImage(input.size, sizeTable);
  let workflow: unknown;
  if (settings.imageWorkflow !== undefined && settings.imageWorkflow !== null) {
    const images: Array<string> = [];
    for (const ref of input.referenceImages ?? []) {
      if (!ref) continue;
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      const buf = await fetchToBuffer(ref);
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      images.push(await uploadComfyImage(buf, `workshop-ref-${randomUUID().slice(0, 8)}.png`));
    }
    workflow = substitutePlaceholders(settings.imageWorkflow, {
      prompt: input.prompt,
      negative: input.negative,
      image: images[0],
      images,
      width: dims.width,
      height: dims.height,
    });
  } else {
    workflow = buildTxt2ImgWorkflow({
      prompt: input.prompt,
      negative: input.negative,
      size: input.size,
      table: sizeTable,
    });
  }
  const { files } = await runComfyWorkflow(workflow, {
    sessionId: input.sessionId,
  });
  return files[0] ?? "";
}

/**
 * 生成视频（comfyui 通道）：需要 i2v 工作流模板（data/workshop-comfy-settings.json
 * 的 videoWorkflow，含 {{prompt}}/{{negative}}/{{image}} 占位）。无模板则明确报错，
 * 因为 i2v 依赖具体模型，无法内置通用图。
 */
/**
 * 口型通道选择判据（ISSUE #6262，纯函数）：镜头有对白音轨 **且** 配了口型工作流才走口型通道；
 * 缺任一项回落常规图生视频。口径同「缺模型落没量到」——不冒充已同步，也不凭空生成。
 */
export function shouldUseLipSyncChannel(input: {
  hasAudio: boolean;
  hasLipSyncWorkflow: boolean;
}): boolean {
  return input.hasAudio === true && input.hasLipSyncWorkflow === true;
}

/**
 * 有对白但没配口型工作流时的**可见回落读数**（ISSUE #6262）：不阻断生成，
 * 但必须能指到「这一镜的嘴没被音频驱动」。没有对白 / 配了工作流 ⇒ `null`。
 */
export function lipSyncFallbackNotice(input: {
  hasAudio: boolean;
  hasLipSyncWorkflow: boolean;
}): string | null {
  if (input.hasAudio !== true || input.hasLipSyncWorkflow === true) {
    return null;
  }
  return "本镜有对白音轨，但未配置 lipSyncWorkflow ⇒ 本镜回落图生视频，口型未同步；在 data/workshop-comfy-settings.json 配置含 {{audio}} 的口型工作流后重出即可。";
}

export async function submitVideoViaComfyUI(input: {
  audioDataUrl?: string;
  imageDataUrl?: string;
  negative?: string;
  prompt: string;
  sessionId?: string;
}): Promise<{ lipSyncFallback?: string; url?: string; via?: "lipSync" | "i2v" }> {
  const settings = loadSettings();
  /* 口型通道选择判据（ISSUE #6262）：镜头有对白音轨 + 配了口型工作流才走口型通道；
   * 缺一即回落常规图生视频（口径同「缺模型落没量到」，不冒充已同步）。 */
  const hasAudio = input.audioDataUrl !== undefined && input.audioDataUrl !== "";
  const hasLipSyncWorkflow =
    settings.lipSyncWorkflow !== undefined && settings.lipSyncWorkflow !== null;
  const useLipSync = shouldUseLipSyncChannel({ hasAudio, hasLipSyncWorkflow });
  const fallback = lipSyncFallbackNotice({ hasAudio, hasLipSyncWorkflow });
  const template = useLipSync ? settings.lipSyncWorkflow : settings.videoWorkflow;
  if (template === undefined || template === null) {
    throw new Error(
      useLipSync
        ? "comfyui 口型通道需要 lipSyncWorkflow 模板：请在 data/workshop-comfy-settings.json 配置 lipSyncWorkflow（含 {{prompt}}/{{image}}/{{audio}} 占位）。"
        : "comfyui 视频通道需要 i2v 工作流模板：请在 data/workshop-comfy-settings.json 配置 videoWorkflow（ComfyUI API 格式图，含 {{prompt}}/{{negative}}/{{image}} 占位），导出方法：ComfyUI 里点「Queue Prompt」旁 API 按钮。",
    );
  }
  let image: string | undefined;
  if (input.imageDataUrl !== undefined && input.imageDataUrl !== "") {
    const buf = await fetchToBuffer(input.imageDataUrl);
    image = await uploadComfyImage(buf, `workshop-frame-${randomUUID().slice(0, 8)}.png`);
  }
  let audio: string | undefined;
  if (useLipSync && input.audioDataUrl !== undefined && input.audioDataUrl !== "") {
    const buf = await fetchToBuffer(input.audioDataUrl);
    audio = await uploadComfyImage(buf, `workshop-audio-${randomUUID().slice(0, 8)}.wav`);
  }
  const workflow = substitutePlaceholders(template, {
    audio,
    prompt: input.prompt,
    negative: input.negative,
    image,
  });
  const { files } = await runComfyWorkflow(workflow, {
    sessionId: input.sessionId,
  });
  const result: { lipSyncFallback?: string; url?: string; via?: "lipSync" | "i2v" } = {
    url: files[0],
    via: useLipSync ? "lipSync" : "i2v",
  };
  if (fallback !== null) {
    result.lipSyncFallback = fallback;
  }
  return result;
}
