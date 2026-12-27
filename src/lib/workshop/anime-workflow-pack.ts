/**
 * 漫剧推荐工作流包的只读分析（ISSUE #5219）：扫描用户**自己导入**的 ComfyUI RAW JSON，
 * 按模式码标注用途与必需节点，给依赖/模型清单和缺失节点。刻意不内置模板，也不下载模型——
 * 工作流库仍是唯一来源，这里只做判定与提示；纯函数，不碰 IO/DB/时钟。
 * 借鉴 MiniMax H3 Director 的示例工作流 + Guide、Toonflow 的插件市场提示。
 */
import { asRecord } from "~/lib/is-record";

/** 漫剧镜头生成常见的三种模式（字典序，判据与展示同源）。 */
export const ANIME_PACK_MODES = ["FLF2V", "I2V", "T2V"] as const;

export type AnimePackAnalysis = {
  dependencies: Array<string>;
  missingNodes: Array<string>;
  mode: string | null;
  ok: boolean;
  purpose: string;
  requiredNodes: Array<string>;
};

/** 每种模式「能跑起来」的最小节点集合；缺任一个都在导入前报出来。 */
const REQUIRED_BY_MODE: Record<string, Array<string>> = {
  FLF2V: ["CLIPTextEncode", "KSampler", "LoadImage", "VAEDecode"],
  I2V: ["CLIPTextEncode", "KSampler", "LoadImage", "VAEDecode"],
  T2V: ["CLIPTextEncode", "EmptyLatentImage", "KSampler", "VAEDecode"],
};

const PURPOSE_BY_MODE: Record<string, string> = {
  FLF2V: "首尾帧续接：用上一镜尾帧与下一镜首帧生成过渡镜头",
  I2V: "图生视频：用定稿分镜图生成镜头片段",
  T2V: "文生视频：仅凭提示词生成镜头片段",
};

function detectMode(types: ReadonlySet<string>, root: Record<string, unknown>): string | null {
  const meta = asRecord(root["meta"]);
  const declared = typeof meta?.["mode"] === "string" ? meta["mode"].toUpperCase() : "";
  const explicit = ANIME_PACK_MODES.find((candidate) => candidate === declared);
  if (explicit !== undefined) {
    return explicit;
  }
  const joined = [...types].join(" ").toUpperCase();
  if (joined.includes("FLF2V") || joined.includes("FIRSTLASTFRAME")) {
    return "FLF2V";
  }
  if (joined.includes("I2V") || joined.includes("IMAGE2VIDEO")) {
    return "I2V";
  }
  if (joined.includes("T2V") || joined.includes("TEXT2VIDEO")) {
    return "T2V";
  }
  return null;
}

/**
 * 外来工作流 JSON → 导入前报告。节点表不是数组 / 根不是对象时按「无法判定」返回，
 * 不抛给调用方（扫描是只读的，坏文件不该让整批候选全挂）。
 */
export function analyzeAnimeWorkflowPack(raw: unknown): AnimePackAnalysis {
  const root = asRecord(raw) ?? {};
  const rawNodes = Array.isArray(root["nodes"]) ? root["nodes"] : [];
  const types = new Set<string>();
  const dependencies = new Set<string>();
  for (const item of rawNodes) {
    const node = asRecord(item);
    const type = node?.["type"];
    if (typeof type === "string" && type !== "") {
      types.add(type);
    }
    const inputs = asRecord(node?.["inputs"]);
    if (inputs !== null) {
      for (const key of ["ckpt_name", "lora_name", "model_name", "unet_name"]) {
        const value = inputs[key];
        if (typeof value === "string" && value !== "") {
          dependencies.add(`${key}:${value}`);
        }
      }
    }
  }
  const mode = detectMode(types, root);
  const requiredNodes = mode === null ? [] : (REQUIRED_BY_MODE[mode] ?? []);
  const missingNodes = requiredNodes.filter((name) => !types.has(name));
  return {
    dependencies: [...dependencies].sort(),
    missingNodes,
    mode,
    ok: mode !== null && missingNodes.length === 0,
    purpose: mode === null ? "未识别出漫剧镜头模式" : (PURPOSE_BY_MODE[mode] ?? ""),
    requiredNodes,
  };
}

