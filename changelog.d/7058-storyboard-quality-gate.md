## Fixed

- **自主 run 的逐镜生图在昂贵出图前按严重度拦截分镜质量问题**：`checkStoryboardQuality`
  为每条问题补 `severity`（`blocking` / `warning`）；无分镜、全部镜头无关联角色、镜头引用
  不存在的角色、镜头时长之和为 0 属致命项，`execImages` 直接返回失败并逐条列出原因，run 落
  `failed` 且写入日志；提示词与画面描述相同、总时长与目标不同量级、台词超语速、景别同档 /
  越轴等只记 warning。界面手动路径仍只提示，不被拦截。
