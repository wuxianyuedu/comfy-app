## Fixed

- `GET /api/activity?project=<id>` 的项目过滤改为结构化 `projectId` 列（走 `audit_project_idx`）：
  缺该列的老行回落到 `meta` 的 `instr` 完整键值匹配。原先的 `LIKE '%"project":"…"%'`
  把项目 id 里的 `_` 当通配符（`proj_1` 会串到 `projA1`），`%` 的 `\%` 转义又没有 `ESCAPE`
  而形同虚设，同用户其它项目的活动会被读进来。
