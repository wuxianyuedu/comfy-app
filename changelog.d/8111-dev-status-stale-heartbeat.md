## Fixed

- 修正 dev:status 实例读数的 stale：按 HEARTBEAT_STALE_MS 心跳超期判据计算，刚心跳过为 false、超过阈值为 true，不再对已登记检出的记录恒为 true
