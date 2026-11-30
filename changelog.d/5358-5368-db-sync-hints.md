## Added

- db-sync stale 档补「保数据等价语句」与「清表行数读数」（#5368，ISSUE #5103 的
  根因现场）：falsy-0 加列形态（`delete from <表>` + 同表带 DEFAULT 的 ADD）识别
  出可保数据的等价 ADD（跳过清表、单独执行后重跑同步即可收敛）；被清表当前行数
  一并写进 stale detail（经 `/api/schema` 透传到状态栏 toast / 确认弹窗）。

## Tests

- 补 `DROP INDEX` 白名单档判据用例（#5358）：单条 `DROP INDEX` 可自动应用
  （删索引不丢用户数据），含清表语句的批次仍整体交人工；保数据等价语句识别的
  四态用例（配对成立 / 无对应 delete / 无 DEFAULT / 不同表不配对）。
