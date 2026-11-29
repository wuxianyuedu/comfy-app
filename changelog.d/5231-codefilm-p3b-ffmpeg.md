## Added

- 代码驱动影片 P3-B①（#5231）：ffmpeg 声明式渲染路径。`render-filtergraph.ts` 把 RenderPlan 编译成
  color + drawbox + drawtext 滤镜图（纯数据 → 固定 argv，无 shell / 无 eval / 不执行用户代码）；
  `render-video.ts` 复用 compose-film 同一套 spawn + stderr tail + withTimeoutResult，输出落 filmsRoot()、
  URL 走 artifactUrl()；`codeFilm.renderVideo` 口只收合同、先过 QA 再编译渲染。9 条新用例。
- 真 ffmpeg 冒烟：滤镜图产出 320×180 / 0.52s mp4（2.6KB），确认 drawbox/drawtext 路径可用。
- 路线说明（用户选定「先 ffmpeg 后 Three.js」）：P3-B② Three.js headless worker 留作可切换 3D 后端。
