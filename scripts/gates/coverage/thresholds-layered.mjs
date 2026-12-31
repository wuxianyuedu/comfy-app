/**
 * 分层覆盖率门槛聚合出口：全局底线 + 核心领域目录 + 少量关键文件。
 * 具体清单在 `layer-inventory.mjs`，数值由 `sync-thresholds.mjs` 从 CI 报告同步。
 */
import { COVERAGE_THRESHOLDS as GLOBAL } from "./thresholds-layer-global.mjs";
import { COVERAGE_THRESHOLDS as SERVER } from "./thresholds-layer-server.mjs";
import { COVERAGE_THRESHOLDS as LIB } from "./thresholds-layer-lib.mjs";
import { COVERAGE_THRESHOLDS as KEY_FILES } from "./thresholds-layer-key-files.mjs";

export const COVERAGE_LAYERED_GROUPS = {
  global: GLOBAL,
  server: SERVER,
  lib: LIB,
  keyFiles: KEY_FILES,
};

export const COVERAGE_THRESHOLDS = {
  ...GLOBAL,
  ...SERVER,
  ...LIB,
  ...KEY_FILES,
};
