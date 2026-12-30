/**
 * 模型提示词方言（ISSUE 7622）：同一份分镜/角色设定要同时服务「给人审的中文
 * 镜头指令单」与「给模型看的条件文本」。模型这一侧按方言编译：
 *
 *   · tag      —— Danbooru tag 系（Animagine XL / SDXL / Pony / Illustrious）：
 *                 质量前缀 + 画风触发词前置 + 英文 tag（主体/动作/构图/光线）
 *   · natural  —— 自然语言系（Flux / SD3 / 远端多模态模型）：英文短句
 *   · video    —— 视频模型：只保留画面可见信息，不带声音/台词/画幅/避免等元段
 *
 * 方言优先取工作流 / 模型条目上的显式声明；未声明时按底模族与任务类型推断；
 * 仍推断不出时落通用自然语言短句（对未知底模兼容面最广）。
 */
export const PROMPT_DIALECTS = ["tag", "natural", "video"] as const;
export type PromptDialect = (typeof PROMPT_DIALECTS)[number];

export const PROMPT_DIALECT_LABELS: Record<PromptDialect, string> = {
  tag: "英文 tag",
  natural: "英文短句",
  video: "视频画面描述",
};

/** 方言结论的来源：显式声明（工作流/模型条目/入参）> 底模族/任务推断 > 缺省回落。 */
export type PromptDialectSource = "declared" | "inferred" | "default";

export type PromptDialectResolution = {
  dialect: PromptDialect;
  reason: string;
  source: PromptDialectSource;
};

/** 推断方言时可用的条目信息（工作流 / 模型 / 通道设置）。 */
export type PromptDialectContext = {
  /** 底模族（如 SDXL / Flux / SD1.5 / Pony）。 */
  baseModel?: string | undefined;
  /** 模型名 / 远端模型名 / checkpoint 文件名。 */
  modelName?: string | undefined;
  /** 工作流上的模型标签（工作流库「管理模型」维护）。 */
  modelTags?: ReadonlyArray<string> | undefined;
  /** 工作流可跑的模式码（含视频模式时按视频处理）。 */
  modes?: ReadonlyArray<string> | undefined;
  /** 任务类型码（TXT2IMG / I2V / T2V …）。 */
  taskType?: string | undefined;
  /** 工作流名。 */
  workflowName?: string | undefined;
};

const VIDEO_TOKEN_RE = /video|i2v|t2v|v2v|flf2v|first.?last.?frame|img2vid|txt2vid/i;

const TAG_FAMILY_RE =
  /danbooru|animagine|illustrious|pony|noobai|novelai|hassaku|anything|waifu|sdxl|sd\s*1\.5|sd1\.5|sd15|sd_xl|stable[-_ ]?diffusion\s*1/i;

const NATURAL_FAMILY_RE =
  /flux|sd\s*3|sd3|dall.?e|midjourney|imagen|gemini|gpt|nano.?banana|seedream|ideogram|kolors|hunyuan.?image|recraft|qwen.?image|wan|kling|veo|sora|runway|jimeng|doubao/i;

/** 把外来值收窄成方言；认不出（含空串 / null）返回 null。 */
export function normalizePromptDialect(raw: unknown): PromptDialect | null {
  if (typeof raw !== "string") {
    return null;
  }
  const value = raw.trim().toLowerCase();
  return PROMPT_DIALECTS.find((dialect) => dialect === value) ?? null;
}

function isVideoTask(ctx: PromptDialectContext): boolean {
  if (typeof ctx.taskType === "string" && VIDEO_TOKEN_RE.test(ctx.taskType)) {
    return true;
  }
  return (ctx.modes ?? []).some((mode) => VIDEO_TOKEN_RE.test(mode));
}

function familyOf(text: string): PromptDialect | null {
  if (TAG_FAMILY_RE.test(text)) {
    return "tag";
  }
  if (NATURAL_FAMILY_RE.test(text)) {
    return "natural";
  }
  return null;
}

/** 从条目上下文推断方言（不含显式声明）。 */
export function inferPromptDialect(ctx: PromptDialectContext = {}): PromptDialectResolution {
  if (isVideoTask(ctx)) {
    return {
      dialect: "video",
      reason: `按任务类型/模式推断（${ctx.taskType ?? (ctx.modes ?? []).join("/")}）`,
      source: "inferred",
    };
  }
  const candidates: Array<{ label: string; text: string }> = [
    { label: "底模族", text: ctx.baseModel ?? "" },
    { label: "模型名", text: ctx.modelName ?? "" },
    { label: "模型标签", text: (ctx.modelTags ?? []).join(" ") },
    { label: "工作流名", text: ctx.workflowName ?? "" },
  ];
  for (const candidate of candidates) {
    if (candidate.text.trim() === "") {
      continue;
    }
    const family = familyOf(candidate.text);
    if (family !== null) {
      return {
        dialect: family,
        reason: `按${candidate.label}推断（${candidate.text.trim()}）`,
        source: "inferred",
      };
    }
  }
  return {
    dialect: "natural",
    reason: "未声明方言且无法从底模族推断，按通用英文短句处理",
    source: "default",
  };
}

/** 方言解析唯一口径：显式声明优先，缺省按底模族 / 任务类型推断。 */
export function resolvePromptDialect(
  declared: unknown,
  ctx: PromptDialectContext = {},
): PromptDialectResolution {
  const explicit = normalizePromptDialect(declared);
  if (explicit !== null) {
    return { dialect: explicit, reason: "条目/入参显式声明", source: "declared" };
  }
  return inferPromptDialect(ctx);
}

/** 回包 / 日志里说明「用了哪一种方言」的一行中文。 */
export function promptDialectNote(resolution: PromptDialectResolution): string {
  return `${PROMPT_DIALECT_LABELS[resolution.dialect]}（${resolution.reason}）`;
}
