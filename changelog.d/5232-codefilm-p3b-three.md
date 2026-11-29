## Added

- 代码驱动影片 P3-B②（#5232）：Three.js headless 真 3D 渲染后端，与 ffmpeg 后端可切换
  （`codeFilm.renderVideo` 的 `backend: "ffmpeg" | "three"`）。
  - `three-page-script.ts`：浏览器端固定脚本，只读服务端注入的 RenderPlan JSON，用 three 建场景逐帧渲染；
    不 eval、不发网络请求；headless swiftshader 下 `toDataURL` 拿到白屏，改走 `gl.readPixels` + 2D canvas 导出。
  - `render-three.ts`：esbuild 内联 bundle + playwright-core headless shell 逐帧导出 PNG + ffmpeg image2 合成；
    CSP 禁外链、spawn 数组无 shell、超时 / 异常收尾浏览器、帧上限 120。
  - 依赖：`three` + `playwright-core`（运行时）、`@types/three`（类型）；均不带 postinstall，allowBuilds 无需改。
  - 7 条新用例；端到端真出片：9 帧 → 1280×720 / 3.0s mp4（ffprobe 核验）。
