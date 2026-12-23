## Fixed

- GA 摘要（`pnpm ship --gh-logs --brief` 与 relay 评论 / PR 描述同源）认出带代码位置的 `##[warning]<文件>:<行>:<列>: <消息>` 注解：`oxlint --deny-warnings` 让整格退 1 时日志里唯一的失败行就是它，此前摘要回「0 条可识别的失败行」；不带位置的基础设施警告仍按噪声丢弃。
