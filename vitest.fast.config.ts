import path from "node:path";

import base, { DOM_TEST_GLOBS } from "./vitest.config.ts";
import { layerProjects } from "./scripts/affected-tests/vitest-layer-config.mjs";

const root = path.resolve(import.meta.dirname);
const baseTest = base.test ?? {};

/** 默认 `pnpm test`：unit + integration；gate/CI 测试走 `pnpm test:gates`（＃7913）。 */
const config = {
  ...base,
  test: {
    ...baseTest,
    projects: layerProjects(["unit", "integration"], { root, domGlobs: DOM_TEST_GLOBS }),
  },
};

export default config;
