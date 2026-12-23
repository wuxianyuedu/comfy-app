/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// ── Workshop MCP 本地 ComfyUI 通道 ──────────────────────────────
// 不依赖 Next/rpc 的 SSE 链路（那套依赖浏览器与 server-only），直接调本地 ComfyUI HTTP API：
// /api/prompt → /api/history → /api/view。工作流为「API 格式」图（节点平铺），默认内置一个
// 动漫向 SDXL txt2img（seed 缺省随机、参数可配）；视频(i2v)与自定义图走 data/workshop-comfy-settings.json 模板，
// 支持 {{prompt}}/{{negative}}/{{image}}/{{seed}}/{{steps}}/{{cfg}}/{{checkpoint}} 与数值档
// {{duration}}/{{frames}}/{{fps}}/{{width}}/{{height}} 占位替换，从而与任意已安装模型解耦。
import { randomUUID } from "node:crypto";

import { COMFYUI_DEFAULT_PORT, comfyUiBaseUrl, LOOPBACK_HOST } from "~/lib/endpoints";
import { probeBaseOnce } from "~/lib/comfyui/probe";
import { randomSeed } from "~/lib/comfyui/random-seed";
import { safeFileNameSegment } from "~/lib/safe-name";
import { sleep } from "~/lib/with-timeout";
/* 本文件被 MCP/stdio 通道在纯 Node 宿主加载：出网判据走不带 server-only 的核心。 */
import { safeFetch } from "~/lib/network/outbound-url-core";
import { promises as fs } from "node:fs";
import path from "node:path";

import { asRecord } from "~/lib/is-record";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import type { SizeSpec } from "~/lib/media/size-presets";

/* #6444 拆件：设置层住 `-settings`、媒体层住 `-media`；本文件留网络层与工作流/运行层，
 * 并按原路径转出设置层与媒体层的公开符号（`~/server/workshop/comfyui` 导入面零改动）。 */
import {
  DEFAULT_ANIME_NEGATIVE_PROMPT,
  isComfyNodeOutput,
  isComfyPromptResult,
  loadSettings,
  resolveTxt2ImgParams,
} from "./comfyui-settings";
import type { ComfyPromptResult, Txt2ImgParams } from "./comfyui-settings";
import { fetchToBuffer, outputArtifactUrlFor, outputDirForSession } from "./comfyui-media";
import { buildTxt2ImgWorkflow, sizeDimsForImage } from "./comfyui-txt2img";

export { isComfyNodeOutput, isComfyPromptResult, loadSettings, resolveTxt2ImgParams };
export { buildTxt2ImgWorkflow, sizeDimsForImage };
export {
  createSettingsFileMemo,
  DEFAULT_ANIME_NEGATIVE_PROMPT,
  DEFAULT_ANIME_PRESET,
  lipSyncWorkflowTemplate,
} from "./comfyui-settings";
export type { ComfyPromptResult };
export type { ComfySettings, SettingsFileIo, Txt2ImgParams } from "./comfyui-settings";
export { fetchToBuffer, outputDirForSession, outputArtifactUrlFor };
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

/** 复位 ComfyUI base 探测缓存（测试用）。 */
export function resetWorkshopComfyBase(): void {
  resolvedBase = null;
}

import { substitutePlaceholders } from "./comfyui-template";
import {
  lipSyncFallbackNotice,
  shouldUseLipSyncChannel,
  type ComfyVideoSubmitResult,
  videoNumericParams,
} from "./comfyui-video-params";

export { substitutePlaceholders };

export type ComfyRunResult = {
  files: Array<string>;
};

