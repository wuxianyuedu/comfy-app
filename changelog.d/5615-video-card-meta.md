## Fixed

- 历史卡片补齐视频任务元数据：单图生视频的输入图落在 `params.firstFrame`，原先被参考图派生当「保留口」排除，卡片上不显示；现在历史卡片档把首 / 尾帧计入参考图，详情弹窗参考图口语义不变。尺寸补认 `size` / `video_size` / `image_size` / `{width,height}` 对象，时长补认 `durationSec` / `durationMs` / `videoDuration` / `seconds` 及同名 pin；读不到仍不臆造。真实 `task.list` 注入验证返回 `ref=["workshop-ref-video.png"] / size="1920×1080" / duration="6s"`。
