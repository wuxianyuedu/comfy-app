import path from "node:path";

import base, { DOM_TEST_GLOBS } from "./vitest.config.ts";
import { layerProjects } from "./scripts/affected-tests/vitest-layer-config.mjs";

const root = path.resolve(import.meta.dirname);
const baseTest = base.test ?? {};

/** unit 层：纯函数 / hooks / 组件行为；不含 gate 与 integration（＃7913）。 */
const config = {
  ...base,
  test: {
    ...baseTest,
    projects: layerProjects(["unit"], { root, domGlobs: DOM_TEST_GLOBS }),
  },
};

export default config;