/**
 * 提交工作流、轮询历史、取回输出并落盘到产物根下 `generated/workshop-outputs[/{sessionId}]`。
 * 返回可取回的应用产物 URL 数组（图片来自 images，视频来自 gifs），能被 `new URL()` 与 UI 统一消费。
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
    history = await getComfyHistory(promptId).catch(() => ({}));
    const entry = asRecord(history[promptId]);
    const status = asRecord(entry?.status);
    const done = status?.completed === true || status?.status_str === "success";
    const failed = status?.status_str === "error";
    if (done || failed) {
      timedOut = false;
      break;
    }
    await sleep(1500);
  }

  if (timedOut) {
    /* 超时单独报错；不调 /api/interrupt（会误伤应用在跑任务）。 */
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
      const buf = await getComfyView(item.filename, item.subfolder, item.type);
      const outName = `comfy-${promptId}-${files.length}-${item.filename}`;
      const outPath = path.join(outDir, safeFileNameSegment(outName));
      await fs.writeFile(outPath, buf);
      files.push(outputArtifactUrlFor(outPath));
    }
  }
  if (files.length === 0) {
    throw new Error("ComfyUI 任务完成但没有输出文件");
  }
  return { files };
}

export type GenerateImageViaComfyUIResult = {
  /** 本次实际使用的 seed（原样作为 `seed` 再传即可复现）。 */
  seed: number;
  url: string;
};

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** ComfyUI 校验 /api/prompt 时对缺失 checkpoint 的报错形状（Civitai 常见英文键名）。 */
function isMissingCheckpointError(message: string): boolean {
  return /ckpt_name|checkpoint|value_not_in_list|not in list/i.test(message);
}

function missingCheckpointMessage(checkpoint: string, cause: string): string {
  return (
    `默认图使用的动漫底模「${checkpoint}」在 ComfyUI 中不可用：` +
    "请到模型库下载/导入动漫向 SDXL 底模（如 Animagine XL / Illustrious / NoobAI-XL），" +
    "或调用 search_models 查本机可用模型后，用 workshop_set_comfy_workflow 设置 checkpoint" +
    `（也可配置自定义 imageWorkflow）；原始错误：${cause}`
  );
}

type Txt2ImgOverrides = {
  cfg?: number;
  checkpoint?: string;
  samplerName?: string;
  scheduler?: string;
  steps?: number;
};

type CustomWorkflowInput = {
  negative?: string;
  prompt: string;
  referenceImages?: Array<string>;
};

function mergeTxt2ImgParams(input: Txt2ImgOverrides, preset: Txt2ImgParams): Txt2ImgParams {
  return {
    cfg: input.cfg ?? preset.cfg,
    checkpoint: input.checkpoint ?? preset.checkpoint,
    samplerName: input.samplerName ?? preset.samplerName,
    scheduler: input.scheduler ?? preset.scheduler,
    steps: input.steps ?? preset.steps,
  };
}

function resolveSeed(seed: number | undefined): number {
  return typeof seed === "number" && Number.isFinite(seed) ? Math.trunc(seed) : randomSeed();
}

function optionalWorkflow(value: unknown): unknown {
  return value ?? undefined;
}

async function buildCustomImageWorkflow(
  template: unknown,
  input: CustomWorkflowInput,
  txt2img: Txt2ImgParams,
  dims: { height: number; width: number },
  seed: number,
): Promise<unknown> {
  const images: Array<string> = [];
  for (const ref of input.referenceImages ?? []) {
    if (!ref) {
      continue;
    }
    const buf = await fetchToBuffer(ref);
    images.push(await uploadComfyImage(buf, `workshop-ref-${randomUUID().slice(0, 8)}.png`));
  }
  return substitutePlaceholders(template, {
    ...txt2img,
    prompt: input.prompt,
    negative: input.negative,
    image: images[0],
    images,
    width: dims.width,
    height: dims.height,
    seed,
  });
}

/**
 * 生成图（comfyui 通道）：有自定义 imageWorkflow 模板则用模板，否则用默认动漫向 txt2img 图。
 * seed 缺省随机（同提示词可抽卡换图），显式传入则原样复现；回包带实际使用的 seed。
 */
