## Fixed

- dev 全路由 500（ISSUE #5366 / #5372）：`src/server/codefilm/render-three.ts` 顶层 `import * as esbuild` 让
  Turbopack 把 `@esbuild/win32-x64` 包的 README.md / esbuild.exe 当模块解析（Unknown module type）。
  改为运行时 `createRequire(import.meta.url)` 加载 + 形状守卫校验 build 入口，类型改 `import type`，
  esbuild 原生包不再进静态模块图。实测无临时配置的 `pnpm dev` 下 `/workspace` 与两个 API 均 200；
  补形态回归用例防止静态 import 回流。未改 next.config.js（不触发 E2E 判据）。\n
