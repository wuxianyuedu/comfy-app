## Fixed

- **自主 run 逐镜视频失败不再整片重出（#7072）**：`render_videos` 部分镜头失败时不再清空 `videoFilmId`、
  不再新建影片，改为复用同一条影片、只把失败镜头重置后补跑，已成功镜头保留不重出；每镜最多 3 次尝试
  （含首次），失败后按指数退避 2s → 4s 自动重试，次数记在 `ProductionRun.videoAttempts`（显式重新启动 run
  时清零）。缺工作流 id、缺首帧、工作流不存在等前置条件错误一次判失败，错误写明镜头、原因与「不会自动重试」；
  用满 3 次判失败并写明已达上限；两种失败都保留影片认领供修好后续跑。监看在 `skipCompose` 部分失败时把影片
  落 FAILED（不再停在 GENERATING），并把任务错误原因写进 `filmShot.params.videoError` / `videoNonRetryable`。
