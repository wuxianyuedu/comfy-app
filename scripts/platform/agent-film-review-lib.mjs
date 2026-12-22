/** 评审/重出动作的 CLI 解析与 tRPC 调用构造（从 agent-film-lib 拆出，控文件长度）。 */

/** @param {{reviewScript:boolean;reviseScript:boolean;reviewShot:string;reviewShotImage:string;reviewCharacter:string;autoselectShot:string;regenerateShot:string}} opts */
export function reviewActionOf(opts) {
  /** @type {Array<[string, boolean|string]>} */
  const given = [];
  if (opts.reviewScript) {
    given.push(["review-script", true]);
  }
  if (opts.reviseScript) {
    given.push(["revise-script", true]);
  }
  if (opts.reviewShot) {
    given.push(["review-shot", opts.reviewShot]);
  }
  if (opts.reviewShotImage) {
    given.push(["review-shot-image", opts.reviewShotImage]);
  }
  if (opts.reviewCharacter) {
    given.push(["review-character", opts.reviewCharacter]);
  }
  if (opts.autoselectShot) {
    given.push(["autoselect-shot", opts.autoselectShot]);
  }
  if (opts.regenerateShot) {
    given.push(["regenerate-shot", opts.regenerateShot]);
  }
  const first = given[0];
  if (given.length === 1 && first) {
    return first[0];
  }
  return given.length === 0 ? null : "__many__";
}

/** 评审/重出动作的 tRPC 调用（走 workshop.*，与 MCP 同一执行器）。 @param {{url:string;sessionId:string;reviewScript:boolean;reviseScript:boolean;reviewShot:string;reviewShotImage:string;reviewCharacter:string;autoselectShot:string;taskIds:string[];regenerateShot:string;regenMode:"gacha"|"reprompt";newPrompt:string}} opts */
export function buildReviewCall(opts) {
  const base = opts.url.replace(/\/$/, "");
  const action = reviewActionOf(opts);
  /** @type {Record<string, unknown>} */
  let json;
  let proc = "";
  switch (action) {
    case "review-script": {
      proc = "workshop.reviewScript";
      json = { sessionId: opts.sessionId };
      break;
    }
    case "revise-script": {
      proc = "workshop.reviseScript";
      json = { sessionId: opts.sessionId };
      break;
    }
    case "review-shot": {
      proc = "workshop.reviewShot";
      json = { sessionId: opts.sessionId, shotId: opts.reviewShot };
      break;
    }
    case "review-shot-image": {
      proc = "workshop.reviewShotImage";
      json = { sessionId: opts.sessionId, shotId: opts.reviewShotImage };
      break;
    }
    case "review-character": {
      proc = "workshop.reviewCharacter";
      json = { sessionId: opts.sessionId, characterId: opts.reviewCharacter };
      break;
    }
    case "autoselect-shot": {
      proc = "workshop.autoselectShot";
      json = { sessionId: opts.sessionId, shotId: opts.autoselectShot, taskIds: opts.taskIds };
      break;
    }
    case "regenerate-shot": {
      proc = "workshop.regenerateShot";
      json = {
        sessionId: opts.sessionId,
        shotId: opts.regenerateShot,
        mode: opts.regenMode,
        ...(opts.newPrompt ? { newPrompt: opts.newPrompt } : {}),
      };
      break;
    }
    default: {
      throw new Error(`未知评审动作：${String(action)}`);
    }
  }
  return { method: "POST", url: `${base}/api/trpc/${proc}`, body: { json } };
}
