## Fixed

- **MCP `workshop_compose_final(render: true)` 改走应用内成片管线**：不再用旧的
  16:9 720p 固定画幅 + `-an` + `-c copy` 拼接，改为写合成清单后创建 Film 记录并复用
  工坊已有镜头片段，交给 `composeFilm` 统一转码、保留并混入片段音轨/对白/BGM，走字幕、
  ffprobe 质量闸与交付自检；产物落 `generated/films/<filmId>.mp4`，回包带 `filmId`。
- **成片入参支持 `resolution` 与 `fps`**：`resolution` 支持 `1k` / `2k` / `4k` 及
  `720p` / `1080p` / `1440p` / `2160p` / `4K` 别名，`fps` 接受 1–120 整数；远程/普通
  本地片段会先经 `safeFetch`（或拷贝）收进产物根再参与合成。
- **缺镜不再静默跳过**：`render: true` 默认 `strict: true`，发现无视频片段/仅图片/任务未完成
  时列明镜号与原因并失败、不创建 Film、不产出 MP4；显式 `strict: false` 才用其余镜头合成，
  回包仍保留缺镜清单。
- **`final-compose.ts` 仅保留合成清单构建**，移除旧 ffmpeg 直连渲染；工具描述与 MCP
  指令同步改为应用成片管线口径。
