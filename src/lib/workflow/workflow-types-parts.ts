import type { ModeCapabilities } from "./workflow-mode-capabilities";

/* ── 分类枚举 ── */
/* SAFETY: 类型断言已复核 */
export const WORKFLOW_CATEGORIES = [
  "image", // 图像侧（静态）
  "video", // 视频侧（动态）
  "audio", // 音频 / 语音侧
] as const;

export type WorkflowCategory = (typeof WORKFLOW_CATEGORIES)[number];

/** 一种工作流类型（分类 / 码 / 能力 / 说明 / 全称 / 节点特征 / 生成标记 / 中文名 / 子分类）。 */
export type WorkflowTypeDefinition = {
  capabilities?: ModeCapabilities;
  category: WorkflowCategory;
  code: string;
  description: string;
  fullName: string;
  hints?: Array<string>;
  isGenerative: boolean;
  label: string;
  subCategory?: string;
};

export const IMAGE_WORKFLOW_TYPES: Array<WorkflowTypeDefinition> = [
  {
    code: "T2I",
    fullName: "Text-to-Image",
    label: "文生图",
    category: "image",
    subCategory: "生成",
    description: "用提示词生成图像（SD / FLUX / Qwen-Image）",
    isGenerative: true,
    hints: ["CLIPTextEncode", "KSampler", "VAEDecode", "EmptyLatentImage"],
  },
  {
    code: "I2I",
    fullName: "Image-to-Image",
    label: "图像编辑",
    category: "image",
    subCategory: "生成",
    description: "含重绘、风格迁移、denoising 重解释",
    isGenerative: true,
    hints: ["VAEEncode", "LoadImage", "KSampler"],
  },
  {
    code: "ST2I",
    fullName: "Style-Transfer-to-Image",
    label: "风格迁移",
    category: "image",
    subCategory: "生成",
    description: "参考图提供画风（Krea-2 风格 LoRA 等），提示词描述内容",
    isGenerative: true,
    capabilities: {
      exposedInputs: ["prompt", "negative", "reference-image", "size", "seed"],
      adapterInput: { field: "image", type: "image" },
      nameKeywords: ["风格迁移", "ST2I", "STYLE-REFERENCE"],
    },
  },
  {
    code: "R2I",
    fullName: "Reference-to-Image",
    label: "参考图生图",
    category: "image",
    subCategory: "生成",
    description: "参考图作为主体参考（IP-Adapter / Bernini 等）",
    isGenerative: true,
  },
  {
    code: "E2I",
    fullName: "Edge-to-Image",
    label: "边缘图生图",
    category: "image",
    subCategory: "生成",
    description: "ControlNet 边缘控制",
    isGenerative: true,
    hints: ["ControlNetApply", "CannyEdgePreprocessor"],
  },
  {
    code: "D2I",
    fullName: "Depth-to-Image",
    label: "深度图生图",
    category: "image",
    subCategory: "生成",
    description: "深度图引导生成",
    isGenerative: true,
    hints: ["ControlNetApply", "DepthAnythingPreprocessor"],
  },
  {
    code: "P2I",
    fullName: "Pose-to-Image",
    label: "姿态骨架生图",
    category: "image",
    subCategory: "生成",
    description: "OpenPose 骨架点控制",
    isGenerative: true,
    hints: ["ControlNetApply", "OpenPosePreprocessor"],
  },
  {
    code: "S2I",
    fullName: "Sketch-to-Image",
    label: "线稿生图",
    category: "image",
    subCategory: "生成",
    description: "手绘/线稿转精细图像",
    isGenerative: true,
    hints: ["ControlNetApply", "LineArtPreprocessor"],
  },
  {
    code: "M2I",
    fullName: "Mask-to-Image",
    label: "掩码生图",
    category: "image",
    subCategory: "生成",
    description: "Inpaint 底层，局部重绘",
    isGenerative: true,
    hints: ["VAEInpaint", "SetLatentNoiseMask"],
  },
  {
    code: "Inpaint",
    fullName: "Inpaint",
    label: "局部重绘",
    category: "image",
    subCategory: "编辑",
    description: "I2I 特例，带 mask 的局部重绘",
    isGenerative: false,
    hints: ["VAEInpaint", "SetLatentNoiseMask"],
  },
  {
    code: "Outpaint",
    fullName: "Outpaint",
    label: "扩图",
    category: "image",
    subCategory: "编辑",
    description: "I2V 特例，扩展 canvas 边界",
    isGenerative: false,
    hints: ["LatentUpscale", "GrowMask"],
  },
  {
    code: "Upscale",
    fullName: "Upscale",
    label: "超分放大",
    category: "image",
    subCategory: "后处理",
    description: "不是生成模式，是后处理（常和 T2I/I2I 串用）",
    isGenerative: false,
    hints: ["ImageUpscaleWithModel", "UpscaleModelLoader"],
  },
];

