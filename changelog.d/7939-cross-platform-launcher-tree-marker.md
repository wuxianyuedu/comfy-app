## Fixed

- **进程组回收用例在 bash-as-sh 宿主上不再恒红**（`tests/cross-platform-launcher.test.ts`）：
  子命令由 `sh -c 'sleep 60 # <marker>'` 改为 `sh -c 'sleep 60; : # <marker>'`。
  `/bin/sh -> bash`（dash 同）会把最后一条命令 exec 优化成 `sleep` 本身，带 marker 的 shell
  随之消失，`ps` 只命中 1 行 ⇒ 断言「带 marker 的进程 ≥ 3」恒假、判据（进程组回收）没被测到。
  不抬 `waitUntil` 预算、不跳过用例。
