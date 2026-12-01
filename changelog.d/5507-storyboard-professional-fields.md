## Added

- 分镜专业字段与导出（ISSUE #5507 / #5486 G-QA-FIELD）：`Shot` schema 增量补齐动作节拍 `actionBeat`、台词时间码 `dialogueTiming`、BGM情绪与音效情绪 `soundMood`、镜头备注 `notes`、焦段 `cameraFocalLength`（缺省不参与导出核对，老数据不破）。
- 分镜导出纯函数层 `storyboard-export`：导出行归一 `storyboardExportRows`、人读分镜表 `storyboardToCsv`、剧本交换 `scriptToFountain`、后期交接 `editDecisionListExport`；导入 `storyboardImport`（JSON/CSV → 行 + 未知键 `unrecognized`，不静默吞）。