/* ── 推荐工作流包目录（显式可下载，不内置为固件）──────────────────
 * 与 FR-WF-17 同口径：工作流库仍是唯一来源；这里只提供「该装什么」的推荐清单，
 * 用户在界面显式下载 / 导入，不会被自动种进库。每个包带角色、许可证、显存、
 * 模型总大小与 ComfyUI 必需节点，导入前按 local_check 判可不可跑。 */
export const ANIME_PACK_ROLES = ["image", "video", "lipSync", "tts"] as const;
export type AnimePackRole = (typeof ANIME_PACK_ROLES)[number];

export type AnimeRecommendedPack = {
  description: string;
  downloadUrl: string;
  id: string;
  license: string;
  mode: string | null;
  /** 工作流引用的模型文件名（用于本机缺件检查）。 */
  models: Array<string>;
  /** 模型总大小（GB，按公开权重估算）。 */
  modelSizeGb: number;
  name: string;
  requiredNodes: Array<string>;
  role: AnimePackRole;
  /** 建议最低可用显存（GB）。 */
  vramGb: number;
};

export const ANIME_RECOMMENDED_PACKS: ReadonlyArray<AnimeRecommendedPack> = Object.freeze([
  {
    id: "anime-image-sdxl-t2i",
    name: "动漫图像 · SDXL 文生图起步包",
    role: "image",
    mode: "T2I",
    description: "定妆照 / 分镜图通用文生图（SDXL 动漫向模型，含推荐负面词槽位）。",
    license: "工作流 Apache-2.0；模型权重以 Animagine XL 4.0 模型卡许可为准",
    vramGb: 8,
    modelSizeGb: 6.5,
    requiredNodes: [
      "CheckpointLoaderSimple",
      "CLIPTextEncode",
      "EmptyLatentImage",
      "KSampler",
      "VAEDecode",
      "SaveImage",
    ],
    models: ["animagineXL40_v4.safetensors"],
    downloadUrl:
      "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/default.json",
  },
  {
    id: "anime-video-i2v-starter",
    name: "动漫视频 · 图生视频起步包",
    role: "video",
    mode: "I2V",
    description: "用定稿分镜图生成镜头片段（首帧锚定，适合逐镜成片）。",
    license: "工作流 Apache-2.0；模型权重以所用视频模型许可为准",
    vramGb: 12,
    modelSizeGb: 14,
    requiredNodes: ["CLIPTextEncode", "KSampler", "LoadImage", "VAEDecode", "SaveAnimatedWEBP"],
    models: ["wan2.2_i2v_lightx2v.safetensors"],
    downloadUrl:
      "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/image_to_video.json",
  },
  {
    id: "anime-video-lipsync-starter",
    name: "动漫视频 · 对口型起步包",
    role: "lipSync",
    mode: "I2V",
    description: "对白镜头口型同步（驱动音频与首帧合成视频）。",
    license: "工作流 Apache-2.0；模型权重以所用口型模型许可为准",
    vramGb: 12,
    modelSizeGb: 12,
    requiredNodes: ["LoadImage", "LoadAudio", "KSampler", "VAEDecode", "SaveAnimatedWEBP"],
    models: ["latentsync_unet.safetensors", "latentsync_audio_encoder.safetensors"],
    downloadUrl:
      "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/audio_to_video.json",
  },
  {
    id: "anime-audio-tts-starter",
    name: "动漫配音 · 语音合成起步包",
    role: "tts",
    mode: "TTS",
    description: "逐镜对白配音（文本 + 声音绑定 → 音频文件）。",
    license: "工作流 Apache-2.0；模型权重以所用 TTS 模型许可为准",
    vramGb: 4,
    modelSizeGb: 2,
    requiredNodes: ["LoadText", "TTSSampler", "SaveAudio"],
    models: ["cosyvoice2.safetensors"],
    downloadUrl:
      "https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/text_to_audio.json",
  },
]);

