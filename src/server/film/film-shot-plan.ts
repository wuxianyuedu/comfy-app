import "server-only";
import { TRPCError } from "@trpc/server";
import { synthesizeFirstFrame } from "~/lib/comfyui/firstframe";
import { stableShotSeed } from "~/lib/film/shot-consistency";
import { SHOT_PARAM_KEYS, readShotCharacterIds } from "~/lib/film/shot-params";
import type { CharacterLora } from "~/lib/workshop/character-loras";
import { appendPromptOnce } from "~/lib/workshop/prompt-builder";
import {
  buildShotReferenceInput,
  referenceRoleAnnotation,
  type OrderedReference,
  type ReferenceRole,
} from "~/lib/workshop/reference-roles";

import { extractTailFrameUrl, resolveFilmTailFrameSource } from "./tail-frame";

export function stringListOf(raw: unknown): Array<string> {
  return Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : [];
}

function paramString(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  return typeof value === "string" ? value : "";
}

export function referencePlanOf(input: {
  characterIds?: ReadonlyArray<string> | undefined;
  characters?: ReadonlyArray<unknown> | undefined;
  params: Record<string, unknown>;
  referenceImages?: ReadonlyArray<string> | undefined;
  referenceRoles?: unknown;
}): {
  annotation: string;
  characterIds: Array<string>;
  references: Array<OrderedReference>;
  warnings: Array<string>;
} {
  const paramIds = readShotCharacterIds(input.params);
  const characterIds =
    input.characterIds !== undefined && input.characterIds.length > 0
      ? [...input.characterIds]
      : paramIds;
  const plan = buildShotReferenceInput(
    {
      characterIds,
      referenceImages: input.referenceImages ?? stringListOf(input.params["referenceImages"]),
      referenceRoles: input.referenceRoles ?? input.params["referenceRoles"],
    },
    input.characters ?? [],
  );
  return {
    annotation: plan.annotation,
    characterIds,
    references: plan.references,
    warnings: plan.warnings,
  };
}

export function seedOfShot(
  shot: { sceneHeading?: string | undefined; sceneId?: string | undefined },
  params: Record<string, unknown>,
  characterIds: ReadonlyArray<string>,
): number {
  return stableShotSeed({
    characterIds,
    override: params["seed"],
    sceneHeading: shot.sceneHeading ?? paramString(params, SHOT_PARAM_KEYS.sceneHeading),
    sceneId: shot.sceneId ?? paramString(params, SHOT_PARAM_KEYS.sceneId),
  });
}

export function videoReferencePlanOf(
  references: ReadonlyArray<OrderedReference>,
  tailFrameUrl: string | undefined,
): { annotation: string; images: Array<string>; roles: Array<ReferenceRole> } {
  const seen = new Set<string>();
  const images: Array<string> = [];
  const roles: Array<ReferenceRole> = [];
  const add = (url: string, role: ReferenceRole) => {
    if (url === "" || seen.has(url)) {
      return;
    }
    seen.add(url);
    images.push(url);
    roles.push(role);
  };
  for (const reference of references) {
    add(reference.url, reference.role);
  }
  if (tailFrameUrl !== undefined) {
    add(tailFrameUrl, "identity");
  }
  return { annotation: referenceRoleAnnotation(roles, true), images, roles };
}

export async function resolveRelayInput(opts: {
  currentShotId?: string | null | undefined;
  currentShotRowId?: string | null | undefined;
  filmId?: string | null | undefined;
  params: Record<string, unknown>;
}): Promise<{ notice?: string | undefined; tailFrameUrl?: string | undefined }> {
  const coverageFrom =
    typeof opts.params["coverageFrom"] === "string" ? opts.params["coverageFrom"] : "";
  if (coverageFrom !== "") {
    const tail = await extractTailFrameUrl(coverageFrom);
    return tail === null ? {} : { tailFrameUrl: tail };
  }
  const relayId =
    typeof opts.params["tailFrameShotId"] === "string"
      ? opts.params["tailFrameShotId"].trim()
      : typeof opts.params["continuityFromShotId"] === "string"
        ? opts.params["continuityFromShotId"].trim()
        : "";
  const legacy =
    typeof opts.params["tailFrameFrom"] === "string" ? opts.params["tailFrameFrom"].trim() : "";
  if (relayId === "" && legacy === "") {
    return {};
  }
  const resolved = await resolveFilmTailFrameSource({
    currentShotId: opts.currentShotId,
    currentShotRowId: opts.currentShotRowId,
    filmId: opts.filmId,
    params: opts.params,
    wait: true,
  });
  if (resolved.clipUrl === undefined || resolved.clipUrl === "") {
    return resolved.continuityNotice === undefined ? {} : { notice: resolved.continuityNotice };
  }
  const tail = await extractTailFrameUrl(resolved.clipUrl);
  if (tail === null) {
    return {
      notice: `尾帧接力：来源镜头 ${resolved.sourceId ?? "?"} 的片段抽尾帧失败 ⇒ 回落定稿首帧。`,
    };
  }
  return { tailFrameUrl: tail };
}

export function shotTimingOf(params: Record<string, unknown>): {
  duration: number;
  fps: number;
  frames: number;
} {
  const frames = typeof params["frames"] === "number" ? params["frames"] : 81;
  const fps = typeof params["fps"] === "number" && params["fps"] > 0 ? params["fps"] : 16;
  const duration = typeof params["duration"] === "number" ? params["duration"] : frames / fps;
  return { duration, fps, frames };
}

export function mergeShotWarnings(
  first: ReadonlyArray<string> | undefined,
  second: ReadonlyArray<string> | undefined,
): Array<string> | undefined {
  const merged = [...new Set([...(first ?? []), ...(second ?? [])])];
  return merged.length === 0 ? undefined : merged;
}

export async function synthesizeFirstFrameForShot(opts: {
  imageWorkflowId: string;
  loras?: ReadonlyArray<CharacterLora> | undefined;
  referenceAnnotation: string;
  referenceImages: ReadonlyArray<string>;
  relay: { notice?: string | undefined; tailFrameUrl?: string | undefined };
  seed: number;
  shot: { negative?: string | null | undefined; prompt: string };
  size: Parameters<typeof synthesizeFirstFrame>[0]["size"];
  userId: string;
}): Promise<{
  continuityNotice?: string;
  inputImage: string;
  tailFrameUrl?: string;
  warnings?: Array<string>;
}> {
  if (!opts.imageWorkflowId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "镜头缺少首帧，且没有配置「工作流库图类工作流 id」可用于合成首帧",
    });
  }
  const firstFrame = await synthesizeFirstFrame({
    userId: opts.userId,
    workflowId: opts.imageWorkflowId,
    ...(opts.loras === undefined || opts.loras.length === 0 ? {} : { loras: opts.loras }),
    prompt: appendPromptOnce(opts.shot.prompt, opts.referenceAnnotation),
    negative: opts.shot.negative ?? undefined,
    ...(opts.referenceImages.length === 0 ? {} : { referenceImages: [...opts.referenceImages] }),
    size: opts.size,
    seed: opts.seed,
  });
  return {
    inputImage: firstFrame.inputImageName,
    ...(opts.relay.notice === undefined ? {} : { continuityNotice: opts.relay.notice }),
    ...(opts.relay.tailFrameUrl === undefined ? {} : { tailFrameUrl: opts.relay.tailFrameUrl }),
    ...(firstFrame.warnings === undefined ? {} : { warnings: firstFrame.warnings }),
  };
}
