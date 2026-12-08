## Fixed

- 修 `pnpm deps:unused` 清单不可信（ISSUE #6311）：入口改为跨平台外壳 `scripts/devtools/deps-unused.mjs`，注入 `SKIP_ENV_VALIDATION=1` 后起本地 knip —— knip 把 `next.config.js` 当配置入口加载时会触发 `src/env.js` 校验，在缺 `.env` 上下文的静态分析里打两屏 zod 错。`knip.json` 登记字符串路径入口（`three-page-script.ts` 由 esbuild 按路径 bundle、`tests/stubs/server-only.ts` 由 vitest alias 映射）、架构锚点 `src/lib/core/index.ts`（被用例按文本断言）与配置键 / 动态路径消费方（`eslint-import-resolver-oxc` / `eslint-plugin-jsx-a11y` / `typedoc`）。清单现在只剩真问题（本次为 4 个整文件零引用，见 #6312），契约测试同步钉住新口径。