export function recommendedAnimePackById(id: string): AnimeRecommendedPack | null {
  return ANIME_RECOMMENDED_PACKS.find((pack) => pack.id === id) ?? null;
}

export type AnimePackReadinessContext = {
  /** 可用磁盘（GB）；null = 未取到。 */
  diskFreeGb: number | null;
  /** 本机模型目录里扫描到的文件名；null = 未取到。 */
  installedModels: ReadonlyArray<string> | null;
  /** 本机 ComfyUI object_info 的节点类名；null = 不可达 / 未取到。 */
  installedNodes: ReadonlyArray<string> | null;
  /** 总显存（GB）；null = 未取到。 */
  vramGb: number | null;
};

export type AnimePackReadiness = {
  disk: { free_gb: number | null; ok: boolean; required_gb: number };
  install_hint: string;
  missing_models: Array<string>;
  missing_nodes: Array<string>;
  runnable: boolean;
  vram: { available_gb: number | null; ok: boolean; required_gb: number };
};

function roundGb(value: number): number {
  return Math.round(value * 10) / 10;
}

function installHintOf(args: {
  disk: AnimePackReadiness["disk"];
  missingModels: Array<string>;
  missingNodes: Array<string>;
  pack: AnimeRecommendedPack;
  vram: AnimePackReadiness["vram"];
}): string {
  const steps: Array<string> = [];
  if (args.missingNodes.length > 0) {
    steps.push(
      `在 ComfyUI Manager 安装缺失节点：${args.missingNodes.join("、")}（安装后重启 ComfyUI）`,
    );
  }
  if (args.missingModels.length > 0) {
    steps.push(
      `把模型放到 ComfyUI 对应目录并重启：${args.missingModels.join("、")}；下载来源与许可见 ${args.pack.downloadUrl}`,
    );
  }
  if (!args.vram.ok) {
    steps.push(
      `显存不足：需要约 ${args.vram.required_gb} GB，当前读取为 ${args.vram.available_gb === null ? "未知" : `${args.vram.available_gb} GB`}`,
    );
  }
  if (!args.disk.ok) {
    steps.push(
      `磁盘空间不足：模型总计约 ${args.disk.required_gb} GB，当前可用 ${args.disk.free_gb === null ? "未知" : `${args.disk.free_gb} GB`}`,
    );
  }
  return steps.length === 0 ? "本机已满足运行条件，可直接下载并导入。" : steps.join("；");
}

/** 导入前 / 目录列表的 local_check：缺节点、缺模型、显存、磁盘四维一起判可跑性。 */
export function checkAnimePackReadiness(
  pack: AnimeRecommendedPack,
  ctx: AnimePackReadinessContext,
): AnimePackReadiness {
  const nodes = ctx.installedNodes === null ? new Set<string>() : new Set(ctx.installedNodes);
  const models = ctx.installedModels === null ? new Set<string>() : new Set(ctx.installedModels);
  const missingNodes = pack.requiredNodes.filter((name) => !nodes.has(name));
  const missingModels = pack.models.filter((name) => !models.has(name));
  const diskFree = ctx.diskFreeGb === null ? null : roundGb(ctx.diskFreeGb);
  const vram = ctx.vramGb === null ? null : roundGb(ctx.vramGb);
  const vramOk = vram !== null && vram >= pack.vramGb;
  const diskOk = diskFree !== null && diskFree >= pack.modelSizeGb;
  const vramInfo = {
    available_gb: vram,
    ok: vramOk,
    required_gb: pack.vramGb,
  };
  const disk = {
    free_gb: diskFree,
    ok: diskOk,
    required_gb: pack.modelSizeGb,
  };
  return {
    disk,
    install_hint: installHintOf({
      disk,
      missingModels,
      missingNodes,
      pack,
      vram: vramInfo,
    }),
    missing_models: missingModels,
    missing_nodes: missingNodes,
    runnable: missingNodes.length === 0 && missingModels.length === 0 && vramOk && diskOk,
    vram: vramInfo,
  };
}
