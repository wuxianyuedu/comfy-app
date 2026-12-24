#!/usr/bin/env node
/**
 * ci-ga-verdict-owner.mjs —— GA verdict owner 入口（稳定导出）。
 */
export {
  CALLBACK_STAGE_NAME,
  IDENTITY_BROKEN,
  IDENTITY_DENIED,
  IDENTITY_NO_CONTENT,
  IDENTITY_NO_INPUT,
  IDENTITY_NO_LINE,
  IDENTITY_READ,
  callbackStageId,
  carriesCallbackScript,
  identityFromStage,
  isVerdictStageOf,
  shapeOf,
} from "./ci-ga-verdict-owner-shared.mjs";
export {
  callbackBuildClockOf,
  identityOfCallbackLog,
  identityReadingOfCallbackLog,
  belongsToOtherRun,
  ownerOf,
} from "./ci-ga-verdict-owner-log.mjs";
export { prOfBuild } from "./ci-ga-verdict-ids.mjs";
