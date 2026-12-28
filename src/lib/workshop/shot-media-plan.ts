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
  buildCharacterPrompt,
} from "~/lib/workshop/prompt-builder";
import { buildShotReferenceInput } from "~/lib/workshop/reference-roles";
import { shotSeedOf } from "~/lib/workshop/storyboard-quality";
import type { Character, ProjectMeta, Shot } from "~/lib/workshop/types";

export type MediaPromptMeta = Pick<ProjectMeta, "negativeExtra" | "visualBible">;

export type ShotImageOverrides = {
  force?: boolean;
  negative?: string;
  /** 覆盖镜头 / 角色的默认提示词。 */
  prompt?: string;
  referenceImages?: Array<string>;
  referenceRoles?: Array<string>;
  seed?: number;
  size?: SizeSpec;
};

export type ShotImagePlan = {
  loras: ReturnType<typeof buildShotReferenceInput>["loras"];
  negative?: string;
  prompt: string;
  referenceImages: Array<string>;
  seed: number;
  size: SizeSpec;
  warnings: Array<string>;
};

export type CharacterImagePlan = {
  negative?: string;
  prompt: string;
  seed: number;
  size?: SizeSpec;
  warnings: Array<string>;
};

/** 镜头默认提示词：已润色的 prompt 优先，没有才回落画面描述。 */
export function shotPromptBase(shot: Pick<Shot, "description" | "prompt">): string {
  return shot.prompt || shot.description;
}

/** 镜头种子：显式 seed > 镜头已存种子（草图 / 上次正式图）> 角色 + 场景 + rev 派生稳定种子。
 *  `rev` 进派生：`applyShotRedo` 清掉已存种子并把 rev + 1，下一次重出就拿到不同的种子。 */
export function resolveShotSeed(
  shot: {
    characterIds?: ReadonlyArray<string>;
    params?: unknown;
    rev?: number;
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
    ...(shot.rev === undefined ? {} : { rev: shot.rev }),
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
  const basePrompt = appendPromptOnce(overrides.prompt ?? shotPromptBase(shot), meta.visualBible);
  const prompt = appendPromptOnce(basePrompt, referenceInput.annotation);
  const negative = appendPromptOnce(
    overrides.negative ?? (shot.negativePrompt || ""),
    meta.negativeExtra,
  );
  return {
    loras: referenceInput.loras,
    ...(negative === "" ? {} : { negative }),
    prompt,
    referenceImages: referenceInput.references.map((reference) => reference.url),
    seed: resolveShotSeed(shot, overrides.seed),
    size: shotSizeFor(overrides.size ?? asRecord(shot.params)?.size),
    warnings: referenceInput.warnings,
  };
}

/** 角色定妆照计划：提示词、负向词、种子与（可选的）显式尺寸。 */
export function planCharacterImage(
  character: Character,
  meta: MediaPromptMeta,
  overrides: Pick<ShotImageOverrides, "negative" | "prompt" | "seed" | "size"> = {},
): CharacterImagePlan {
  const prompt = appendPromptOnce(
    overrides.prompt ?? buildCharacterPrompt(character, undefined, meta),
    meta.visualBible,
  );
  const characterNegative = appendPromptOnce(
    overrides.negative ?? (buildCharacterNegative(character, undefined, meta) || ""),
    meta.negativeExtra,
  );
  return {
    ...(characterNegative === "" ? {} : { negative: characterNegative }),
    prompt,
    seed: overrides.seed ?? randomSeed(),
    ...(overrides.size === undefined ? {} : { size: overrides.size }),
    warnings: [],
  };
}
