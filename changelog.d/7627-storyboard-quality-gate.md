## Fixed

- `workshop_set_storyboard` / `workshop_build_storyboard` 回包带 `quality: { blocking, warnings }`，与自主 run 共用 `checkStoryboardQuality` 判据，字段联动提示不再只进服务端日志。
- 分镜质量判据补上重复镜头 id、重复镜号、悬空 `characterIds` / `sceneId` 检查；角色 / 场景引用不可达与整表级问题会阻断生图。
- MCP 生图入口（单镜与批量）复用 `approvableShotIds` 与质量闸：人工驳回（`approved: false`）或 blocking 的镜头拒绝提交并列出原因。
