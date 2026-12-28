import { performanceFrameRefsOf, portraitRefsOf, threeViewRefsOf } from "./acting-reference";
import { collectCharacterLoras, type CharacterLora } from "./character-loras";

/**
 * 参考图职责化（ISSUE #5298）与负向边界（ISSUE #5306）：每张参考图只负责一件事
 * （身份 / 质感 / 背景 / 服装 / 道具），并写明「不采用什么」防素材污染，
 * 借鉴 Higgsfield「一张参考一个任务」与 liblibTv 工艺手册 1.4 素材职责行。
 * 纯函数：外来职责逐项收窄，缺项回落 identity；只产出可读对照与提示词注解，不碰 IO。
 */
export const REFERENCE_ROLES = [
  "background",
  "identity",
  "performance",
  "prop",
  "texture",
  "wardrobe",
] as const;
export type ReferenceRole = (typeof REFERENCE_ROLES)[number];
export const MAX_REFERENCE_IMAGES = 16;

/**
 * 资产配方槽位词表（ISSUE #5336）：它描述「这张图在人像合成里是什么」，与上面的
 * 生图职责是**不同维度**，所以保留自己的四个键，但必须显式映射到统一职责，
 * 不再出现两套互不相认的 role 字符串。映射是单一事实来源，调用点只认这一处。
 */
export const REFERENCE_RECIPE_ROLES = ["portrait", "costume", "pose", "extra"] as const;
export type ReferenceRecipeRole = (typeof REFERENCE_RECIPE_ROLES)[number];

const RECIPE_ROLE_TO_ROLE: Record<ReferenceRecipeRole, ReferenceRole> = {
  portrait: "identity",
  costume: "wardrobe",
  pose: "identity",
  extra: "prop",
};

/** 外来槽位键 → 受控配方键（老数据认不出时归 extra）。 */
export function referenceRecipeRoleOf(raw: unknown): ReferenceRecipeRole {
  return raw === "portrait" || raw === "costume" || raw === "pose" ? raw : "extra";
}

/** 配方槽位 → 统一生图职责（供禁带文案与职责注解共用）。 */
export function referenceRoleOfRecipe(role: ReferenceRecipeRole): ReferenceRole {
  return RECIPE_ROLE_TO_ROLE[role];
}

/** 外来职责 → 受控职责；认不出一律 identity（老草稿没有这个字段，自动归位）。 */
export function referenceRoleOf(raw: unknown): ReferenceRole {
  return raw === "background" ||
    raw === "performance" ||
    raw === "texture" ||
    raw === "wardrobe" ||
    raw === "prop"
    ? raw
    : "identity";
}

/** 与图片槽逐项对齐的职责列表：缺项补 identity，多余截断。 */
export function normalizeReferenceRoles(raw: unknown, count: number): Array<ReferenceRole> {
  const entries = Array.isArray(raw) ? raw : [];
  const roles: Array<ReferenceRole> = [];
  for (let i = 0; i < Math.min(count, MAX_REFERENCE_IMAGES); i++) {
    roles.push(referenceRoleOf(entries[i]));
  }
  return roles;
}

/** 各职责的默认禁带项（ISSUE #5306）：不写「不用什么」是素材污染主因。 */
const ROLE_AVOID: Record<ReferenceRole, string> = {
  background: "图中人物、前景物件与原有构图",
  identity: "图片背景、图中其他人物与姿态",
  performance: "背景、机位与服装变化",
  prop: "人物、服装与背景",
  texture: "人物、场景布局与形状",
  wardrobe: "人物面部、发型与背景",
};

/** 表演参考的职责说明：图生图用代表帧、视频阶段用整段，都只取神态与动作。 */
export const PERFORMANCE_ROLE_NOTE = "这是表演参考，只取神态与动作";

