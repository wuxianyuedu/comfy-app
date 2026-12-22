import type { Character, Shot } from "~/lib/workshop/types";
import { buildCharacterNegative, buildCharacterPrompt } from "~/lib/workshop/prompt-builder";
import {
  normalizeReferenceRoles,
  orderedReferences,
  referenceRoleAnnotation,
} from "~/lib/workshop/reference-roles";
import { performanceRefsOf, threeViewRefsOf } from "~/lib/workshop/acting-reference";
import type * as workshopRepo from "~/server/workshop/repository";

import type { RenderShotImageInput } from "~/server/mcp/media-executor";

function pickPrompt(shot: { description: string; negativePrompt?: string; prompt?: string }): {
  negative?: string;
  prompt: string;
} {
  return {
    prompt: shot.prompt !== undefined && shot.prompt !== "" ? shot.prompt : shot.description,
    negative:
      shot.negativePrompt !== undefined && shot.negativePrompt !== ""
        ? shot.negativePrompt
        : undefined,
  };
}

export function resolveImagePrompt(
  input: RenderShotImageInput,
  state: NonNullable<Awaited<ReturnType<typeof workshopRepo.getSession>>>,
  shot: Shot | undefined,
  character: Character | undefined,
): { negative?: string; prompt: string; referenceImages: Array<string> } {
  if (shot) {
    const p = pickPrompt(shot);
    const shotImages = input.referenceImages ?? shot.referenceImages ?? [];
    const roles = normalizeReferenceRoles(
      input.referenceRoles ?? shot.referenceRoles,
      shotImages.length,
    );
    const refs = orderedReferences({
      performance: performanceRefsOf(state.characters, shot.characterIds),
      shotImages,
      shotRoles: roles,
      threeViews: threeViewRefsOf(state.characters, shot.characterIds),
    });
    const annotation = referenceRoleAnnotation(
      refs.map((r) => r.role),
      true,
    );
    const base = input.prompt ?? p.prompt;
    return {
      prompt: annotation === "" ? base : `${base}, ${annotation}`,
      negative: input.negative ?? p.negative,
      referenceImages: refs.map((r) => r.url),
    };
  }
  if (!character) {
    throw new Error("renderShotImage 需要有效的 shotId 或 characterId");
  }
  return {
    prompt: input.prompt ?? buildCharacterPrompt(character),
    negative: input.negative ?? (buildCharacterNegative(character) || undefined),
    referenceImages: [],
  };
}