export async function generateImageViaComfyUI(input: {
  cfg?: number;
  checkpoint?: string;
  negative?: string;
  prompt: string;
  referenceImages?: Array<string>;
  samplerName?: string;
  scheduler?: string;
  seed?: number;
  sessionId?: string;
  /** 尺寸表达（比例 + 分辨率 / 比例 + 百万像素 + 倍数）；缺省走图片场景默认档。 */
  size?: SizeSpec;
  steps?: number;
}): Promise<GenerateImageViaComfyUIResult> {
  const settings = loadSettings();
  const preset = resolveTxt2ImgParams(settings);
  const seed = resolveSeed(input.seed);
  /* 生效的尺寸表现读磁盘：设置里改过的表、随代码更新过的项目
   * 默认，都在这份里 —— 宽高换算与界面同源。 */
  const sizeTable = await loadSizePresetTable();
  const dims = sizeDimsForImage(input.size, sizeTable);
  const txt2img = mergeTxt2ImgParams(input, preset);
  const customWorkflow = optionalWorkflow(settings.imageWorkflow);
  const workflow =
    customWorkflow === undefined
      ? buildTxt2ImgWorkflow({
          ...txt2img,
          prompt: input.prompt,
          negative: input.negative ?? DEFAULT_ANIME_NEGATIVE_PROMPT,
          seed,
          size: input.size,
          table: sizeTable,
        })
      : await buildCustomImageWorkflow(customWorkflow, input, txt2img, dims, seed);
  try {
    const { files } = await runComfyWorkflow(workflow, {
      sessionId: input.sessionId,
    });
    return { seed, url: files[0] ?? "" };
  } catch (error) {
    const message = errorMessageOf(error);
    if (customWorkflow === undefined && isMissingCheckpointError(message)) {
      throw new Error(missingCheckpointMessage(txt2img.checkpoint, message), { cause: error });
    }
    throw error;
  }
}

/**
 * 生成视频（comfyui 通道）：需要 i2v 工作流模板（data/workshop-comfy-settings.json
 * 的 videoWorkflow，含 {{prompt}}/{{negative}}/{{image}} 占位；可选再写
 * {{duration}}/{{frames}}/{{fps}}/{{width}}/{{height}}/{{seed}} 承接逐镜入参）。
 * 无模板则明确报错，因为 i2v 依赖具体模型，无法内置通用图。
 */
/* 口型判据与回包读数按本文件惯例转出（`~/server/workshop/comfyui` 导入面零改动）。 */
export { lipSyncFallbackNotice, shouldUseLipSyncChannel };
export type { ComfyVideoSubmitResult } from "./comfyui-video-params";

export async function submitVideoViaComfyUI(input: {
  audioDataUrl?: string;
  /** 片段时长（秒）：模板含 {{duration}} 时注入。 */
  duration?: number;
  fps?: number;
  frames?: number;
  imageDataUrl?: string;
  negative?: string;
  prompt: string;
  /** 随机种子：模板含 {{seed}} 时注入。 */
  seed?: number;
  sessionId?: string;
  /** 画幅表达（比例 + 像素档）：按视频场景尺寸表折算成 {{width}}/{{height}} 注入。 */
  size?: SizeSpec;
}): Promise<ComfyVideoSubmitResult> {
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
        : "comfyui 视频通道需要 i2v 工作流模板：请在 data/workshop-comfy-settings.json 配置 videoWorkflow（ComfyUI API 格式图，含 {{prompt}}/{{negative}}/{{image}} 占位；要让时长 / 画幅 / 种子入参生效，再在对应控件补 {{duration}}/{{width}}/{{height}}/{{seed}} 等占位），导出方法：ComfyUI 里点「Queue Prompt」旁 API 按钮。",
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
  /* 数值档（含画幅折宽高与「参数 ↔ 占位符」对账）在 `comfyui-video-params`。 */
  const { notes, numericValues } = await videoNumericParams(template, input);
  const workflow = substitutePlaceholders(template, {
    audio,
    ...numericValues,
    image,
    negative: input.negative,
    prompt: input.prompt,
  });
  const { files } = await runComfyWorkflow(workflow, {
    sessionId: input.sessionId,
  });
  return {
    lipSyncFallback: fallback ?? undefined,
    paramsNote: notes.length === 0 ? undefined : notes.join("；"),
    url: files[0],
    via: useLipSync ? "lipSync" : "i2v",
  };
}
