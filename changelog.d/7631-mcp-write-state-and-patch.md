## Fixed

- `workshop_set_storyboard` / `workshop_set_characters` 写面剥离服务端自有与产出字段（镜头 `status` / `taskId` / `imageUrl` / `audioUrl` / `approved` / `review` / `videoQC` / `previewUrl` / `clipStatus` / `clipUrl` / `videoVia` / `lipSyncNotice` / `reworkHistory` / `clipTaskId`，角色 `rev` / `humanVerdict` / `portraitUrl` / `performanceUrl` / `performanceFrameUrl` / `threeViewUrl` / `review` / `portraitReview` / `threeViewReview`；`portraits` 可显式写入，省略时按旧数组保留），按同 id 从旧数组回填保留图片 / 片段 / 评审 / 审批 / 重试账 / 任务号，新镜头默认 `status: "idle"`。
- 新增 `workshop_patch_shot` / `workshop_patch_character`：按 `shotId` / `characterId` 局部更新创作字段，未给出字段与服务端状态保持不变；改 `description` / `shotType` / `characterIds` 清 `prompt` 覆盖，非空 `prompt` 置覆盖。
- 写入前校验重复角色 id、重复镜头 id / 重复 index、悬空 `characterIds` / `sceneId`，不通过回 `VALIDATION` 错误且不落库；`workshop_set_*` 描述与 `destructiveHint` 写明整幅覆盖 / 省略即移除。
- `workshop_get_session` 默认镜头摘要补充 `description` / `sceneHeading` / `sceneId` / `shotType` / `cameraMove` / `dialogue` / `duration` / `characterIds` / `promptOverridden` / `motion` / `transition` / `lipSync` / 专业字段与 `hasAudio`，补齐读面与写面的创作字段落差。
