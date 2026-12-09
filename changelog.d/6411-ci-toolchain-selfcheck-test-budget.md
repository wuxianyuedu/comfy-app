## Fixed

- **test(ci): `ci-toolchain-selfcheck` 真子进程用例不再把可选自取拖进 30s 预算**（#6411）：
  `--playwright-only` 退出码传播用例只验证 `main()` → `process.exit()`，现在在探针里把
  `seedBrowserOnOwn` 换成立即 `ok:false`，不让它真去网络取浏览器；安装 / 已装 / 自取 /
  复验 / 早退等补丁逐一做“真的改了”反向复算。自取与下载链路仍由独立用例覆盖，
  不改变生产实现，也不抬 `testTimeout`。全量 CI 仍按要求复跑确认。
