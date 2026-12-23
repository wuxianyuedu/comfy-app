## Fixed

- `pnpm ship --gh-logs --brief`（与 GA 判红 relay 评论同源）识别带环境标签的 vitest 失败块，合并失败文件/行号/用例名/错误原因；过滤点阵进度中夹带的 WARN 时间戳噪声，避免摘要只剩收尾汇总。