/* ── 视频侧（动态） ── */
export const VIDEO_WORKFLOW_TYPES: Array<WorkflowTypeDefinition> = [
  {
    code: "T2V",
    fullName: "Text-to-Video",
    label: "文生视频",
    category: "video",
    subCategory: "生成",
    description: "文生视频（Wan T2V / LTX T2V）",
    isGenerative: true,
  },
  {
    code: "I2V",
    fullName: "Image-to-Video",
    label: "单图生视频",
    category: "video",
    subCategory: "生成",
    description: "首帧锁定生成视频",
    isGenerative: true,
  },
  {
    code: "TI2V",
    fullName: "Text+Image-to-Video",
    label: "图文联合生视频",
    category: "video",
    subCategory: "生成",
    description: "Wan TI2V-5B 官方支持",
    isGenerative: true,
  },
  {
    code: "FLF2V",
    fullName: "First-Last-Frame-to-Video",
    label: "首尾帧生视频",
    category: "video",
    subCategory: "生成",
    description: "Wan/LTX/Bernini 用（首尾帧只此一个 code，旧 FL2V 已归一至此）",
    isGenerative: true,
  },
  {
    code: "FMF2V",
    fullName: "First-Middle-Last-Frame-to-Video",
    label: "首中尾三帧生视频",
    category: "video",
    subCategory: "生成",
    description: "DaSiWa 工作流新增",
    isGenerative: true,
  },
  {
    code: "V2V",
    fullName: "Video-to-Video",
    label: "视频生视频",
    category: "video",
    subCategory: "编辑",
    description: "风格化/增强/编辑",
    isGenerative: false,
  },
  {
    code: "R2V",
    fullName: "Reference-to-Video",
    label: "参考图生视频",
    category: "video",
    subCategory: "生成",
    description: "主体参考",
    isGenerative: true,
  },
  {
    code: "T2VA",
    fullName: "Text-to-Video-with-Audio",
    label: "文生音视频",
    category: "video",
    subCategory: "生成",
    description: "文生音视频（产物为含音频轨的视频文件，相关记录）",
    isGenerative: true,
  },
  {
    code: "FLF2VA",
    fullName: "First-Last-Frame-to-Video-with-Audio",
    label: "首尾帧图生音视频",
    category: "video",
    subCategory: "生成",
    description: "首尾帧图生音视频（产物为含音频轨的视频文件，相关记录）",
    isGenerative: true,
  },
  {
    code: "R2VA",
    fullName: "Reference-to-Video-with-Audio",
    label: "参考图生音视频",
    category: "video",
    subCategory: "生成",
    description: "主体参考生音视频（产物为含音频轨的视频文件，相关记录）",
    isGenerative: true,
  },
  {
    code: "RV2V",
    fullName: "Reference-Video-to-Video",
    label: "参考视频改视频",
    category: "video",
    subCategory: "编辑",
    description: "",
    isGenerative: false,
  },
  {
    code: "VI2V",
    fullName: "Video-Instruct-to-Video",
    label: "指令改视频",
    category: "video",
    subCategory: "编辑",
    description: "",
    isGenerative: false,
  },
  {
    code: "MV2V",
    fullName: "Mask-Video-to-Video",
    label: "遮罩改视频",
    category: "video",
    subCategory: "编辑",
    description: "",
    isGenerative: false,
  },
  {
    code: "VRC2V",
    fullName: "Video-Region-Control-to-Video",
    label: "区域动作微调",
    category: "video",
    subCategory: "编辑",
    description: "",
    isGenerative: false,
  },
  {
    code: "ADS2V",
    fullName: "Ad-Swap-to-Video",
    label: "广告植入改视频",
    category: "video",
    subCategory: "编辑",
    description: "",
    isGenerative: false,
  },
  {
    code: "S2V",
    fullName: "Speech/Audio-to-Video",
    label: "音频/语音驱生视频",
    category: "video",
    subCategory: "生成",
    description: "Wan S2V-14B, LTX IA2V 同类",
    isGenerative: true,
  },
  {
    code: "IA2V",
    fullName: "Image+Audio-to-Video",
    label: "图+音频生唇形视频",
    category: "video",
    subCategory: "生成",
    description: "LTX 官方",
    isGenerative: true,
  },
  {
    code: "V2A",
    fullName: "Video-to-Audio",
    label: "生音频",
    category: "video",
    subCategory: "后处理",
    description: "反向任务",
    isGenerative: false,
  },
  {
    code: "A2V",
    fullName: "Audio-to-Video",
    label: "音生视频",
    category: "video",
    subCategory: "生成",
    description: "同 S2V，社区另一写法",
    isGenerative: true,
  },
];

