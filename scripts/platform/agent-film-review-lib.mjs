/** 评审/重出动作的 CLI 解析与 tRPC 调用构造（从 agent-film-lib 拆出，控文件长度）。 */

import { applyArgCheck, parseEnumArg, REGEN_MODES } from "./agent-film-options-lib.mjs";

/**
 * parseReviewArg 写入的字段（完整形状见 agent-film-lib.mjs 的 FilmCliOpts）。
 * @typedef {{
 *   sessionId:string; reviewScript:boolean; reviseScript:boolean; reviewShot:string; reviewShotImage:string;
 *   reviewCharacter:string; autoselectShot:string; taskIds:string[]; regenerateShot:string;
 *   regenMode:"gacha"|"reprompt"; newPrompt:string; scriptRevisions:boolean; restoreScriptRevision:string;
 *   argErrors?:string[];
 * }} ReviewOpts */

/** @param {{reviewScript:boolean;reviseScript:boolean;reviewShot:string;reviewShotImage:string;reviewCharacter:string;autoselectShot:string;regenerateShot:string;scriptRevisions:boolean;restoreScriptRevision:string}} opts */
export function reviewActionOf(opts) {
  /** @type {Array<[string, boolean|string]>} */
  const given = [];
  if (opts.reviewScript) {
    given.push(["review-script", true]);
  }
  if (opts.reviseScript) {
    given.push(["revise-script", true]);
  }
  if (opts.scriptRevisions) {
    given.push(["script-revisions", true]);
  }
  if (opts.restoreScriptRevision) {
    given.push(["restore-script-revision", opts.restoreScriptRevision]);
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
  if (given.length === 1) {
    return given[0]?.[0] ?? null;
  }
  return given.length === 0 ? null : "__many__";
}

/** 评审/重出动作的 tRPC 调用（走 workshop.*，与 MCP 同一执行器）。
 *  @param {{url:string;sessionId:string;reviewScript:boolean;reviseScript:boolean;reviewShot:string;reviewShotImage:string;reviewCharacter:string;autoselectShot:string;taskIds:string[];regenerateShot:string;regenMode:"gacha"|"reprompt";newPrompt:string;scriptRevisions:boolean;restoreScriptRevision:string}} opts
 *  @returns {{ method:"POST"|"GET"; url:string; body?:Record<string,unknown> }} */
export function buildReviewCall(opts) {
  const base = opts.url.replace(/\/$/, "");
  const action = reviewActionOf(opts);
  if (action === "script-revisions") {
    const input = encodeURIComponent(JSON.stringify({ json: { sessionId: opts.sessionId } }));
    return {
      method: "GET",
      url: `${base}/api/trpc/workshop.scriptRevisions?input=${input}`,
      body: undefined,
    };
  }
  /** @type {{proc: string, json: Record<string, unknown>}} */
  const call = (() => {
    switch (action) {
      case "review-script": {
        return { proc: "workshop.reviewScript", json: { sessionId: opts.sessionId } };
      }
      case "revise-script": {
        return { proc: "workshop.reviseScript", json: { sessionId: opts.sessionId } };
      }
      case "restore-script-revision": {
        return {
          proc: "workshop.restoreScriptRevision",
          json: { sessionId: opts.sessionId, revisionId: opts.restoreScriptRevision },
        };
      }
      case "review-shot": {
        return {
          proc: "workshop.reviewShot",
          json: { sessionId: opts.sessionId, shotId: opts.reviewShot },
        };
      }
      case "review-shot-image": {
        return {
          proc: "workshop.reviewShotImage",
          json: { sessionId: opts.sessionId, shotId: opts.reviewShotImage },
        };
      }
      case "review-character": {
        return {
          proc: "workshop.reviewCharacter",
          json: { sessionId: opts.sessionId, characterId: opts.reviewCharacter },
        };
      }
      case "autoselect-shot": {
        return {
          proc: "workshop.autoselectShot",
          json: { sessionId: opts.sessionId, shotId: opts.autoselectShot, taskIds: opts.taskIds },
        };
      }
      case "regenerate-shot": {
        return {
          proc: "workshop.regenerateShot",
          json: {
            sessionId: opts.sessionId,
            shotId: opts.regenerateShot,
            mode: opts.regenMode,
            ...(opts.newPrompt ? { newPrompt: opts.newPrompt } : {}),
          },
        };
      }
      default: {
        throw new Error(`未知评审动作：${String(action)}`);
      }
    }
  })();
  return { method: "POST", url: `${base}/api/trpc/${call.proc}`, body: { json: call.json } };
}

/** 解析 review 相关参数，命中返回 true。 @param {ReviewOpts} opts @param {string} a @param {() => string} next */
export function parseReviewArg(opts, a, next) {
  switch (a) {
    case "--session": {
      opts.sessionId = next();
      return true;
    }
    case "--review-script": {
      opts.reviewScript = true;
      return true;
    }
    case "--revise-script": {
      opts.reviseScript = true;
      return true;
    }
    case "--script-revisions": {
      opts.scriptRevisions = true;
      return true;
    }
    case "--restore-script-revision": {
      opts.restoreScriptRevision = next();
      return true;
    }
    case "--review-shot": {
      opts.reviewShot = next();
      return true;
    }
    case "--review-shot-image": {
      opts.reviewShotImage = next();
      return true;
    }
    case "--review-character": {
      opts.reviewCharacter = next();
      return true;
    }
    case "--autoselect-shot": {
      opts.autoselectShot = next();
      return true;
    }
    case "--task-ids": {
      opts.taskIds = next()
        .split(",")
        .map((/** @type {string} */ x) => x.trim())
        .filter(Boolean);
      return true;
    }
    case "--regenerate-shot": {
      opts.regenerateShot = next();
      return true;
    }
    case "--mode": {
      applyArgCheck(opts, parseEnumArg("--mode", next(), REGEN_MODES), (value) => {
        opts.regenMode = value;
      });
      return true;
    }
    case "--new-prompt": {
      opts.newPrompt = next();
      return true;
    }
    default: {
      return false;
    }
  }
}
