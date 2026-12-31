## Fixed

- 修复 `tests/check-file-structure.test.ts` 的 R5 棘轮夹具在开启全局 `commit.gpgsign=true` 的宿主上整组假红：`commitBase()` 提交临时仓时显式传 `-c commit.gpgsign=false`，且不增加该文件行数（R5 收缩棘轮）。
