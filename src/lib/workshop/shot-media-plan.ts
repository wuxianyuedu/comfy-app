/**
 * 工坊镜头 / 角色生图计划的唯一纯函数口径。
 *
 * 界面、自主 run、MCP 服务端编排三处此前各拼一遍提示词、参考图、负向词与种子，
 * 结果同一张分镜在不同入口可能得到不同的图。这里收口成一份纯函数：
 * 只吃镜头 / 角色 / 项目元信息与显式覆写，不碰 IO、DB、随机源以外的全局。
 */
import { randomSeed } from "~/lib/comfyui/random-seed";
import { stableShotSeed } from "~/lib/film/shot-consistency";
import { shotSizeFor } from "~/lib/film/film-size";
import { asRecord } from "~/lib/is-record";
import type { SizeSpec } from "~/lib/media/size-presets";
import {
  appendPromptOnce,
  buildCharacterNegative,
  dedupeNegativeText,
} from "~/lib/workshop/prompt-builder";
import { resolveShotModelPrompt } from "~/lib/workshop/prompt-compiler";
import {
  appendPortraitConstraints,
  compileCharacterPortraitPrompt,
  PORTRAIT_SIZE,
} from "~/lib/workshop/portrait-prompt";
import {
  resolvePromptDialect,
  type PromptDialect,
  type PromptDialectContext,
  type PromptDialectResolution,
} from "~/lib/workshop/prompt-dialect";
import { buildShotReferenceInput } from "~/lib/workshop/reference-roles";
import { shotSeedOf } from "~/lib/workshop/storyboard-quality";
import {
  linkedCharacterNames,
  visualBibleForCharacter,
  visualBibleForShot,
  visualBibleForbidden,
} from "~/lib/workshop/visual-bible";
import type { Character, ProjectMeta, Scene, Shot, StyleRef } from "~/lib/workshop/types";

export type MediaPromptMeta = Pick<ProjectMeta, "negativeExtra" | "visualBible">;

export type ShotImageOverrides = {
  /** 方言推断上下文（工作流 / 模型条目信息）；与 promptDialect 二选一。 */
  dialectContext?: PromptDialectContext;
  force?: boolean;
  negative?: string;
  /** 覆盖镜头 / 角色的默认提示词。 */
  prompt?: string;
  /** 显式方言（入参覆盖工作流声明）；缺省按 dialectContext 推断。 */
  promptDialect?: PromptDialect;
  referenceImages?: Array<string>;
  referenceRoles?: Array<string>;
  /** 镜头所在场景（供模型提示词编译；缺省时只用镜头自身字段）。 */
  scene?: Scene;
  seed?: number;
  size?: SizeSpec;
  /** 镜头关联风格（画风触发词前置）；缺省用角色 styleTags。 */
  style?: StyleRef;
};

export type ShotImagePlan = {
  identityReferenceCount: number;
  loras: ReturnType<typeof buildShotReferenceInput>["loras"];
  negative?: string;
  prompt: string;
  /** 本次模型提示词使用的方言与依据（回包说明用）。 */
  promptDialect: PromptDialectResolution;
  referenceImages: Array<string>;
  seed: number;
  size: SizeSpec;
  warnings: Array<string>;
};

export type CharacterImagePlan = {
  negative?: string;
  prompt: string;
  promptDialect: PromptDialectResolution;
  seed: number;
  size: SizeSpec;
  warnings: Array<string>;
};

/** 镜头默认提示词：已润色的 prompt 优先，没有才回落画面描述。 */
export function shotPromptBase(shot: Pick<Shot, "description" | "prompt">): string {
  return shot.prompt || shot.description;
}

/** 镜头种子：显式 seed > 镜头已存种子（草图 / 上次正式图）> 角色 + 场景派生稳定种子。 */
export function resolveShotSeed(
  shot: {
    characterIds?: ReadonlyArray<string>;
    params?: unknown;
    sceneHeading?: string;
    sceneId?: string;
  },
  seed?: number,
): number {
  if (seed !== undefined) {
    return seed;
  }
  const stored = shotSeedOf(shot.params);
  if (stored !== null) {
    return stored;
  }
  return stableShotSeed({
    ...(shot.characterIds === undefined ? {} : { characterIds: shot.characterIds }),
    ...(shot.sceneHeading === undefined ? {} : { sceneHeading: shot.sceneHeading }),
    ...(shot.sceneId === undefined ? {} : { sceneId: shot.sceneId }),
  });
}

/** 同一张分镜的生图计划：提示词、参考图（含职责注解 / 定妆照回落）、LoRA、负向词、种子、尺寸。 */
export function planShotImage(
  shot: Shot,
  characters: ReadonlyArray<unknown>,
  meta: MediaPromptMeta,
  overrides: ShotImageOverrides = {},
): ShotImagePlan {
  const referenceInput = buildShotReferenceInput(
    {
      ...shot,
      ...(overrides.referenceImages === undefined
        ? {}
        : { referenceImages: overrides.referenceImages }),
      ...(overrides.referenceRoles === undefined
        ? {}
        : { referenceRoles: overrides.referenceRoles }),
    },
    characters,
  );
  const linkedNames = linkedCharacterNames(characters, shot.characterIds);
  const basePrompt = appendPromptOnce(
    overrides.prompt ?? shotPromptBase(shot),
    visualBibleForShot(meta, linkedNames),
  );
  const dialect = resolvePromptDialect(overrides.promptDialect, overrides.dialectContext);
  const prompt =
    overrides.prompt === undefined
      ? resolveShotModelPrompt({
          characters,
          dialect: dialect.dialect,
          meta,
          scene: overrides.scene,
          shot,
          style: overrides.style,
        })
      : basePrompt;
  const negative = dedupeNegativeText([
    overrides.negative ?? (shot.negativePrompt || ""),
    meta.negativeExtra,
    ...visualBibleForbidden(meta),
  ]);
  return {
    identityReferenceCount: referenceInput.identityReferenceCount,
    loras: referenceInput.loras,
    ...(negative === "" ? {} : { negative }),
    prompt,
    promptDialect: dialect,
    referenceImages: referenceInput.references.map((reference) => reference.url),
    seed: resolveShotSeed(shot, overrides.seed),
    size: shotSizeFor(overrides.size ?? asRecord(shot.params)?.["size"]),
    warnings: referenceInput.warnings,
  };
}

/** 角色定妆照计划：提示词、负向词、种子与（可选的）显式尺寸。 */
export function planCharacterImage(
  character: Character,
  meta: MediaPromptMeta,
  overrides: Pick<
    ShotImageOverrides,
    "dialectContext" | "negative" | "prompt" | "promptDialect" | "seed" | "size" | "style"
  > = {},
): CharacterImagePlan {
  const dialect = resolvePromptDialect(overrides.promptDialect, overrides.dialectContext);
  const prompt =
    overrides.prompt === undefined
      ? compileCharacterPortraitPrompt({
          character,
          dialect: dialect.dialect,
          meta,
          style: overrides.style,
        })
      : appendPortraitConstraints(
          appendPromptOnce(overrides.prompt, visualBibleForCharacter(meta, character.name)),
        );
  const characterNegative = dedupeNegativeText([
    overrides.negative ?? (buildCharacterNegative(character, undefined, meta) || ""),
    meta.negativeExtra,
    ...visualBibleForbidden(meta),
  ]);
  return {
    ...(characterNegative === "" ? {} : { negative: characterNegative }),
    prompt,
    promptDialect: dialect,
    seed: overrides.seed ?? randomSeed(),
    size: overrides.size ?? PORTRAIT_SIZE,
    warnings: [],
  };
}
