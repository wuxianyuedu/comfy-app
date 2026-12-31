import path from "node:path";

import base, { DOM_TEST_GLOBS } from "./vitest.config.ts";
import { layerProjects } from "./scripts/affected-tests/vitest-layer-config.mjs";

const root = path.resolve(import.meta.dirname);
const baseTest = base.test ?? {};

/** integration 层：tRPC router / 临时 SQLite / 文件系统 / API 路由（＃7913）。 */
const config = {
  ...base,
  test: {
    ...baseTest,
    projects: layerProjects(["integration"], { root, domGlobs: DOM_TEST_GLOBS }),
  },
};

export default config;
