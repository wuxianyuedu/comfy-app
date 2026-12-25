## Changed

- 硬规则 3 补上**两类成文例外**并各自钉住唯一实现（`docs/standards/launch-and-build.md` §3.5，AGENTS 硬规则 3 摘要同步）：① 回收补刀（起 `node` 跑 `scripts/reap-process.mjs`）—— 插件管的是它自己拉起的 `CommandChild`，补刀要收的树不在插件句柄里，也没有「跑脚本并等结束」的能力；② 保活拉起（`detached_spawn.rs`）—— 目标是逃出插件会再挂上的 Job Object。边界写成本节的一条表：除这两处与 POSIX 专属树回收分支外，`src-tauri/src/**` 生产路径不再出现 `std::process::Command::new`。
- 回收补刀的命令构造原先在 `shell_launch.rs` 与 `lib.rs` 各写一遍（只差 `--detach` 与日志文案），现收成唯一实现 `shell_launch::reap_command`，两处调用点只传 `extra_args` 与日志角色；新增 Rust 单测 `reap_command_shapes_node_invocation` 钉住命令形状与「脚本不在场 ⇒ 返回 `None`」。生产台账 B3 按现值订正为已定向并出表（不再记行号，记函数名）。
