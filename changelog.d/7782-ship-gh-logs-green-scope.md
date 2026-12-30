## Fixed

- `ship --gh-logs` 在判绿全量档（scope=all）下，不再把无失败注解的 job 误归因为内容判据；无失败读数时明确输出“这一跑判绿、没有失败 job”。
