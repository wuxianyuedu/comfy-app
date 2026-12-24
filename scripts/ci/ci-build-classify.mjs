#!/usr/bin/env node
/**
 * ci-build-classify.mjs —— 把一次平台构建的**逐格读数**分成「绿 / 真失败 / 被取消」三档
 * 的**全部判断**入口（规范 §13.5.27）。
 *
 * 判断主体拆在 `ci-build-classify-support.mjs` / `ci-build-classify-lookup.mjs`。
 * 本文件保留稳定导出面，并保留 `classifyBuildOutcome` / `progressReadout` 的同名定义
 * 以满足现有契约测试。
 */

import { buildSignature } from "../ship/ship-build.mjs";
import {
  cancelledCause,
  classifyBuildOutcomeCore,
  classifyStages,
  downstreamSkipped,
  pipelineSn,
} from "./ci-build-classify-support.mjs";
import {
  GA_READOUT_STAGE_NAME,
  failedStageNames,
  findStageMatches,
  gaReadoutStage,
  inFlightStages,
  stageInFlight,
  stalledStages,
  stallReadout,
} from "./ci-build-classify-lookup.mjs";

/** 退出码三态（与 `ship-core.mjs` 的 `CODE` 同一口径）。 */
export const CODE = { GREEN: 0, RED: 1, NOT_RUN: 2 };

/**
 * 整条构建的分类（稳定导出入口；实现见 support）。
 *
 * @param {any} json
 */
export function classifyBuildOutcome(/** @type {any} */ json) {
  return classifyBuildOutcomeCore(json);
}

export function progressReadout(/** @type {any} */ json, /** @type {string} */ sn = "") {
  const flying = inFlightStages(json);
  return {
    signature: buildSignature(json, sn),
    flyingCount: flying.count,
    flyingNames: flying.names,
  };
}

export {
  cancelledCause,
  pipelineSn,
  inFlightStages,
  findStageMatches,
  stageInFlight,
  failedStageNames,
  gaReadoutStage,
  stalledStages,
  stallReadout,
  GA_READOUT_STAGE_NAME,
  classifyStages,
  downstreamSkipped,
};
