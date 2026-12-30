## Added

- 视频阶段新增 `review_videos` 动作：逐镜实测 ffprobe 时长、首帧与定稿图 dHash 汉明距离、帧间差分闪烁分，并抽首帧 / 25% / 中帧 / 75% / 末帧五帧做多模态评审，合并写回 `Shot.videoQC`（含 `durationSec` / `firstFrameHammingDistance` / `flickerScore` / `sampledFrames` / 角色相似度与畸变运动评分）与 `Shot.videoReview`。
- 自主 run 的视频质检闸：未通过或没量到的片段不得进入合成，`approvalMode=auto` 也停在 `video` 人工停点并逐镜写明原因；人工 approve 后按当前已评 rev 放行，重出片段后旧质检与放行自动失效。
- 视频质检面板不再用计划时长冒充实测 `durationSec`；没量到项明示「未实现或尚未评测」，未通过项含 `REVIEW_FAILED`（视觉评审 `pass=false`）并进返修队列。
