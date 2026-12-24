## Added

- 成片默认规格改为 16:9 / 1080p / 24 fps（逐镜仍按 16 fps、49 帧生成，合成用 `fps` 滤镜做帧保持；显式 `interpolate` 才走 `minterpolate` 插帧），项目级 `output: { ratio, clarity, fps }` 存入 `ProjectMeta` / `production` / 工坊草稿，建片、自主 run 与项目设置界面统一消费；CLI / MCP 的 `size` / `fps` 可覆盖，9:16 竖屏项目逐镜按竖屏生成且成片不加黑边。
- 重编码显式写出 x264 参数：母版档 `-crf 17 -preset slow -pix_fmt yuv420p`，审片档 `-crf 20 -preset medium`；`film.compose` 与 `workshop_compose_final` 可指定 `encodeProfile` / `interpolate`。
- 镜头画幅与成片比例不一致时在合成前写入 warn 日志并按黑边兜底，不静默处理。
