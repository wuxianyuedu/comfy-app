import "server-only";

import {
  autoselectShotImage,
  regenerateShot,
  reviewContent,
  reviewScript,
  reviewShotImage,
  reviseScript,
} from "~/server/agent/review";
import {
  listScriptRevisions as listScriptRevisionsForProject,
  restoreScriptRevision as restoreScriptRevisionForProject,
} from "~/server/agent/script-revisions";
import * as workshopRepo from "~/server/workshop/repository";

import type {
  AutoselectShotInput,
  ListScriptRevisionsInput,
  RegenerateShotInput,
  RestoreScriptRevisionInput,
  ReviewCharacterInput,
  ReviewScriptInput,
  ReviewShotInput,
  ReviseScriptInput,
  WorkshopMediaExecutor,
} from "~/server/mcp/media-executor";

export type Owner = { projectId: string; userId: string };

export function reviewMethods(
  resolveOwner: (sessionId: string) => Promise<Owner>,
): Pick<
  WorkshopMediaExecutor,
  | "autoselectShot"
  | "listScriptRevisions"
  | "regenerateShot"
  | "restoreScriptRevision"
  | "reviewCharacter"
  | "reviewScript"
  | "reviewShot"
  | "reviewShotImageReview"
  | "reviseScript"
> {
  return {
    async listScriptRevisions(input: ListScriptRevisionsInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      return listScriptRevisionsForProject(userId, projectId);
    },
    async restoreScriptRevision(input: RestoreScriptRevisionInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      return restoreScriptRevisionForProject(userId, projectId, input.revisionId);
    },
    async autoselectShot(input: AutoselectShotInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      return autoselectShotImage(userId, projectId, input.shotId, input.taskIds);
    },
    async regenerateShot(input: RegenerateShotInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      await regenerateShot(userId, projectId, input.shotId, input.mode, input.newPrompt);
      return { ok: true };
    },
    async reviewCharacter(input: ReviewCharacterInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      const verdict = await reviewContent(userId, projectId, "character", input.characterId);
      return { verdict };
    },
    async reviewScript(input: ReviewScriptInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      return reviewScript(userId, projectId);
    },
    async reviewShot(input: ReviewShotInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      const verdict = await reviewContent(userId, projectId, "shot", input.shotId);
      return { verdict };
    },
    async reviewShotImageReview(input: ReviewShotInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      const verdict = await reviewShotImage(userId, projectId, input.shotId);
      return { verdict };
    },
    async reviseScript(input: ReviseScriptInput): Promise<unknown> {
      const { userId, projectId } = await resolveOwner(input.sessionId);
      const markdown = await reviseScript(userId, projectId);
      return { markdown };
    },
  };
}

export type ImageWriteBackTarget = { characterId?: string; shotId?: string };

/** 会话态回写：生图成功后把产物落回镜头/角色（与执行器共享）。 */
export async function writeBackImageToSession(
  sessionId: string,
  target: ImageWriteBackTarget,
  imageUrl: string,
  prompt: string,
  seed?: number,
): Promise<void> {
  const fresh = await workshopRepo.getSession(sessionId);
  if (!fresh) {
    return;
  }
  if (target.shotId) {
    const shot = fresh.shots.find((s) => s.id === target.shotId);
    if (shot) {
      shot.imageUrl = imageUrl;
      shot.status = "done";
      if (seed !== undefined) {
        shot.params = { ...shot.params, seed };
      }
    }
  } else if (target.characterId) {
    const character = fresh.characters.find((c) => c.id === target.characterId);
    if (character) {
      character.positivePrompt = prompt;
    }
  }
  await workshopRepo.updateState(sessionId, fresh);
}
