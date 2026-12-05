## Fixed

- 在线行转本地（`exportForLocalEdit`）新建文件改用 `flag: "wx"` 把「探测 + 创建」合成一步（#6062）：并发转本地不再靠 `existsSync` 两步之间抢跑覆盖；overwrite 明确保留原地改写语义，并在写盘后 DB 失败时回滚文件（新建删文件、overwrite 还原原内容），不再留下「磁盘是新文件、DB 还指旧校验和」的半截状态。
- `asset.createFromTask` 的「查重 → 复制 → 插行」收进 immediate 事务（#6062）：重复点击不会两次都穿透查重落两行两份文件；插行失败时事务回滚库行并按已复制的 id 清理文件目录，不留孤儿。
