## Fixed

- **工坊 CLI 的两条错误提示不再指错方向**：`run.start` / 控制动词 / `--status` 回 412 时，此前一律报「该项目还没有生产数据」，现在会补查一次项目列表 —— id 不在列表里报「项目不存在：<id>（不在项目列表里，用 --list-projects 核对 id）」（`--json` 下 `error.code` 为 `PROJECT_NOT_FOUND`），在列表里才保留「还没有生产数据」（`NO_PRODUCTION`）；缺 `--project` 的提示按模式分叉，控制动词与 `--status` 不再建议用与它们互斥的 `--new` 自建项目。
