## Fixed

- 成片尾帧接力改为生成时解析：建片只透传 `continuityFromShotId`（不再快照 `tailFrameFrom`），`generateVideoShot` 现场读同片来源镜当前片段的末帧；来源未终态时等待，接力链内串行、链之间并行。
- 自主 run 拆分镜只对同一场景内、同角色且前一镜到本镜为硬切的相邻镜自动串 `continuityFromShotId`；新增 run 选项 `relay: "auto" | "off"` 可关闭。
- 抽帧失败或来源镜未产出时回落定稿首帧不再静默：结果、镜头 `params.continuityNotice` 与影片日志都记一条回落读数；`film-watch` 负责把接力链后续 IDLE 镜头按前序完成状态调度。
