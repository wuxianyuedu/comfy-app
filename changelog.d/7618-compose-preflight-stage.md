## Fixed

- `workshop_compose_final` 在提交成片任务前同步预检：零镜头会话直接返回「没有可合成的镜头：请先完成分镜与视频片段」，不再先回 `submitted` + `taskId` 让调用方轮询才发现失败，也不创建后台任务或落活性。
- `render:true` 且 `strict`（默认）下，提交前同步校验镜头片段引用（空片段 / 视频任务未完成），缺镜直接返回可行动错误与 `missingShots` 清单；完整文件 / 远程可达性校验仍由后台准备段执行。
- 零镜头会话调用 `compose_final` / `composeFinal` 直接拒绝，不再写空合成清单，也不把会话 `stage` 推进到 `final_edit`（`stage` 只在有分镜内容时推进）。
