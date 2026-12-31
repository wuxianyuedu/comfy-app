## Fixed

- 修复 `tests/check-file-structure.test.ts` 的 R5 棘轮夹具在开启全局 `commit.gpgsign=true` 的宿主上整组假红：`commitBase()` 创建临时仓时显式关闭 `commit.gpgsign`，与同族 git 夹具一致。
