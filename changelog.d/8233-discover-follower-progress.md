## Fixed

- **discover 单飞跟随方看不到进度事件**：同一父目录的并发流式请求现在订阅同一次扫描的
  事件广播，跟随方也能收到 `progress` 与 `discover_done`，事件序列与发起方同形。
- 用例：`custom-nodes-discover.test.ts` 覆盖并发跟随方事件同形且只起一组子进程。