/* ── 音频 / 语音侧 ── */
export const AUDIO_WORKFLOW_TYPES: Array<WorkflowTypeDefinition> = [
  {
    code: "T2A",
    fullName: "Text-to-Audio",
    label: "文生音频/音效",
    category: "audio",
    subCategory: "生成",
    description: "",
    isGenerative: true,
  },
  {
    code: "T2M",
    fullName: "Text-to-Music",
    label: "文生音乐",
    category: "audio",
    subCategory: "生成",
    description: "",
    isGenerative: true,
  },
  {
    code: "T2S",
    fullName: "Text-to-Speech",
    label: "文生语音",
    category: "audio",
    subCategory: "生成",
    description: "",
    isGenerative: true,
  },
  {
    code: "S2S",
    fullName: "Speech-to-Speech",
    label: "语音变语音",
    category: "audio",
    subCategory: "编辑",
    description: "克隆/翻译",
    isGenerative: false,
  },
  {
    code: "A2A",
    fullName: "Audio-to-Audio",
    label: "音频转音频",
    category: "audio",
    subCategory: "后处理",
    description: "降噪/分离",
    isGenerative: false,
  },
  {
    code: "V2T",
    fullName: "Video-to-Text",
    label: "视频生描述",
    category: "audio",
    subCategory: "后处理",
    description: "caption",
    isGenerative: false,
  },
  {
    code: "I2T",
    fullName: "Image-to-Text",
    label: "图生文",
    category: "audio",
    subCategory: "后处理",
    description: "VLM 反向",
    isGenerative: false,
  },
];

/* ── 全量合并表 ── */
export const ALL_WORKFLOW_TYPES: Array<WorkflowTypeDefinition> = [
  ...IMAGE_WORKFLOW_TYPES,
  ...VIDEO_WORKFLOW_TYPES,
  ...AUDIO_WORKFLOW_TYPES,
];

/* ── 查找工具 ── */

/** 按 code 查找 */
export function getWorkflowType(code: string): WorkflowTypeDefinition | undefined {
  return ALL_WORKFLOW_TYPES.find((candidate) => candidate.code === code);
}
