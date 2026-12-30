## Fixed

- `--gh-logs` 的 `scope=all` 全量档按 job 头部真实结论过滤归因：整跑没有失败 job 时结论输出「这一跑判绿、没有失败 job」，不再把判绿 job 名误报成「内容判据」；含失败 job 时只按失败 job 归因。