const VIDEO_REFERENCE_EXT_RE = /\.(?:mp4|webm|mov|mkv|avi|m4v)(?:[?#].*)?$/i;

/** 地址看起来是视频文件（图生图参考槽必须拦下，避免把整段 mp4 当图片喂）。 */
export function isVideoReferenceUrl(url: string): boolean {
  return VIDEO_REFERENCE_EXT_RE.test(url.trim());
}

/** 视频阶段的表演参考职责注解（图生图用 referenceRoleAnnotation；两份共用同一条说明）。 */
export function videoPerformanceAnnotation(count: number): string {
  const parts: Array<string> = [];
  for (let i = 0; i < count; i += 1) {
    parts.push(
      `@video_${i + 1}=performance（${PERFORMANCE_ROLE_NOTE}），不采用${ROLE_AVOID.performance}`,
    );
  }
  return parts.join(", ");
}

/** 某职责的禁带文案（纯查表）。 */
export function roleAvoidOf(role: ReferenceRole): string {
  return ROLE_AVOID[role];
}

/**
 * 「槽位 ↔ 职责 ↔ 图片编号」的可读对照，写进提示词注解/日志，供人核对上传槽位是否错位。
 * `withAvoid=true`（ISSUE #5306）时每项追加「不采用<该职责默认禁带项>」，
 * 逐素材一行；默认关闭，不在短注解里膨胀提示词，由调用点按需开启。
 */
export function referenceRoleAnnotation(
  roles: ReadonlyArray<ReferenceRole>,
  withAvoid = false,
): string {
  if (roles.length === 0) {
    return "";
  }
  return roles
    .map((role, index) => {
      const base =
        role === "performance"
          ? `@image_${index + 1}=performance（${PERFORMANCE_ROLE_NOTE}）`
          : `@image_${index + 1}=${role}`;
      return withAvoid ? `${base}，不采用${ROLE_AVOID[role]}` : base;
    })
    .join(", ");
}

export type OrderedReference = { role: ReferenceRole; url: string };

/** 按 identity 职责入槽：空地址跳过、满 16 张截断。三视图与定妆照回落共用这一小步。 */
function appendIdentity(
  result: Array<OrderedReference>,
  urls: ReadonlyArray<string> | undefined,
): void {
  for (const url of urls ?? []) {
    if (url !== "" && !isVideoReferenceUrl(url) && result.length < MAX_REFERENCE_IMAGES) {
      result.push({ role: "identity", url });
    }
  }
}

/** 镜头自带图逐槽入槽：职责按槽位取，缺项回落 identity。 */
function appendShotImages(
  result: Array<OrderedReference>,
  images: ReadonlyArray<string>,
  roles: ReadonlyArray<ReferenceRole> | undefined,
): void {
  for (let i = 0; i < images.length && result.length < MAX_REFERENCE_IMAGES; i++) {
    const url = images[i] ?? "";
    if (url !== "" && !isVideoReferenceUrl(url)) {
      result.push({ role: roles?.[i] ?? "identity", url });
    }
  }
}

/** 把镜头参考图与角色表演参考合成一条带职责的列表（身份在前，其余按槽位顺序）。 */
export function orderedReferences(opts: {
  performance?: ReadonlyArray<string>;
  /** 出场角色定妆照：按出场顺序入槽，按 identity 职责锁角色身份。 */
  portraits?: ReadonlyArray<string>;
  shotImages?: ReadonlyArray<string>;
  shotRoles?: ReadonlyArray<ReferenceRole>;
  threeViews?: ReadonlyArray<string>;
}): Array<OrderedReference> {
  const result: Array<OrderedReference> = [];
  /* 身份参考（定妆照 / 三视图）最前：角色一致性优先，不因镜头自带参考图而丢。 */
  appendIdentity(result, opts.threeViews);
  appendIdentity(result, opts.portraits);
  /* 镜头自带图其次：保留导演指定的构图/道具/背景等槽位语义。 */
  appendShotImages(result, opts.shotImages ?? [], opts.shotRoles);
  /* 表演/氛围参考最后：槽位不够时优先截掉它，而不是挤掉身份参考。 */
  for (const url of opts.performance ?? []) {
    if (url !== "" && !isVideoReferenceUrl(url) && result.length < MAX_REFERENCE_IMAGES) {
      result.push({ role: "performance", url });
    }
  }
  return result;
}

/** 界面与自主 run 共用同一份镜头参考图输入：来源、顺序、职责注解与角色 LoRA 都从这里取。 */
export type ShotReferenceSource = {
  characterIds?: ReadonlyArray<string>;
  referenceImages?: ReadonlyArray<string> | undefined;
  referenceRoles?: unknown;
};

export type ShotReferenceInput = {
  /** 与 `references` 逐槽对齐的提示词注解（含默认禁带项）。 */
  annotation: string;
  /** 本次进入 references 的身份参考（定妆照/三视图）数量。 */
  identityReferenceCount: number;
  loras: Array<CharacterLora>;
  references: Array<OrderedReference>;
  warnings: Array<string>;
};

/**
 * 同一镜头的参考图注入口径：表演参考 → 三视图 → 定妆照回落 / 镜头参考图逐槽职责。
 * 界面手动生图与自主 run 都调用这里，避免两边各拼一遍导致注解或顺序漂移。
 */
export function buildShotReferenceInput(
  shot: ShotReferenceSource,
  characters: ReadonlyArray<unknown>,
): ShotReferenceInput {
  const characterIds = shot.characterIds ?? [];
  const shotImages = shot.referenceImages ?? [];
  const performance = performanceFrameRefsOf(characters, characterIds);
  const threeViews = threeViewRefsOf(characters, characterIds);
  const portraits = portraitRefsOf(characters, characterIds);
  const references = orderedReferences({
    performance,
    portraits,
    shotImages,
    shotRoles: normalizeReferenceRoles(shot.referenceRoles, shotImages.length),
    threeViews,
  });
  const usable = (urls: ReadonlyArray<string>) =>
    urls.filter((url) => url !== "" && !isVideoReferenceUrl(url)).length;
  const candidates =
    usable(performance) +
    usable(threeViews) +
    (shotImages.some((url) => url !== "" && !isVideoReferenceUrl(url))
      ? usable(shotImages)
      : usable(portraits));
  const warnings: Array<string> = [];
  if (candidates > references.length) {
    warnings.push(
      `参考图共 ${candidates} 张，超过 ${MAX_REFERENCE_IMAGES} 张槽上限，已忽略 ${candidates - references.length} 张`,
    );
  }
  const identityReferenceCount = usable(threeViews) + usable(portraits);
  return {
    annotation: referenceRoleAnnotation(
      references.map((reference) => reference.role),
      true,
    ),
    identityReferenceCount,
    loras: collectCharacterLoras(characters, characterIds),
    references,
    warnings,
  };
}

/** 被截断参考图的可读名：URL 取末段文件名，data URL 给占位名。 */
export function referenceLabelOf(url: string): string {
  if (url.startsWith("data:")) {
    return "data 图";
  }
  const clean = url.split(/[?#]/)[0] ?? url;
  const tail = clean.split("/").filter(Boolean).pop();
  return tail !== undefined && tail !== "" ? tail : url;
}
