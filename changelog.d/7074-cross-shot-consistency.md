## Added

- 成片首帧合成复用 `buildShotReferenceInput` 下发角色参考图与职责注解（定妆照 / 三视图 / 表演代表帧），视频工作流同步携带角色参考图、接力尾帧与表演参考视频。
- 新增 `stableShotSeed`：按角色 id + 场景 id 派生稳定首帧种子（逐镜 `params.seed` 可覆盖），自主 run 逐镜生图与成片首帧同源。
- 新增视频多模态评审 `reviewShotVideo`：抽首 / 中 / 末三帧对照定妆照，角色漂移写 `videoQC`（`IDENTITY_DRIFT` 返修队列）与 `videoReview`，并暴露 `run.reviewShotVideo`。
