/**
 * 把 `test-layers.mjs` 的分类结果变成 vitest `projects` 配置（＃7913）。
 *
 * 为什么不写死 glob：gate / integration 的归属跟着**文件内容**（是否引用 `scripts/**`）与
 * 目录约定走；这里读一次磁盘，把每层拆成 node / happy-dom 两档，避免在两个配置里各抄
 * 一份 glob 清单（§12.12 的字面孪生）。DOM 归属仍复用 `vitest.config.ts` 的
 * `DOM_TEST_GLOBS`（与 `check-test-environment.cjs` 同一份口径）。
 */
import { createRequire } from "node:module";

import { classifyAll } from "./test-layers.mjs";

const require = createRequire(import.meta.url);
const { matchesAny } = require("./vitest-projects.cjs");

/** 把仓库相对路径变成 vitest include 里的字面 glob（括号等元字符转义）。 */
/** @param {string} rel */
function globLiteral(rel) {
  return rel.replaceAll(/[\\[\]{}()*?]/g, (ch) => `\\${ch}`);
}

/**
 * @param {Array<"unit" | "integration" | "gate">} layers 要包含的层名（顺序即 project 顺序）
 * @param {{root?: string, domGlobs?: string[]}} [options]
 * @returns {Array<{test: {name: string, environment: string, include: string[]}}>}
 */
export function layerProjects(layers, options = {}) {
  const root = options.root ?? process.cwd();
  const domGlobs = options.domGlobs ?? [];
  const all = classifyAll(root);
  /** @type {Array<{test: {name: string, environment: string, include: string[]}}>} */
  const projects = [];
  for (const layer of layers) {
    const files = all[layer];
    const nodeFiles = files.filter((rel) => !matchesAny(rel, domGlobs)).map(globLiteral);
    const domFiles = files.filter((rel) => matchesAny(rel, domGlobs)).map(globLiteral);
    if (nodeFiles.length > 0) {
      projects.push({
        test: { name: `${layer}-node`, environment: "node", include: nodeFiles },
      });
    }
    if (domFiles.length > 0) {
      projects.push({
        test: { name: `${layer}-happy-dom`, environment: "happy-dom", include: domFiles },
      });
    }
  }
  return projects;
}
