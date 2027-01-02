## Fixed

- **「立即检测」吃 3s 指纹缓存**：`/api/update-check?fresh=1` 绕过 3s 扫描缓存直接重扫
  （仍受重副作用读限流闸约束）；手动「立即检测」与快捷键走 fresh，30s 轮询继续共享缓存。
- 用例：`route.fresh.test.ts` 覆盖缓存旧读数 vs fresh 当前读数与限流；
  `use-update-check.test.ts` 覆盖 fresh 参数透传。
