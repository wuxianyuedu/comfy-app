## Fixed

修正 `stopComfyUiProcess` 关于 POSIX 进程组回收的过时注释：当前 `killProcessTree` 以 OS 回答的 PGID 为主判据，`detached` 只是 `ps` 不可用时的兜底提示，不再依赖调用方布尔猜组长。（#5656）
