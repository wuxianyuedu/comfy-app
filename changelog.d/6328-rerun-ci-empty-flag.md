## Fixed

- 修 `pnpm ship --rerun-ci` 把成功的空提交判成失败（ISSUE #6328）：`ship-exec.mjs` 的 `makeRunner` 分流 `git commit` 时只摘出 `--message=` 交给受控执行器，`run-commit.mjs` 再重建命令时把 `--allow-empty` 丢了，干净树上的普通 `git commit` 退 1，钩子全过却被读成「提交被门槛拦下」。现在其它旗标走 `SHIP_COMMIT_EXTRA_ARGS_B64`（与消息同一 B64 形状）原样透传，非法形状按空数组收；`--allow-empty` 不绕过钩子。补三条用例：干净树空提交落地、钩子退 1 仍 `gate_failed`、`makeRunner` 层旗标透传，规范 §13.6 同步登记。
