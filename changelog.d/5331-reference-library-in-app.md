## Added

- 应用内原生集成参考素材库（ISSUE #5331）：侧栏新增「参考素材库」页，姿势 / 服装 / 人像三库可浏览、按中文检索、分页，选入人像 / 服装 / 姿势三槽后按 `referenceRecipe` 组装提示词，一键提交本机 ComfyUI 生图。素材一次性导入 `asset` 表的 `pose-gallery/<kind>` 目录与产物根 `generated/reference-library/`，复用 `/api/generated` 文件服务，不依赖外部站点常驻。
- `asset.list` 暴露 `skip`（仓储已支持，纯透传）以支撑分页；补三槽形状守卫与提示词组装用例，产品视图表与 playbook 同步。\n
