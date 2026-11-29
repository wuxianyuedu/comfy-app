## Fixed

- codefilm 的 esbuild 被 Turbopack 拉进模块图（`Unknown module type`：esbuild.exe /
  README.md），dev 下所有路由 500——`next.config.js` 顶层
  `serverExternalPackages: ["esbuild"]` 外部化（运行期走 Node require，不进打包图）
  （#5370）。esbuild 本身在 dependencies 内（codefilm 渲染运行期要用），standalone
  产物不受影响。
