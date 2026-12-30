import path from "node:path";

import base, { DOM_TEST_GLOBS } from "./vitest.config.ts";
import { layerProjects } from "./scripts/affected-tests/vitest-layer-config.mjs";

const root = path.resolve(import.meta.dirname);
const baseTest = base.test ?? {};

/** gate 层：scripts/ci、scripts/gates、ship、文档/配置校验脚本的测试（＃7913）。 */
const config = {
  ...base,
  test: {
    ...baseTest,
    projects: layerProjects(["gate"], { root, domGlobs: DOM_TEST_GLOBS }),
  },
};

export default config;
