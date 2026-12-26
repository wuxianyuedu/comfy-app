## Added

- **代码成片整片成本估算与队列读数（FR-CF-07）**：`render-budget.ts` 新增 `estimateFilmRenderCost`（整片时长 = 各镜 `estimateShotRenderCost` 之和）与 `estimateRenderQueue`（按最近渲染 / SSE 帧归集已完成、进行中、排队中帧数与预计剩余时间，随渲染进度更新）；工作台顶部显示「本片预计 X 分钟」与队列读数，均为读数不阻断渲染。120 帧 1080p 样片复测并更新单价常量与出处说明；同步更新使用指南与需求目录状态为已上线。
