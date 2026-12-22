import "server-only";

import {
  autoselectShotImage,
  regenerateShot,
  reviewContent,
  reviewScript,
  reviewShotImage,
  reviseScript,
} from "~/server/agent/review";
import type {
  AutoselectShotInput,
  RegenerateShotInput,
  ReviewCharacterInput,
  ReviewScriptInput,
  ReviewShotInput,
  ReviseScriptInput,
  WorkshopMediaExecutor,
} from "~/server/mcp/media-executor";

type Owner = { projectId: string; userId: string };

export function reviewMethods(
  resolveOwner: (sessionId: string) => Promise<Owner>,
): Pick<
  WorkshopMediaExecutor,
  | "autoselectShot"
  | "regenerateShot"
  | "reviewCharacter"
  | "reviewScript"
  | "reviewShot"
  | "reviewShotImageReview"
  | "reviseScript"
> {
  return {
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
