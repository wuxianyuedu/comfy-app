/**
 * 分层覆盖率门槛的唯一手工清单（收敛策略）。
 *
 * 三层结构：
 *   1. global     —— 全仓收集面 `src/**` 的全局底线；
 *   2. server/lib —— 核心领域目录门槛（server 与 lib 的每个子域目录）；
 *   3. keyFiles   —— 少量关键文件门槛，只保留真正不允许退化的核心模块。
 *
 * 这里只登记「哪些对象要被量」；数值由 `sync-thresholds.mjs` 基于 CI 覆盖率报告
 * （`coverage-summary.json`）生成/收紧，生成物是 `thresholds-layer-*.mjs`。
 * 新增子域时只改本清单，再跑一次同步脚本；不再手写逐文件条目。
 */
export const COVERAGE_LAYER_GROUPS = {
  global: {
    title: "全局底线",
    globs: ["src/**"],
  },
  server: {
    title: "服务端核心领域",
    globs: ["src/server/api/middleware/**", "src/server/film/**", "src/server/mcp/**"],
  },
  lib: {
    title: "lib 核心领域",
    globs: [
      "src/lib/app-settings/**",
      "src/lib/async/**",
      "src/lib/auth/**",
      "src/lib/character/**",
      "src/lib/codefilm/**",
      "src/lib/comfy/**",
      "src/lib/comfyui/**",
      "src/lib/console/**",
      "src/lib/core/**",
      "src/lib/data-location/**",
      "src/lib/db-backup/**",
      "src/lib/dom/**",
      "src/lib/drizzle-studio/**",
      "src/lib/feedback/**",
      "src/lib/film/**",
      "src/lib/history/**",
      "src/lib/llm/**",
      "src/lib/log/**",
      "src/lib/markdown/**",
      "src/lib/media/**",
      "src/lib/network/**",
      "src/lib/perf/**",
      "src/lib/process/**",
      "src/lib/production/**",
      "src/lib/project-canvas/**",
      "src/lib/review-package/**",
      "src/lib/share-token/**",
      "src/lib/shell/**",
      "src/lib/skills/**",
      "src/lib/sqlite/**",
      "src/lib/trash/**",
      "src/lib/workflow/**",
      "src/lib/workshop/**",
    ],
  },
  keyFiles: {
    title: "关键核心文件",
    globs: [
      "src/lib/comfyui/lifecycle-derive.ts",
      "src/lib/comfyui/lifecycle.ts",
      "src/lib/comfyui/reaper.ts",
      "src/lib/browser-io.ts",
      "src/lib/browser-storage.ts",
      "src/lib/time-format.ts",
      "src/lib/file-io.ts",
      "src/lib/offline-gate.ts",
    ],
  },
};
