## Added

- 工作流新增启用 / 停用开关（#5676）：详情头部 `<Switch>` 切换，停用行显示「已停用」徽标；`setEnabled` 只翻 `workflowTemplate.enabled` 一列，不碰 RAW / 连线 / 模式 / 磁盘文件。存量行迁移后默认启用。

## Fixed

- 「关闭后所有界面都选不到」收口在服务端 `workflow.list`：默认只返启用行，工作流库管理页显式 `includeDisabled: true` 才看得到停用行并重新开启（仿 `skill.list` 的 `includeInactive`）。绕过 list 的按 id 直接执行（generate / 工坊 / 角色库 / 系列生成）由 `hasExecutableWorkflow` 一次收口拒绝；行下发 `enabled` 且 `usable = 启用 && 有 RAW`，客户端兜底不会把停用行复活。历史任务按已落库 id 取详情，不受影响。
- 新增 `drizzle/0018_breezy_living_mummy.sql` 与 schema 自检 DDL 同步；`db:migrate ⇄ db:push` 等价性实测通过。
